import { useRef } from "react";
import type { RouterConfig, SystemStatus } from "../api-types";
import type { ApplyConfig } from "../lib/configuration";
import { assertUnchanged } from "../lib/network";
import { qosStatus } from "../lib/qos";
import { useServiceDraft } from "../lib/useServiceDraft";
import { useSpeedTest, validSuggestions, type SpeedTestResult } from "../lib/useSpeedTest";

type Props = {
  config: RouterConfig;
  runtime: NonNullable<SystemStatus["runtime"]>["qos"];
  busy: boolean;
  connected: boolean;
  applyConfig: ApplyConfig;
};

export default function QoSPanel({ config, runtime, connected, busy, applyConfig }: Props) {
  const form = useRef<HTMLFormElement>(null);
  const draft = useServiceDraft({ ...config.qos, enabled: undefined });
  const qosState = qosStatus(config, runtime);
  const { measurement, running: speedTesting, error, measure } = useSpeedTest();
  const locked = busy || speedTesting;
  const speedTest = !error && !speedTesting && measurement && validSuggestions(measurement) ? measurement : null;
  const problem = error || (!speedTesting && measurement && !speedTest ? "No valid QoS limits returned. Try again." : "");

  function toggle(enabled: boolean) {
    void applyConfig(next => {
      assertUnchanged(config.qos, next.qos);
      next.qos.enabled = enabled;
    }, enabled ? "QoS enabled." : "QoS disabled.");
  }

  async function save(suggestions?: SpeedTestResult) {
    if (locked || draft.conflict || !form.current) return;
    const fields = new FormData(form.current);
    const saved = await applyConfig(next => {
      assertUnchanged(config.qos, next.qos);
      next.qos = {
        ...next.qos,
        enabled: suggestions ? true : next.qos.enabled,
        algorithm: String(fields.get("algorithm")),
        download_limit_mbps: suggestions?.suggested_download_mbps ?? Number(fields.get("download_limit_mbps")),
        upload_limit_mbps: suggestions?.suggested_upload_mbps ?? Number(fields.get("upload_limit_mbps")),
      };
    }, "QoS configuration applied.");
    if (saved && form.current) {
      draft.reset();
      delete form.current.dataset.unsaved;
      if (suggestions) form.current.reset();
    }
  }

  return (
    <section className="dashboard-section" id="qos">
      <div className="dashboard-section-heading has-facts"><div className="subpage-hero-head"><div><p className="eyebrow">Bufferbloat control</p><h2>QoS / Smart Queue Management</h2><p className="dns-filter-intro">Shapes WAN bandwidth with CAKE or FQ-CoDel to keep latency low under load. Configured target: {config.wan.enabled ? "ppp0" : config.wan.interface || "eth0"}.</p></div><span className={`classic-status-chip ${qosState === "Active" ? "" : "is-off"}`}>{qosState === "QoS unavailable" ? qosState : `QoS ${qosState}`}</span></div><dl className="subpage-hero-facts"><div><dt>Algorithm</dt><dd>{config.qos.algorithm}<small>{qosState === "Active" ? "qdisc detected" : qosState === "Off" ? "inactive" : qosState}</small></dd></div><div><dt>Download</dt><dd>{config.qos.download_limit_mbps} Mbps<small>ingress limit</small></dd></div><div><dt>Upload</dt><dd>{config.qos.upload_limit_mbps} Mbps<small>egress limit</small></dd></div><div><dt>Interface</dt><dd>{config.wan.enabled ? "ppp0" : config.wan.interface || "eth0"}<small>shaping target</small></dd></div></dl></div>
      <div className="qos-speedtest">
        <div className="qos-speedtest-head">
          <div><h3>Speed test</h3><p>Measures WAN speed and suggests limits at 90% of the result. {connected ? "Testing uses data and temporarily pauses shaping." : "Connect WAN to measure."}</p></div>
          <button className="button secondary" disabled={locked || !connected} onClick={() => void measure()} type="button">{speedTesting ? "Testing…" : "Test speed"}</button>
        </div>
        {problem && <p role="alert">{problem}</p>}
        {speedTest && (
          <div className="qos-speedtest-result">
            <div className="qos-speedtest-measured"><small>Measured</small><b>{speedTest.download_mbps.toFixed(1)} Mbps ↓</b><span>{speedTest.upload_mbps.toFixed(1)} Mbps ↑</span></div>
            <div className="qos-speedtest-suggested"><small>Suggested for QoS</small><b>{speedTest.suggested_download_mbps.toFixed(1)} Mbps ↓</b><span>{speedTest.suggested_upload_mbps.toFixed(1)} Mbps ↑</span></div>
            <button className="button primary small" type="button" disabled={locked || draft.conflict} onClick={() => void save(speedTest)}>
              {config.qos.enabled ? "Apply suggested" : "Apply suggested and enable QoS"}
            </button>
          </div>
        )}
      </div>
      <label className="checkbox-row"><input checked={config.qos.enabled} type="checkbox" disabled={locked} onChange={e => toggle(e.target.checked)} /><span>Enable QoS traffic shaping</span></label>
      <form ref={form} onChange={draft.onChange} className="settings-form" key={draft.key} onSubmit={event => { event.preventDefault(); void save(); }}>
        {draft.notice}
        <div className="form-grid two">
          <label className="field"><span>Algorithm</span><select disabled={locked} defaultValue={draft.value.algorithm} name="algorithm"><option value="cake">CAKE (recommended)</option><option value="fq_codel">FQ-CoDel</option></select></label>
          <label className="field"><span>Download limit (Mbps)</span><input disabled={locked} defaultValue={draft.value.download_limit_mbps} max="100000" min="1" name="download_limit_mbps" required type="number" /></label>
          <label className="field form-span"><span>Upload limit (Mbps)</span><input disabled={locked} defaultValue={draft.value.upload_limit_mbps} max="100000" min="1" name="upload_limit_mbps" required type="number" /></label>
        </div>
        <p className="form-note">Set limits to ~90% of your measured WAN speed. Enabling QoS on a link with no congestion has little effect; measure latency before/after to confirm bufferbloat is reduced.</p>
        <div className="form-actions"><button className="button primary" disabled={locked || draft.conflict} type="submit">Save settings</button></div>
      </form>
    </section>
  );
}
