import DraftSetting from "../components/DraftSetting";
import { finite, moment } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { Field, Icon, Notice, PageLink, Reading, Readings, Section, State, type Tone } from "../horizon/ui";
import { assertUnchanged } from "../lib/network";
import { qosStatus } from "../lib/qos";
import { readMeasurement, useSpeedTest, validSuggestions, type SpeedTestResult } from "../lib/useSpeedTest";

const tones: Record<string, Tone> = { Active: "good", Off: "off", "Not applied": "warning" };
const methods: Record<string, string> = { cake: "CAKE", fq_codel: "FQ-CoDel" };

export default function QoS() {
  const { config, runtime, gatewaySummary, locked: busy, applyConfig } = useRouter();
  const { qos } = config;
  const connected = runtime.available === true && runtime.wan_connected === true;
  const state = qosStatus(config, runtime.qos), tone = tones[state] ?? "neutral";
  const { measurement, running: testing, error, measure } = useSpeedTest();
  const locked = busy || testing;
  const result = !error && !testing && measurement && validSuggestions(measurement) ? measurement : null;
  const problem = error || (!testing && measurement && !result ? "No valid QoS limits returned. Try again." : "");
  const before = result ?? readMeasurement();

  const toggle = (enabled: boolean) => void applyConfig(next => {
    assertUnchanged(qos, next.qos);
    next.qos.enabled = enabled;
  }, enabled ? "QoS enabled." : "QoS disabled.");
  const adopt = (suggested: SpeedTestResult) => void applyConfig(next => {
    assertUnchanged(qos, next.qos);
    next.qos = { ...next.qos, enabled: true, download_limit_mbps: suggested.suggested_download_mbps, upload_limit_mbps: suggested.suggested_upload_mbps };
  }, "Suggested limits applied.");

  return <div id="qos">
    <PageScene tone={tone} lead={<p>Keeps calls and games quick while something else fills the line.</p>}
      power={{ label: "Enable QoS", checked: qos.enabled, disabled: locked, onChange: toggle }}
      facts={<>
        <Reading label="In the kernel" tone={tone} note={state === "Active" ? "Both queues found" : state === "Off" ? "Nothing is shaped" : "The queues could not be confirmed"}>{state}</Reading>
        <Reading label="Upload limit" note={qos.enabled ? "In use" : "Saved, not in use"}>{qos.upload_limit_mbps} Mbps</Reading>
        <Reading label="Shaped on" note="Both directions">{config.wan.enabled ? "ppp0" : config.wan.interface || "eth0"}</Reading>
        <Reading label="Latency now" note={<PageLink to="gateway">Gateway Quality</PageLink>}>{gatewaySummary?.available && finite(gatewaySummary.latency_ms) ? `${gatewaySummary.latency_ms.toFixed(1)} ms` : "Unavailable"}</Reading>
      </>}>
      <State tone={tone}>{state === "QoS unavailable" ? state : `QoS ${state}`}</State>
      <strong>{qos.download_limit_mbps} <small>Mbps</small></strong>
      <p>Download limit{qos.enabled ? "" : ", saved but not in use"}</p>
    </PageScene>

    <div className="hz-page">
      <Section title="Speed test" icon="gauge" tone={result ? "good" : undefined} lead={connected ? "Measures the line and suggests limits. It uses data and pauses shaping for about half a minute." : "Connect WAN to measure."}
        action={<button className={`button ${result ? "secondary" : "primary"}`} disabled={locked || !connected} onClick={() => void measure()} type="button">{testing ? "Testing" : "Test speed"}</button>}>
        {problem && <Notice tone="bad">{problem}</Notice>}
        {testing ? <div className="hz-operation" role="status"><strong>Measuring the line</strong><span>Download first, then upload.</span><progress aria-label="Speed test in progress" /></div>
          : before && <div className="hz-speed"><Readings label="Speed test result">
            <Reading label="Measured down" note={result ? `Suggested ${result.suggested_download_mbps}` : before.measured_at ? moment(new Date(before.measured_at)) : undefined}>{before.download_mbps.toFixed(1)} Mbps</Reading>
            <Reading label="Measured up" note={result ? `Suggested ${result.suggested_upload_mbps}` : undefined}>{before.upload_mbps.toFixed(1)} Mbps</Reading>
          </Readings>{result && <button className="button primary" type="button" disabled={locked} onClick={() => adopt(result)}><Icon name="check" />{qos.enabled ? "Apply suggested" : "Apply suggested and enable QoS"}</button>}</div>}
      </Section>

      <DraftSetting icon="scale" title="Limits" span={6} value={<>{qos.download_limit_mbps} down, {qos.upload_limit_mbps} up <small>Mbps</small></>} note="About 90% of what the line really gives"
        lead="Set them a little below the real speed. The queue then forms in the router, where it can be managed." label="Save limits" success="QoS limits saved."
        read={({ qos }) => ({ down: String(qos.download_limit_mbps), up: String(qos.upload_limit_mbps) })}
        write={(next, draft) => { next.qos = { ...next.qos, download_limit_mbps: Number(draft.down), upload_limit_mbps: Number(draft.up) }; }}>
        {(draft, change) => <div className="hz-fields">
          <Field label="Download limit (Mbps)"><input type="number" min="1" max="100000" required value={draft.down} onChange={event => change({ ...draft, down: event.target.value })} /></Field>
          <Field label="Upload limit (Mbps)"><input type="number" min="1" max="100000" required value={draft.up} onChange={event => change({ ...draft, up: event.target.value })} /></Field>
        </div>}
      </DraftSetting>

      <DraftSetting icon="filter" title="Method" span={6} value={methods[qos.algorithm] ?? qos.algorithm} note={qos.algorithm === "fq_codel" ? "Lighter on the processor" : "Shares the line fairly between devices"}
        label="Save method" success="QoS method saved." read={({ qos }) => qos.algorithm} write={(next, draft) => { next.qos = { ...next.qos, algorithm: draft }; }}>
        {(draft, change) => <div className="hz-picks">{[["cake", "CAKE (recommended)", "Shares the line fairly between devices."], ["fq_codel", "FQ-CoDel", "Lighter on the processor."]].map(([id, name, note]) =>
          <label key={id} className="hz-pick"><input type="radio" name="algorithm" checked={draft === id} onChange={() => change(id)} /><span><strong>{name}</strong><small>{note}</small></span></label>)}</div>}
      </DraftSetting>
    </div>
  </div>;
}
