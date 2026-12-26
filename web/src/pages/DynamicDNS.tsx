import type { RouterConfig } from "../api-types";
import DraftSetting, { secretProblem } from "../components/DraftSetting";
import { clock, count, day } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { Field, PageLink, Reading, Setting, State } from "../horizon/ui";
import { breakable } from "../lib/breakable";
import { ddnsPublicNote, ddnsState, ddnsStateLabel, ddnsTone } from "../lib/ddnsStatus";

const NAME = "^[A-Za-z0-9][A-Za-z0-9.\\-]*\\.[A-Za-z0-9][A-Za-z0-9.\\-]*$";
const labels: Record<string, string> = { noip: "No-IP", cloudflare: "Cloudflare" };
const read = ({ cloudflare }: RouterConfig) => ({ provider: cloudflare.ddns_provider || "cloudflare", domain: cloudflare.domain, username: cloudflare.ddns_username || "", zone: cloudflare.zone_name || "", credential: "" });

export default function DynamicDNS() {
  const { config, runtime, locked, go, applyConfig } = useRouter();
  const { cloudflare } = config, { ddns } = runtime;
  const saved = cloudflare.ddns_provider || "cloudflare", name = labels[saved] ?? saved;
  const wanOff = config.wan.enabled === false, remote = config.wireguard.peers?.length ?? 0;
  const state = ddnsState(cloudflare.ddns_enabled, ddns), tone = ddnsTone(state);

  return <div id="cloudflare">
    <PageScene tone={tone} lead={<p>Keeps one name pointing at this router, even when the provider changes the public address.</p>}
      power={{ label: `Enable ${name} Dynamic DNS`, checked: cloudflare.ddns_enabled, disabled: locked || (wanOff && !cloudflare.ddns_enabled),
        note: wanOff && !cloudflare.ddns_enabled ? <><PageLink to="network" place="internet-line">Enable WAN</PageLink> before turning on updates.</> : undefined,
        onChange: enabled => void applyConfig(next => { next.cloudflare = { ...next.cloudflare, ddns_enabled: enabled }; }, enabled ? "Dynamic DNS enabled." : "Dynamic DNS disabled.") }}
      facts={<>
        <Reading label="Registered address" note={ddnsPublicNote(ddns)}>{ddns?.last_ip || "None yet"}</Reading>
        <Reading label="Last update" note={ddns?.last_update_epoch ? day(ddns.last_update_epoch * 1000) : undefined}>{ddns?.last_update_epoch ? clock(ddns.last_update_epoch * 1000) : "Never"}</Reading>
        <Reading label="Checked" note="Sent only when the address changes">Every 5 minutes</Reading>
      </>}>
      <State tone={tone}>{ddnsStateLabel[state]}</State>
      <p className="hz-hostname">{breakable(ddns?.hostname || cloudflare.domain || "No hostname yet")}</p>
      <p>{ddns?.hostname || cloudflare.domain ? "The name that is updated" : "Enter one below"}</p>
    </PageScene>

    <div className="hz-page">
      <DraftSetting icon="tag" title="Name and provider" span={6} action={cloudflare.domain ? "Change" : "Set up"} value={breakable(cloudflare.domain || "Not set")}
        note={saved === "noip" ? `${name}${cloudflare.ddns_username ? `, user ${cloudflare.ddns_username}` : ""}` : `${name}${cloudflare.zone_name ? `, zone ${cloudflare.zone_name}` : ""}`}
        label="Save settings" success="Dynamic DNS configuration applied." read={read}
        validate={draft => draft.provider !== saved && !draft.credential ? "Enter the new provider credential to switch Dynamic DNS providers." : secretProblem(draft.credential)}
        write={(next, draft) => { next.cloudflare = { ...next.cloudflare, ddns_provider: draft.provider, ddns_username: draft.username.trim(), domain: draft.domain.trim(), zone_name: draft.zone.trim(), api_token: draft.credential || next.cloudflare.api_token }; }}>
        {(draft, change, disabled) => {
          const secret = draft.provider !== saved ? "Enter new credential" : "Leave blank to keep saved credential";
          return <>
            <div className="hz-choice" role="tablist" aria-label="Dynamic DNS provider">{["noip", "cloudflare"].map(id =>
              <button key={id} type="button" role="tab" disabled={disabled} aria-selected={draft.provider === id} onClick={() => change({ ...draft, provider: id, credential: "" })}>{labels[id]}</button>)}</div>
            <div className="hz-fields">
              <Field label="Hostname"><input value={draft.domain} onChange={event => change({ ...draft, domain: event.target.value })} pattern={NAME} placeholder={draft.provider === "noip" ? "router.example.net" : "router.example.com"} title="A fully qualified hostname, for example router.example.net" autoComplete="off" /></Field>
              {draft.provider === "noip"
                ? <Field label="Username"><input value={draft.username} onChange={event => change({ ...draft, username: event.target.value })} autoComplete="username" /></Field>
                : <Field label="Cloudflare zone"><input value={draft.zone} onChange={event => change({ ...draft, zone: event.target.value })} pattern={NAME} placeholder="example.com" title="The zone name, for example example.com" autoComplete="off" /></Field>}
              <Field label={draft.provider === "noip" ? "Password or DDNS key" : "API token"} wide hint={draft.provider === "noip" ? undefined : "A token with the permission Edit DNS for this zone."}>
                <input type="password" autoComplete="new-password" value={draft.credential} onChange={event => change({ ...draft, credential: event.target.value })} placeholder={secret} /></Field>
            </div>
          </>;
        }}
      </DraftSetting>
      <Setting icon="tunnel" title="Used by" span={6} value="WireGuard" tone={config.wireguard.enabled && cloudflare.ddns_enabled ? "good" : "neutral"} action="Open" onOpen={() => go("wireguard")}>
        {config.wireguard.enabled ? `${count(remote, "remote device")} find${remote === 1 ? "s" : ""} the router under this name` : "Not turned on"}</Setting>
    </div>
  </div>;
}
