import { useState } from "react";
import { useReadOnlySession } from "../lib/api";
import { readMeasurement, useSpeedTest } from "../lib/useSpeedTest";

/** One of the readings in the water: the measured line, and the button that measures it. */
export default function OverviewSpeedTest({ connected }: { connected: boolean }) {
  const [previous] = useState(readMeasurement);
  const readOnly = useReadOnlySession();
  const { measurement: current, running, error, measure } = useSpeedTest();
  const measurement = current ?? previous;
  const measuredAt = typeof measurement?.measured_at === "number" ? new Date(measurement.measured_at) : null;
  const timestamp = measuredAt && Number.isFinite(measuredAt.getTime()) ? measuredAt.toLocaleString() : "Time unavailable";
  return <div className="hz-speed">
    <dt>Line speed</dt>
    <dd aria-live="polite">{running ? "Testing" : measurement ? `${measurement.download_mbps.toFixed(0)} / ${measurement.upload_mbps.toFixed(0)}` : "Not measured"}</dd>
    <dd className="hz-reading-note">
      {measurement && <span title={`Last measurement: ${timestamp}`}>Mbps down / up </span>}
      <button type="button" className="hz-link" onClick={() => void measure()} disabled={readOnly || running || !connected}
        title={connected ? "Uses Internet data and briefly bypasses QoS." : "Connect WAN to measure."}>{running ? "Testing" : measurement ? "Test again" : "Measure speed"}</button>
      {error && <span role="alert" className="hz-error">{error}{measurement ? " Previous result retained." : ""}</span>}
    </dd>
  </div>;
}
