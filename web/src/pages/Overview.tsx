import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { GatewayHistoryPoint } from "../api-types";
import ActiveDevices from "../components/DeviceLeasesTable";
import BootActivity from "../components/BootActivityPanel";
import DeviceLink from "../components/DeviceLink";
import { HealthChecks } from "../components/HealthBanner";
import HealthCheckLink from "../components/HealthCheckLink";
import OverviewSpeedTest from "../components/OverviewSpeedTest";
import { bytes, clock, count, day as dateOf, duration, finite, mbps, words } from "../horizon/format";
import type { SectionID } from "../horizon/places";
import { Profile } from "../horizon/Profile";
import { useRouter } from "../horizon/router";
import { HomeScene } from "../horizon/Scene";
import { Meter, Notice, PageLink, Reading, Readings, Section, State, type Tone } from "../horizon/ui";
import { apiFetch } from "../lib/api";
import { ddnsState, ddnsStateLabel, ddnsTone } from "../lib/ddnsStatus";
import { riskCoverage, useDNSRisk } from "../lib/dnsRisk";
import { overviewStatus } from "../lib/overviewStatus";
import { useAvailability } from "../lib/useAvailability";
import { useBandwidth } from "../lib/useBandwidth";
import { useVisiblePolling } from "../lib/useVisiblePolling";

const HOUR = 3_600_000;
const ms = (value: number | undefined) => finite(value) ? `${value.toFixed(1)} ms` : "Unavailable";

/** The last hour of gateway probes. */
function useLatency() {
  const [points, setPoints] = useState<GatewayHistoryPoint[]>([]);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch("/api/v1/gateway/history?window=1h", { signal });
      if (!response.ok) throw new Error("History unavailable");
      const body = await response.json() as { points?: GatewayHistoryPoint[] };
      if (!Array.isArray(body.points)) throw new Error("History unavailable");
      if (!signal.aborted) { setPoints(body.points); setFailed(false); }
    } catch { if (!signal.aborted) { setPoints([]); setFailed(true); } }
  }, []);
  useVisiblePolling(load, 30_000);
  return { points, failed };
}

/** The most recent sign-in and the requests the router turned away. */
function useAccess(refresh: Date | null) {
  const [state, setState] = useState<{ login: { timestamp: string; actor: string } | null; rejected: number } | "loading" | "unavailable">("loading");
  useEffect(() => {
    const controller = new AbortController();
    void apiFetch("/api/v1/audit/events?limit=50", { signal: controller.signal })
      .then(response => response.ok ? response.json() : Promise.reject(new Error("Audit events unavailable")))
      .then((body: { events?: Array<{ event_type: string; timestamp: string; actor: string }> }) => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(body.events)) throw new Error("Audit events unavailable");
        setState({ login: body.events.find(event => event.event_type === "auth.login_succeeded") ?? null,
          rejected: body.events.filter(event => /auth\.(csrf|origin|cross_site)_rejected/.test(event.event_type)).length });
      }).catch(() => { if (!controller.signal.aborted) setState("unavailable"); });
    return () => controller.abort();
  }, [refresh]);
  return state;
}

function Service({ to, name, tone, state, children }: { to?: SectionID; name: string; tone: Tone; state: string; children?: ReactNode }) {
  return <li><strong>{to ? <PageLink to={to}>{name}</PageLink> : name}</strong><State tone={tone}>{state}</State>{children && <small>{children}</small>}</li>;
}

export default function Overview() {
  const router = useRouter();
  const { config, system, runtime, gatewaySummary, gatewaySettings, health, healthUnavailable, lastRefresh, leases, day, dayFailed, openUpdates } = router;
  const { samples, unavailable: speedUnavailable } = useBandwidth();
  const { measured, coverage, unavailable: uptimeUnavailable } = useAvailability();
  const { points, failed: historyFailed } = useLatency();
  const access = useAccess(lastRefresh);
  const { summary: risk } = useDNSRisk();
  const accounting = config.accounting?.enabled === true;

  const status = overviewStatus({ config, system, runtime, gatewaySummary, health, healthUnavailable });
  const gateway = gatewaySummary?.available ? gatewaySummary : null;
  const attention = healthUnavailable ? [] : health?.checks.filter(check => check.state !== "healthy") ?? [];
  const live = samples.at(-1);
  const loss = gateway && Number.isFinite(gateway.packet_loss_percent) ? Math.min(100, Math.max(0, gateway.packet_loss_percent)) : undefined;

  const devices = day ? day.usage.devices.filter(device => device.total_bytes > 0)
    .sort((a, b) => b.total_bytes - a.total_bytes || a.address.localeCompare(b.address)).slice(0, 6) : [];
  const collected = day?.usage.collected_at ? Date.parse(day.usage.collected_at) : NaN;
  const delayed = day !== null && (!Number.isFinite(collected) || day.now - collected > 15 * 60_000);

  const { storage } = runtime;
  const known = (used?: number, total?: number) => runtime.available === true && finite(used) && finite(total) && total > 0;
  const share = (used?: number, total?: number) => known(used, total) ? used! / total! * 100 : undefined;
  const cpu = runtime.available === true && finite(runtime.cpu_load_percent) ? runtime.cpu_load_percent : undefined;
  const ddns = ddnsState(config.cloudflare.ddns_enabled, runtime.ddns);
  const dns = healthUnavailable ? undefined : health?.checks.find(check => check.id === "dns_dhcp" || check.id.startsWith("dns"));
  const peers = (config.wireguard.peers || []).filter(peer => peer.enabled).length;
  const state = gatewaySummary?.state ?? "unknown";

  return <div id="overview" aria-label="System overview">
    <HomeScene tone={status.tone === "unknown" ? "neutral" : status.tone} beat={live ? samples.length + live.rx : undefined}
      heading={<>
        <h1 id="dashboard-title" tabIndex={-1}><span className="sr-only">Overview: </span>{status.title}</h1>
        <p>{status.detail}</p>
        {attention.length > 0 && <ul className="hz-attention">{attention.slice(0, 4).map(check => <li key={check.id}>
          <HealthCheckLink id={check.id} label={check.label} onOpenUpdates={openUpdates}>{check.label}</HealthCheckLink></li>)}</ul>}
      </>}
      aside={live ? <dl aria-label="Live speed"><div><dt>Mbps down</dt><dd>{mbps(live.rx)}</dd></div><div className="is-up"><dt>Mbps up</dt><dd>{mbps(live.tx)}</dd></div></dl>
        : <p>{speedUnavailable ? "Live speed unavailable" : "Measuring the live speed"}</p>}>
      <dl className="hz-facts" aria-label="Connection readings">
        <Reading label="Connected for" note={gateway && finite(gateway.reconnects_24h) ? `${count(gateway.reconnects_24h, "reconnect")} in 24 h` : undefined}>{duration(gateway?.pppoe_uptime_seconds)}</Reading>
        <Reading label="Latency" note={gateway?.jitter_ms === undefined ? undefined : `Jitter ${ms(gateway.jitter_ms)}`}>{ms(gateway?.latency_ms)}</Reading>
        <Reading label="Packet loss" note={loss === undefined ? undefined : "Latest sample"}>{loss === undefined ? "Unavailable" : `${loss.toFixed(1)}%`}</Reading>
        <Reading label="Uptime, 30 days" note={measured ? `${coverage}, ${count(measured.outages, "outage")}` : undefined}>{measured ? `${measured.uptime_percent.toFixed(2)}%` : uptimeUnavailable ? "Unavailable" : "Collecting"}</Reading>
        <OverviewSpeedTest connected={status.connected} />
      </dl>
    </HomeScene>

    <div className="hz-page">
      {storage?.level === "critical" && <Notice tone="bad" title={`Storage critical, ${storage.usage_percent.toFixed(0)}% used.`} action={<PageLink to="recovery" className="button secondary small">Open Recovery</PageLink>}>
        Configuration changes are rejected until space is freed. Routing and the active firewall are unaffected.</Notice>}
      {storage?.level === "warning" && <Notice tone="warning" title={`Storage at ${storage.usage_percent.toFixed(0)}%.`} action={<PageLink to="recovery" className="button secondary small">Open Recovery</PageLink>}>
        Configuration changes stop working at 90%.</Notice>}

      <HealthChecks health={health} unavailable={healthUnavailable} onOpenUpdates={openUpdates} />

      <Section icon="activity" span={6} title="Traffic by device" lead={accounting ? "Download and upload since midnight UTC." : "The router can count traffic for every device."}
        action={<PageLink to="traffic">{accounting ? "All traffic" : "Turn on accounting"}</PageLink>} className="hz-usage">
        {devices.length > 0 ? <ol className="hz-ranking">{devices.map(device => <li key={device.address}>
          <DeviceLink address={device.address}>{device.hostname || device.address}</DeviceLink>
          <strong>{bytes(device.total_bytes)}</strong>
          <progress max={Math.max(1, day?.usage.total_bytes ?? 0)} value={device.total_bytes} aria-label={`${device.hostname || device.address}, share of traffic today`} />
          <span>{day?.usage.total_bytes ? Math.round(device.total_bytes / day.usage.total_bytes * 100) : 0}%</span></li>)}</ol>
          : <p className="hz-empty">{!accounting || day?.usage.enabled === false ? "Traffic accounting is off." : dayFailed ? "Traffic usage is unavailable." : !day ? "Loading measured usage." : day.today.some(hour => hour.down !== null) ? "No device traffic recorded today." : "Waiting for the first traffic sample."}</p>}
        {delayed && devices.length > 0 && <p className="hz-hint">Collection is delayed. The last sample came {Number.isFinite(collected) ? `${dateOf(collected)} at ${clock(collected)}` : "at an unknown time"}.</p>}
      </Section>

      <Section icon="pulse" title="Connection" lead="Live speed for the last minute, and the answer time of the gateway for the last hour. A gap means there was no answer." action={<PageLink to="gateway">Gateway Quality</PageLink>}>
        <div className="hz-stack hz-charts">
          <Profile samples={samples.map((sample, i) => ({ time: i * 5000, value: sample.rx, second: sample.tx }))} label="Live bandwidth, last minute" name="Download" secondName="Upload"
            format={value => `${mbps(value)} Mbps`} span={60_000} seconds="ago" height={190} empty={speedUnavailable ? "Bandwidth readings are unavailable." : "Collecting live samples."} />
          <Profile samples={points.map(point => ({ time: Date.parse(point.timestamp), value: point.latency_ms ?? null, below: point.packet_loss_percent }))} label="Gateway latency, last hour" name="Latency" belowName="Packet loss"
            format={value => `${Number(value.toFixed(1))} ms`} span={HOUR} height={230} empty={points.length > 0 ? "No probe was answered in the last hour." : historyFailed ? "Gateway history is unavailable." : "Waiting for gateway history."} />
          <Readings label="Connection">
            <Reading label="State" tone={!status.connectionKnown ? "neutral" : status.connected ? "good" : "bad"}>{status.connectionKnown ? status.connected ? "Connected" : "Disconnected" : "Checking"}</Reading>
            <Reading label="Session">{config.wan.enabled ? "PPPoE" : "Disabled"}</Reading>
            <Reading label="Public IP" mono>{runtime.public_ip || "Unavailable"}</Reading>
            <Reading label="MTU">{config.wan.mtu || 1492}</Reading>
            <Reading label="Probe targets">{gatewaySummary?.targets?.length || gatewaySettings?.targets.length || 0}</Reading>
            <Reading label="LAN clients">{leases.length}</Reading>
          </Readings>
        </div>
      </Section>

      <Section icon="system" title="Services" lead="What runs on this router. Select one to open its settings.">
        <ul className="hz-services hz-service-links" aria-label="Router service status">
          <Service to="firewall" name="Firewall" tone={config.firewall.stateful_firewall ? "good" : "bad"} state={config.firewall.stateful_firewall ? "On" : "Off"} />
          <Service to="wireguard" name="WireGuard" tone={config.wireguard.enabled ? "good" : "off"} state={config.wireguard.enabled ? "On" : "Off"}>{config.wireguard.enabled && `${runtime.wireguard_active_peers || 0} of ${count(peers, "device")} connected`}</Service>
          <Service to="network" name="DHCP" tone={config.dhcp.enabled ? "good" : "off"} state={config.dhcp.enabled ? "On" : "Off"}>{config.dhcp.enabled && count(leases.length, "lease")}</Service>
          <Service to="network" name="DNS" tone={!dns || dns.state === "unknown" ? "neutral" : dns.state === "healthy" ? "good" : dns.state === "warning" ? "warning" : "bad"} state={!dns ? "Unknown" : dns.state === "healthy" ? "OK" : words(dns.state)} />
          <Service to="cloudflare" name="Dynamic DNS" tone={ddnsTone(ddns)} state={config.cloudflare.ddns_enabled ? ddnsStateLabel[ddns] : "Off"}>{config.cloudflare.ddns_enabled && (config.cloudflare.ddns_provider === "noip" ? "No-IP" : "Cloudflare")}</Service>
          <Service to="qos" name="QoS" tone={config.qos.enabled ? "good" : "off"} state={config.qos.enabled ? "On" : "Off"}>{config.qos.enabled && (config.qos.algorithm === "cake" ? "CAKE" : config.qos.algorithm)}</Service>
          <Service to="squid" name="Squid Proxy" tone={config.squid_proxy.enabled ? "good" : "off"} state={config.squid_proxy.enabled ? "On" : "Off"} />
          <Service to="wifi" name="Wi-Fi" tone={config.wifi.enabled ? "good" : "off"} state={config.wifi.enabled ? "On" : "Off"}>{config.wifi.enabled && config.wifi.ssid}</Service>
          <Service name="Cloudflare Tunnel" tone={config.cloudflare.tunnel_enabled ? "good" : "off"} state={config.cloudflare.tunnel_enabled ? "On" : "Off"} />
          <Service to="gateway" name="Gateway" tone={state === "healthy" ? "good" : state === "unknown" ? "neutral" : state === "offline" ? "bad" : "warning"} state={state === "unknown" ? "Checking" : words(state)} />
          <Service to="recovery" name="Storage" tone={!storage?.available ? "neutral" : storage.level === "critical" ? "bad" : storage.level === "warning" ? "warning" : "good"} state={!storage?.available ? "Unknown" : `${storage.usage_percent.toFixed(0)}% used`} />
          <Service to="dns-activity" name="DNS risk alerts" tone={!risk?.available ? "neutral" : !risk.enabled ? "off" : risk.new_count ? "warning" : riskCoverage(risk) === "Monitoring" ? "good" : "neutral"}
            state={risk?.new_count ? `${risk.new_count.toLocaleString()} new` : riskCoverage(risk)} />
        </ul>
      </Section>

      <Section icon="router" title="This router" lead={cpu === undefined && !known(runtime.memory_used_bytes, runtime.memory_total_bytes) ? "Resource readings are unavailable." : "Short spikes during a start, an update or a backup are normal."}>
        <div className="hz-stack">
          <div className="hz-meters">
            <Meter label="CPU" percent={cpu} value={cpu === undefined ? "Unavailable" : `${cpu.toFixed(cpu < 10 ? 1 : 0)}%`} note={runtime.cpu_count ? count(runtime.cpu_count, "core") : "Core count unknown"} />
            <Meter label="Memory" percent={share(runtime.memory_used_bytes, runtime.memory_total_bytes)} value={known(runtime.memory_used_bytes, runtime.memory_total_bytes) ? bytes(runtime.memory_used_bytes!) : "Unavailable"}
              note={known(runtime.memory_used_bytes, runtime.memory_total_bytes) && <>of {bytes(runtime.memory_total_bytes!)}, with file cache{runtime.app_memory_bytes ? `. Apps use ${bytes(runtime.app_memory_bytes)}` : ""}</>} />
            <Meter label="Disk" percent={share(runtime.disk_used_bytes, runtime.disk_total_bytes)} value={known(runtime.disk_used_bytes, runtime.disk_total_bytes) ? bytes(runtime.disk_used_bytes!) : "Unavailable"}
              note={known(runtime.disk_used_bytes, runtime.disk_total_bytes) && `of ${bytes(runtime.disk_total_bytes!)}`} />
            <Meter label="Connections" percent={share(runtime.conntrack_count, runtime.conntrack_max)} value={finite(runtime.conntrack_count) ? runtime.conntrack_count.toLocaleString() : "Unavailable"}
              note={finite(runtime.conntrack_max) && `of ${runtime.conntrack_max.toLocaleString()} tracked at once`} />
          </div>
          <Readings label="Router status">
            <Reading label="Load average">{runtime.load_average?.length ? runtime.load_average.map(value => value.toFixed(2)).join(" / ") : "Unavailable"}</Reading>
            <Reading label="Running for">{duration(runtime.uptime_seconds)}</Reading>
            <Reading label="Clock" tone={runtime.time_synchronized ? "good" : "warning"}>{runtime.time_synchronized ? "Synchronized" : "Not synchronized"}</Reading>
            <Reading label="Updates" note={system.update_trust_configured ? "Every package is verified" : "The signing key is missing"}>{system.update_trust_configured ? "Signed" : "Unavailable"}</Reading>
            <Reading label="Last sign-in" note={typeof access === "object" && access.login ? `${dateOf(Date.parse(access.login.timestamp))}, ${access.login.actor}` : undefined}>{typeof access !== "object" ? access === "loading" ? "Checking" : "Unavailable" : access.login ? clock(Date.parse(access.login.timestamp)) : "None recorded"}</Reading>
            <Reading label="Rejected requests" note="In the last 50 audit events">{typeof access !== "object" ? access === "loading" ? "Checking" : "Unavailable" : access.rejected}</Reading>
            <Reading label={`WAN MAC${config.wan.interface ? `, ${config.wan.interface}` : ""}`} mono>{runtime.wan_mac || "Unknown"}</Reading>
            <Reading label={`LAN MAC${config.lan.interface ? `, ${config.lan.interface}` : ""}`} mono>{runtime.lan_mac || "Unknown"}</Reading>
          </Readings>
        </div>
      </Section>

      <ActiveDevices span={6} />
      <BootActivity pppoeEnabled={config.wan.enabled} wireGuardEnabled={config.wireguard.enabled} />
    </div>
  </div>;
}
