import { useState } from "react";
import { useReadOnlySession } from "../lib/api";
import { readMeasurement, useSpeedTest } from "../lib/useSpeedTest";

export default function OverviewSpeedTest({ connected }: { connected: boolean }) {
  const [previous] = useState(readMeasurement);
  const readOnly = useReadOnlySession();
  const { measurement: current, running, error, measure } = useSpeedTest();
  const measurement = current ?? previous;
  const measuredAt = typeof measurement?.measured_at === "number" ? new Date(measurement.measured_at) : null;
  const timestamp = measuredAt && Number.isFinite(measuredAt.getTime()) ? measuredAt.toLocaleString() : "Time unavailable";
  return <div className="overview-speed-test">
    <dt>Line speed</dt>
    <dd className={measurement ? undefined : "is-info"} aria-live="polite">{running ? "Testing…" : measurement ? `${measurement.download_mbps.toFixed(0)} / ${measurement.upload_mbps.toFixed(0)}` : "Not measured"}</dd>
    <dd className="overview-detail">
      <small title={measurement ? `Last measurement: ${timestamp}` : undefined}>{measurement ? "Mbps down / up" : "On-demand measurement"}</small>
      <button type="button" className="overview-inline-action" onClick={() => void measure()} disabled={readOnly || running || !connected}
        aria-describedby="overview-speed-note">{running ? "Testing…" : measurement ? "Test again ↻" : "Measure speed ↻"}</button>
      <small id="overview-speed-note" className="overview-speed-note">{!connected ? "Connect WAN to measure." : "Uses Internet data; briefly bypasses QoS."}</small>
      {error && <small role="alert" className="overview-speed-error">{error}{measurement ? " Previous result retained." : ""}</small>}
    </dd>
  </div>;
}
