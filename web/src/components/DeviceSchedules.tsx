import { useId, useState, type FormEvent } from "react";
import { Dialog } from "../horizon/Dialog";
import { count } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { Field, Fold, Icon, PageLink, PowerSwitch, Section, Sign, State, Switch, type Tone } from "../horizon/ui";
import { createDefaultKidsGrid, createKidsProfile, describeSchedule, gridToDayWindows, managedServices, normalizeDayWindows, routerClock, routerMoment, type DayWindows, type DeviceProfile } from "../lib/deviceProfiles";
import { dnsClockZone, type DNSProfileStatus, type DNSStatus } from "../lib/dnsProtection";
import { knownDevices } from "../lib/knownDevices";
import { assertUnchanged, sameValue } from "../lib/network";
import DeviceOptions from "./DeviceOptions";
import { ExactTimes, WeekChart, WeekPainter } from "./WeekSchedule";

const LIMIT = 64, starters = ["youtube", "steam", "wiki"];
const serviceName = (id: string) => managedServices.find(([service]) => service === id)?.[1] ?? id;
const split = (text: string) => text.split(/[\s,]+/).filter(Boolean);

function Editor({ profile, clock, onClose }: { profile: DeviceProfile | null; clock: string; onClose: () => void }) {
  const { config, leases, locked, changePending, saving, applyConfig } = useRouter();
  const options = useId();
  // The settings as they were when this dialog opened. Another session's edit must not be overwritten.
  const [base] = useState(() => structuredClone(config.adguard));
  const [name, setName] = useState(profile?.name ?? "Kids");
  const [addresses, setAddresses] = useState(profile?.ip_addresses ?? []);
  const [typed, setTyped] = useState("");
  const [services, setServices] = useState(profile?.services ?? starters);
  const [windows, setWindows] = useState<DayWindows>(() => profile ? structuredClone(normalizeDayWindows(profile.schedule)) : gridToDayWindows(createDefaultKidsGrid()));
  const [repainted, setRepainted] = useState(false);
  const [start, setStart] = useState(!profile);
  const [error, setError] = useState("");
  const busy = locked || changePending, names = knownDevices(config, leases);
  const reserved = new Set(config.dhcp.static_leases?.map(lease => lease.ip_address));
  const change = (next: DayWindows) => { setWindows(next); setRepainted(true); setError(""); };
  const add = () => { setAddresses([...new Set([...addresses, ...split(typed)])]); setTyped(""); setError(""); };

  async function write(profiles: (current: DeviceProfile[]) => DeviceProfile[], success: string) {
    const saved = await applyConfig(next => {
      assertUnchanged(base.enabled, next.adguard.enabled);
      assertUnchanged(base.device_profiles ?? [], next.adguard.device_profiles ?? []);
      assertUnchanged(base.filter_devices ?? [], next.adguard.filter_devices ?? []);
      next.adguard = { ...next.adguard, enabled: base.enabled || (!profile && start), filter_devices: [], device_profiles: profiles((next.adguard.device_profiles ?? []) as DeviceProfile[]) };
    }, success);
    if (saved) onClose();
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");
    try {
      const next = createKidsProfile({ id: profile?.id, name, addresses: [...addresses, ...split(typed)], services, dayWindows: windows });
      next.enabled = profile?.enabled ?? true;
      // A schedule nobody touched keeps the form in which it was saved.
      if (profile && !repainted) next.schedule = structuredClone(profile.schedule);
      await write(current => profile ? current.map(item => item.id === profile.id ? next : item) : [...current, next], profile ? "Device profile updated." : "Device profile added.");
    } catch (e) { setError((e as Error).message); }
  }

  const dirty = name !== (profile?.name ?? "Kids") || typed.trim() !== "" || repainted || !sameValue(addresses, profile?.ip_addresses ?? []) || !sameValue(services, profile?.services ?? starters);
  return <Dialog wide icon="calendar" title={profile ? profile.name : "Add a device profile"} lead="Which devices, which services, and when they are allowed." busy={saving} onClose={onClose}>
      <form aria-label={profile ? "Edit device profile" : "New device profile"} data-unsaved={dirty} onSubmit={event => void save(event)}>
        <div className="hz-dialog-body">
          <fieldset className="hz-group-fields" disabled={busy}>
            <div className="hz-fields">
              <Field label="Profile name"><input value={name} required maxLength={64} autoComplete="off" onChange={event => setName(event.target.value)} /></Field>
              <div className="hz-adder"><Field label="Add a device"><input value={typed} list={options} autoComplete="off" placeholder="Name or address" onChange={event => setTyped(event.target.value)}
                onKeyDown={event => { if (event.key === "Enter" && typed.trim()) { event.preventDefault(); add(); } }} /></Field>
                <button type="button" className="button secondary" disabled={!typed.trim()} onClick={add}>Add</button></div>
              <DeviceOptions id={options} />
              <ul className="hz-chips is-wide" aria-label="Devices in this profile">{addresses.map(ip => <li key={ip} className="hz-chip"><span>{names.get(ip) ?? ip}{names.has(ip) && <small>{ip}</small>}</span>
                <button type="button" aria-label={`Remove ${ip} from this profile`} onClick={() => setAddresses(addresses.filter(item => item !== ip))}><Icon name="close" /></button></li>)}
                {addresses.length === 0 && <li className="hz-hint">No device chosen yet.</li>}</ul>
              {addresses.some(ip => !reserved.has(ip)) && <p className="hz-hint is-wide">A schedule follows the address. Reserve it under LAN & DHCP, so the device keeps it.</p>}
            </div>
            <fieldset className="hz-services-picker"><legend>Services that follow these hours</legend><div className="hz-chips">{managedServices.map(([id, label]) => <label key={id} className="hz-chip">
              <input type="checkbox" checked={services.includes(id)} onChange={() => { setServices(services.includes(id) ? services.filter(item => item !== id) : [...services, id]); setError(""); }} />{label}</label>)}</div></fieldset>
            <WeekPainter windows={windows} onChange={change} disabled={busy} />
            <Fold summary="Exact times" note="Hours and minutes"><ExactTimes windows={windows} onChange={change} disabled={busy} /></Fold>
            {!profile && !base.enabled && <Switch label="Turn schedules on with this profile" note="They are off now. This also turns on the small list of ads and trackers that comes with the firmware." checked={start} onChange={event => setStart(event.target.checked)} />}
          </fieldset>
          <p className="hz-hint">The hours follow the router clock{clock && `, now ${clock}`}. A device with a VPN or encrypted DNS of its own can get around them.</p>
          {error && <p className="hz-error" role="alert">{error}</p>}
        </div>
        <footer>{profile && <button type="button" className="button quiet is-bad" disabled={busy} onClick={() => void write(current => current.filter(item => item.id !== profile.id), "Device profile removed.")}>Delete profile</button>}
          <span className="hz-spacer" /><button type="button" className="button secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="button primary" disabled={busy}>{saving ? "Reviewing" : "Save profile"}</button></footer>
      </form>
  </Dialog>;
}

function stateOf(profile: DeviceProfile, engine: boolean, status?: DNSProfileStatus): [Tone, string] {
  if (!profile.enabled) return ["off", "Paused"];
  if (!engine) return ["off", "Schedules are off"];
  return status?.state === "allowed" ? ["good", "Allowed now"] : status?.state === "blocked" ? ["bad", "Blocked now"] : ["neutral", "Scheduled"];
}

/** Hours for chosen services on chosen devices. */
export default function DeviceSchedules({ status }: { status: DNSStatus | null }) {
  const { config, leases, locked, changePending, applyConfig } = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const profiles = (config.adguard.device_profiles ?? []) as DeviceProfile[], engine = config.adguard.enabled;
  const busy = locked || changePending, names = knownDevices(config, leases);
  const reserved = new Set(config.dhcp.static_leases?.map(lease => lease.ip_address));
  const now = routerClock(status?.router_time), time = status?.router_time ? `${status.router_time.slice(11, 16)}, ${dnsClockZone(status.router_time, status.timezone)}` : "";
  // What the router says about a profile counts only for the saved configuration.
  const states = new Map(status?.config_revision === config.revision ? status.profiles.map(item => [item.id, item]) : []);
  const visible = profiles.filter(profile => [profile.name, ...profile.ip_addresses, ...profile.ip_addresses.map(ip => names.get(ip)), ...profile.services.map(serviceName)].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const edited = open ? profiles.find(profile => profile.id === open) ?? null : null;

  const save = (success: string, change: (adguard: typeof config.adguard) => void) => void applyConfig(next => {
    assertUnchanged(config.adguard.enabled, next.adguard.enabled);
    assertUnchanged(config.adguard.device_profiles ?? [], next.adguard.device_profiles ?? []);
    change(next.adguard);
  }, success);
  const turn = (on: boolean) => save(on ? "Schedules and the built-in list are on." : "Schedules and the built-in list are off.", adguard => { adguard.enabled = on; });

  return <Section bare id="dns-schedules" title="Device schedules" lead={<>Hours for chosen services on chosen devices, by the router clock{time ? `, now ${time}` : ", which is unavailable now"}.{engine ? "" : " The switch also turns on a small built-in list of ads and trackers."}</>}
    action={<><label className="hz-aside-switch"><span>{engine ? "On" : "Off"}</span><PowerSwitch label="Schedules and the built-in list" checked={engine} disabled={busy} onChange={turn} /></label>
      <button type="button" className="button primary" disabled={busy || profiles.length >= LIMIT} onClick={event => { event.currentTarget.focus(); setOpen(""); }}><Icon name="plus" />Add a profile</button></>}>
    {profiles.length > 6 && <div className="hz-toolbar"><label className="hz-search"><Icon name="search" /><input type="search" aria-label="Search device profiles" placeholder="Name, device or service" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <span role="status">{query ? `${visible.length} of ` : ""}{count(profiles.length, "profile")}</span></div>}
    {profiles.length > 0 && visible.length === 0 && <p className="hz-empty">No profile matches this search.</p>}
    <ul className="hz-members is-wide">{visible.map(profile => {
      const planned = states.get(profile.id), [tone, word] = stateOf(profile, engine, planned), windows = normalizeDayWindows(profile.schedule), on = profile.enabled && engine;
      const loose = profile.ip_addresses.filter(ip => !reserved.has(ip));
      return <li key={profile.id} className={`hz-member hz-schedule ${on ? "is-on" : "is-paused"}`} aria-label={profile.name}>
        <header><Sign icon="calendar" tone={on ? "good" : "off"} /><div><h3>{profile.name}</h3><State tone={tone}>{word}{planned?.next_change_at && `, ${planned.next_state === "allowed" ? "allowed again" : "blocked"} from ${routerMoment(planned.next_change_at, status?.router_time)}`}</State></div>
          <PowerSwitch label={`Profile ${profile.name}`} checked={profile.enabled} disabled={busy} onChange={() => save(`Profile ${profile.name} ${profile.enabled ? "paused" : "resumed"}.`,
            adguard => { adguard.device_profiles = profiles.map(item => item.id === profile.id ? { ...item, enabled: !item.enabled } : item); })} /></header>
        <WeekChart windows={windows} now={now} muted={!on} label={`Allowed hours of ${profile.name}: ${describeSchedule(profile)}`} />
        <p className="hz-tags">{profile.services.map(service => <span key={service} className="hz-tag">{serviceName(service)}</span>)}</p>
        <p className="hz-hint">{profile.ip_addresses.map(ip => names.get(ip) ?? ip).join(", ")}{loose.length > 0 && <>. {loose.length === profile.ip_addresses.length ? "The address" : loose.join(", ")} may change, <PageLink to="network" place="network-devices">reserve it</PageLink></>}</p>
        <button type="button" className="hz-setting-open" disabled={busy} aria-label={`Edit ${profile.name}`} onClick={event => { event.currentTarget.focus({ preventScroll: true }); setOpen(profile.id); }}>Change<Icon name="arrow" /></button>
      </li>;
    })}
      {profiles.length === 0 && <li><button type="button" className="hz-newcomer" disabled={busy} onClick={event => { event.currentTarget.focus(); setOpen(""); }}><Sign icon="plus" />Give a device its own hours</button></li>}</ul>
    {open !== null && (open === "" || edited) && <Editor key={open} profile={edited} clock={time} onClose={() => setOpen(null)} />}
  </Section>;
}
