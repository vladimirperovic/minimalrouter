import type { ReactNode } from "react";
import fontLicence from "../fonts/geologica-OFL.txt?raw";
import { bytes, count, duration, finite, moment, words } from "../horizon/format";
import type { SectionID } from "../horizon/places";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { CopyText, Fold, Icon, PageLink, Reading, Readings, Section, State, type Tone } from "../horizon/ui";
import { breakable } from "../lib/breakable";
import licence from "../LICENSE.txt?raw";

const PROJECT = "https://github.com/vladimirperovic/minimalrouter";

const plain = (version: string | undefined) => version?.replace(/^v(?=\d)/, "") || "";
const when = (value: string | undefined) => {
  const time = Date.parse(value ?? "");
  return Number.isFinite(time) ? moment(time) : "";
};

/** Every part does one job and has its own page. */
const parts: Array<[name: string, job: string, page?: SectionID, label?: string]> = [
  ["nftables", "Firewall, address translation and traffic counters", "firewall", "Firewall"],
  ["pppd", "The PPPoE session with the provider", "network", "LAN & DHCP"],
  ["dnsmasq", "DHCP, local names and DNS blocking", "network", "LAN & DHCP"],
  ["WireGuard", "Encrypted access and the outbound tunnel", "wireguard", "WireGuard"],
  ["CAKE and FQ-CoDel", "Fair queues on a busy line", "qos", "QoS / SQM"],
  ["hostapd", "The wireless network", "wifi", "Wi-Fi AP"],
  ["inadyn", "A fixed name for a changing address", "cloudflare", "DynDNS"],
  ["Squid", "Web access through a password", "squid", "Squid Proxy"],
  ["chrony", "Exact time, which certificates and logs depend on"],
  ["Alpine Linux", "The base system underneath"],
];

function Outside({ href, name, children }: { href: string; name: string; children: ReactNode }) {
  return <li><a href={href} target="_blank" rel="noreferrer noopener">{name}<Icon name="external" /></a><small>{children}</small></li>;
}

export default function About() {
  const { config, system, runtime, health, gatewaySettings, updates, openUpdates } = useRouter();
  const { status } = updates;
  const running = plain(status?.running_version) || plain(system.version);
  const installed = plain(status?.current_version), pending = plain(status?.pending_version) || (installed && running && installed !== running ? installed : "");
  const checked = Boolean(status?.last_successful_check_at) && !status?.stale && !status?.check_error;
  const [tone, state]: [Tone, string] = status?.update_available ? ["warning", `Version ${plain(status.target_version)} is available`]
    : checked ? ["good", "Up to date"] : ["neutral", "Not checked for updates"];
  const channel = status?.channel ? words(status.channel) : "";
  const live = runtime.available === true;
  const passed = health?.checks.filter(check => check.state === "healthy").length;
  const details = [`Minimal Router OS ${running || "unknown version"}`, channel && `${channel.toLowerCase()} channel`, live && [runtime.os, runtime.architecture].filter(Boolean).join("/"),
    live && runtime.uptime_seconds && `up ${duration(runtime.uptime_seconds)}`, `revision ${config.revision}`,
    health && `${passed} of ${health.checks.length} checks healthy`].filter(Boolean).join(", ");
  const resolvers = config.dhcp.dns_servers ?? [];

  const contacts: Array<[name: string, where: ReactNode, why: string, active: boolean | null]> = [
    ["DNS", resolvers.length ? resolvers.join(", ") : "Your resolvers", "Names that your devices ask for and the router does not know itself", config.wan.enabled],
    ["Time", "pool.ntp.org", "Keeps the clock exact", true],
    ["Releases", "GitHub", "Reads the list of versions every six hours. Nothing is downloaded until you install it", status ? status.enabled !== false : null],
    ["Line checks", gatewaySettings?.targets.join(", ") || "Your probe addresses", gatewaySettings ? `A short ping every ${gatewaySettings.interval_seconds} seconds` : "Short pings", gatewaySettings ? gatewaySettings.enabled : null],
    ["Dynamic DNS", config.cloudflare.ddns_provider === "noip" ? "No-IP" : "Cloudflare", "Sends your public address and the chosen name", config.cloudflare.ddns_enabled],
    ["Block lists", "jsDelivr, HaGeZi lists", "Once a day, while a DNS Filter category is on. Your lookups are never sent", null],
    ["Risk lists", "GitHub Pages, Block List Project", "While DNS Activity records. Names are compared on the router", null],
    ["Speed test", "speed.cloudflare.com", "Only when you start one", null],
  ];

  return <div id="about">
    <PageScene tone={tone} lead={<p>Software, hardware and connections to outside services.</p>} facts={<>
      <Reading label="Kept for rollback" note="Starts again if a new version does not become healthy">{plain(status?.previous_version) || (status ? "None yet" : "Unknown")}</Reading>
      <Reading label="Newest release" note={when(status?.published_at)}>{plain(status?.latest_version) || "Unknown"}</Reading>
      <Reading label="Last check" note={status?.stale ? "The answer is old" : status?.check_error ? "The latest check failed" : "Every six hours"}>{when(status?.last_successful_check_at) || "Never"}</Reading>
      <Reading label="Signed releases" note={system.update_trust_configured === false ? "No trusted key, so updates are off" : "Anything unsigned is refused"}>{system.update_trust_configured === undefined ? "Unknown" : system.update_trust_configured ? "Required" : "No key"}</Reading>
      <Reading label="Running for" note={live ? "Since the last start" : undefined}>{live ? duration(runtime.uptime_seconds) : "Unavailable"}</Reading>
    </>}>
      <State tone={tone}>{state}</State>
      <strong>{running || "Unknown"}</strong>
      <p>{pending ? `Version ${pending} starts after a restart` : channel ? status?.channel === "beta" ? "Beta channel, stable and Beta releases" : `${channel} channel, stable releases only` : "Release channel unknown"}</p>
      <button type="button" className="button primary small" onClick={event => { event.currentTarget.focus({ preventScroll: true }); openUpdates(); }}>Software update</button>
    </PageScene>

    <div className="hz-page">
      <Section icon="router" title="This router" lead="The machine and the configuration it follows.">
        <div className="hz-stack">
          <Readings label="This router">
            <Reading label="Name" className="is-long" note={<PageLink to="network">Change it under LAN & DHCP</PageLink>}>{breakable(`${config.system.hostname}.${config.system.domain}`)}</Reading>
            <Reading label="Address" mono>{config.lan.ip_address}</Reading>
            <Reading label="Processor" note={live ? runtime.architecture : undefined}>{live && runtime.cpu_count ? count(runtime.cpu_count, "core") : "Unavailable"}</Reading>
            <Reading label="Memory" note={live && finite(runtime.memory_used_bytes) ? `${bytes(runtime.memory_used_bytes)} in use` : undefined}>{live && runtime.memory_total_bytes ? bytes(runtime.memory_total_bytes) : "Unavailable"}</Reading>
            <Reading label="Storage" note={live && runtime.storage?.available ? `${bytes(runtime.storage.free_bytes)} free` : undefined}>{live && runtime.disk_total_bytes ? bytes(runtime.disk_total_bytes) : "Unavailable"}</Reading>
            <Reading label="Clock" tone={!live || runtime.time_synchronized === undefined ? "neutral" : runtime.time_synchronized ? "good" : "warning"}>{!live || runtime.time_synchronized === undefined ? "Unknown" : runtime.time_synchronized ? "Exact" : "Not synchronised"}</Reading>
            <Reading label="Configuration" note={when(config.updated_at) && `Saved ${when(config.updated_at)}`}>Revision {config.revision}</Reading>
          </Readings>
          <div>
            <CopyText label="For a support request" value={details} />
            <p className="hz-hint">No address, name or key is included. <PageLink to="recovery">Recovery</PageLink> has a redacted diagnostics file with more.</p>
          </div>
        </div>
      </Section>

      <Section icon="chip" title="What is inside" lead="Ordinary Linux parts, driven by one small control program. There are no plugins.">
        <ul className="hz-services hz-parts">{parts.map(([name, job, page, label]) => <li key={name}><strong>{name}</strong>{page && <PageLink to={page}>{label}</PageLink>}<small>{job}</small></li>)}</ul>
      </Section>

      <Section icon="internet" title="What it contacts by itself" lead="Traffic and lookup history stay on the router. These services receive requests when their features are in use.">
        <div className="hz-table"><table>
          <thead><tr><th>What</th><th>Where</th><th>Why and when</th><th>Now</th></tr></thead>
          <tbody>{contacts.map(([name, where, why, active]) => <tr key={name}>
            <td><strong>{name}</strong></td><td data-label="Where"><span>{where}</span></td><td data-label="Why"><span>{why}</span></td>
            <td data-label="Now">{active === null ? <span>When needed</span> : <State tone={active ? "good" : "off"}>{active ? "On" : "Off"}</State>}</td></tr>)}</tbody>
        </table></div>
      </Section>

      <Section icon="help" span={6} title="Help and project" lead="Remove passwords, addresses and names before you post a log or a picture anywhere.">
        <ul className="hz-services hz-outside">
          <li><a href={`${import.meta.env.BASE_URL}help.html`} target="_blank" rel="noreferrer">Help and operator guide</a><small>On this router, also without Internet</small></li>
          <Outside href={PROJECT} name="Source code">Everything that runs here can be read</Outside>
          <Outside href={`${PROJECT}/releases`} name="Releases">What changed in every version</Outside>
          <Outside href={`${PROJECT}/issues`} name="Report a problem">Search first, then open a new report</Outside>
          <Outside href={`${PROJECT}/security/advisories/new`} name="Report a security problem">Private, not visible to others</Outside>
        </ul>
      </Section>

      <Section icon="book" span={6} title="Licences" lead="Free to use, change and share, without a warranty.">
        <Fold summary="Minimal Router OS" note="MIT"><pre>{licence}</pre></Fold>
        <Fold summary="Typefaces Geologica and Inter" note="SIL Open Font Licence 1.1"><pre>{`Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)\n${fontLicence}`}</pre></Fold>
        <Fold summary="Block lists" note="By their authors"><p>HaGeZi DNS Blocklists and The Block List Project publish the lists that DNS Filter and DNS Activity download. Each list keeps its own licence.</p></Fold>
      </Section>
    </div>
  </div>;
}
