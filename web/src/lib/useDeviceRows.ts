import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "../horizon/router";
import { apiFetch } from "./api";
import { deviceRows } from "./deviceInventory";
import type { DeviceInventory } from "./network";
import { useDevicePauses } from "./useDevicePauses";
import { useVisiblePolling } from "./useVisiblePolling";

const CHANGED = "minimalrouter:devices-changed";
/** Tells every open list of devices to read again. */
export const devicesChanged = () => { window.dispatchEvent(new Event(CHANGED)); };

/** Leases, reservations, pauses and recent traffic, joined by address. */
export function useDeviceRows() {
  const { config } = useRouter();
  const [inventory, setInventory] = useState<DeviceInventory | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const read = () => setAgain(value => value + 1);
    window.addEventListener(CHANGED, read);
    return () => window.removeEventListener(CHANGED, read);
  }, []);
  const key = `${config.revision}:${again}`;
  const { pauses, available: pausesKnown, change } = useDevicePauses(key);
  const poll = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch("/api/v1/network/devices", { signal });
      if (!response.ok) throw new Error("Device inventory unavailable");
      const next = await response.json() as DeviceInventory;
      if (signal.aborted) return;
      if (!Array.isArray(next.leases) || !next.lease_status || !next.activity) throw new Error("Invalid inventory");
      setInventory(previous => ({ ...next, leases: next.lease_status.available ? next.leases : previous?.leases || [] }));
      setFailed(false);
    } catch { if (!signal.aborted) setFailed(true); }
  }, []);
  useVisiblePolling(poll, 30_000, true, key);

  const reservations = config.dhcp.static_leases, status = inventory?.lease_status;
  const activity = !failed && config.accounting?.enabled === true && inventory?.activity.enabled && inventory.activity.available && Array.isArray(inventory.activity.devices) ? inventory.activity.devices : null;
  const observedAt = Math.floor(Date.parse(inventory?.updated_at ?? "") / 1000);
  const rows = useMemo(() => deviceRows(inventory?.leases ?? [], reservations ?? [], pauses, activity ?? [], observedAt), [inventory?.leases, reservations, pauses, activity, observedAt]);
  return {
    rows, inventory, failed, observedAt,
    /** Traffic per device is known. */
    measured: activity !== null,
    /** Some devices may be missing from the rows. */
    incomplete: failed || !status?.available || status.truncated || status.rejected_entries > 0,
    pausesKnown: pausesKnown === true, pausesFailed: pausesKnown === false, changePause: change,
  };
}
