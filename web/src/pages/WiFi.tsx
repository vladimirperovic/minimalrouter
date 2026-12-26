import DraftSetting, { secretProblem } from "../components/DraftSetting";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { Field, Reading, State } from "../horizon/ui";
import { breakable } from "../lib/breakable";
import { useInterfaces } from "../lib/useInterfaces";

// The appliance accepts 1 to 11 on 2.4 GHz and exactly 36, 40, 44 or 48 on the portable 5 GHz profile.
const channels: Record<string, number[]> = { "2.4ghz": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], "5ghz": [36, 40, 44, 48] };
const bands: Array<[id: string, name: string, note: string]> = [["2.4ghz", "2.4 GHz", "Slower, longer reach"], ["5ghz", "5 GHz", "Faster, shorter reach"]];
const size = (text: string) => new TextEncoder().encode(text).length;

export default function WiFi() {
  const { config, locked, applyConfig } = useRouter();
  const { wifi } = config, tone = wifi.enabled ? "good" : "off";
  const radios = useInterfaces().filter(item => /^(wl|ath|ra)/.test(item.name));
  const [, band, reach] = bands.find(([id]) => id === wifi.band) ?? ["", wifi.band, ""];
  const careful = "Devices on this Wi-Fi drop off for a moment. Without your confirmation afterwards the router goes back on its own.";
  return <div id="wifi">
    <PageScene tone={tone} lead={<p>The wireless network of this router. Wi-Fi devices join the same LAN as wired ones.</p>}
      power={{ label: "Enable the access point", checked: wifi.enabled, disabled: locked,
        onChange: enabled => void applyConfig(next => { next.wifi = { ...next.wifi, enabled }; }, enabled ? "Wi-Fi access point enabled." : "Wi-Fi access point disabled.") }}
      facts={<>
        <Reading label="Band" note={reach}>{band}</Reading>
        <Reading label="Channel">{wifi.channel}</Reading>
        <Reading label="Radio" note={radios.length > 0 ? radios.some(item => item.name === wifi.interface) ? "Found in this router" : "Not found in this router" : undefined}>{wifi.interface || "Not chosen"}</Reading>
      </>}>
      <State tone={tone}>{wifi.enabled ? "Wi-Fi Enabled" : "Wi-Fi Off"}</State>
      <p className="hz-hostname">{breakable(wifi.ssid || "No name yet")}</p>
      <p>{wifi.enabled ? "The name of the wireless network" : "Saved, but not on the air"}</p>
    </PageScene>

    <div className="hz-page">
      <DraftSetting icon="wifi" title="Name" value={breakable(wifi.ssid || "Not set")} note={wifi.hide_ssid ? "Hidden, devices have to type it" : "Visible to everyone nearby"} lead={careful} label="Save name" success="Wi-Fi name saved."
        read={({ wifi }) => ({ ssid: wifi.ssid, hidden: wifi.hide_ssid })} write={(next, draft) => { next.wifi = { ...next.wifi, ssid: draft.ssid, hide_ssid: draft.hidden }; }}
        validate={draft => !draft.ssid || size(draft.ssid) > 32 ? "The name must have 1 to 32 bytes in UTF-8." : ""}>
        {(draft, change) => <>
          <Field label="Name of the network (SSID)"><input required maxLength={32} value={draft.ssid} onChange={event => change({ ...draft, ssid: event.target.value })} autoComplete="off" /></Field>
          <label className="hz-check"><input type="checkbox" checked={draft.hidden} onChange={event => change({ ...draft, hidden: event.target.checked })} /><span>Hide the name<small>Devices must then type it by hand. It does not make the network safer.</small></span></label>
        </>}
      </DraftSetting>
      <DraftSetting icon="key" title="Password" value={wifi.passphrase ? "Saved" : "Not set"} note="12 to 63 bytes in UTF-8" lead={careful} label="Save password" success="Wi-Fi password saved."
        read={() => ""} write={(next, draft) => { next.wifi = { ...next.wifi, passphrase: draft }; }}
        validate={draft => size(draft) < 12 || size(draft) > 63 ? "The password must have 12 to 63 bytes in UTF-8." : secretProblem(draft)}>
        {(draft, change) => <Field label="New password" hint="Every device has to enter it once."><input type="password" autoComplete="new-password" required maxLength={63} value={draft} onChange={event => change(event.target.value)} /></Field>}
      </DraftSetting>
      <DraftSetting icon="pulse" title="Band and channel" value={`${band}, channel ${wifi.channel}`} note={reach} lead={careful} label="Save radio" success="Wi-Fi radio settings saved."
        read={({ wifi }) => ({ band: channels[wifi.band] ? wifi.band : "2.4ghz", channel: wifi.channel, radio: wifi.interface })}
        write={(next, draft) => { next.wifi = { ...next.wifi, band: draft.band, channel: draft.channel, interface: draft.radio.trim() }; }}>
        {(draft, change, disabled) => <>
          <div className="hz-picks">{bands.map(([id, name, note]) => <label key={id} className="hz-pick"><input type="radio" name="band" checked={draft.band === id} onChange={() => change({ ...draft, band: id, channel: channels[id].includes(wifi.channel) ? wifi.channel : channels[id][0] })} /><span><strong>{name}</strong><small>{note}</small></span></label>)}</div>
          <div><p className="hz-label" id="wifi-channel">Channel</p><div className="hz-numbers" role="group" aria-labelledby="wifi-channel">{channels[draft.band].map(item =>
            <button key={item} type="button" disabled={disabled} aria-pressed={draft.channel === item} aria-label={`Channel ${item}`} onClick={() => change({ ...draft, channel: item })}>{item}</button>)}</div></div>
          <Field label="Radio interface"><input value={draft.radio} onChange={event => change({ ...draft, radio: event.target.value })} list="wifi-radios" autoComplete="off" /></Field>
          <datalist id="wifi-radios">{radios.map(item => <option key={item.name} value={item.name} />)}</datalist>
        </>}
      </DraftSetting>
    </div>
  </div>;
}
