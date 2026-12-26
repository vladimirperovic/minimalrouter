import { useEffect, useRef, useState, type FormEvent } from "react";
import type { RouterConfig, StaticLease } from "../api-types";
import { Dialog } from "../horizon/Dialog";
import { useRouter } from "../horizon/router";
import { Field, Notice } from "../horizon/ui";
import { apiFetch, responseError } from "../lib/api";
import { confirmAction } from "../lib/confirmAction";
import { addressInLAN, assertUnchanged, type AddressAssessment, type Lease } from "../lib/network";
import { devicesChanged } from "../lib/useDeviceRows";
import { insidePool, liveLeaseConflictMessage, reservationConflictMessage, reservationHostnameMessage, suggestReservationAddress } from "./deviceReservation";

const known = ["conflict", "unknown", "no_known_conflict"];

/** Gives one device the same address every time. */
export default function ReservationDialog({ leases, original, device, onClose }: {
  leases: Lease[]; original?: StaticLease; device?: { mac: string; hostname?: string; ip_address: string }; onClose: () => void;
}) {
  const { config, locked, saving, applyConfig } = useRouter();
  const target = original ?? device;
  const [start] = useState(() => ({ hostname: target?.hostname || "", mac: target?.mac || "", ip: original?.ip_address || suggestReservationAddress(config.lan.ip_address, config.dhcp.range_start,
    [...leases.map(item => item.ip_address), ...(config.dhcp.static_leases || []).map(item => item.ip_address), ...(config.dns?.records || []).map(item => item.ip)], config.lan.cidr, config.dhcp.range_end) }));
  const [draft, setDraft] = useState(start);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [checking, setChecking] = useState(false);
  const [check, setCheck] = useState<AddressAssessment | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const { hostname, mac, ip } = draft, busy = locked || working;

  const problemIn = (candidate: RouterConfig) => reservationHostnameMessage(hostname)
    || reservationConflictMessage(ip, mac, (candidate.dhcp.static_leases || []).filter(item => item.id !== original?.id))
    || addressInLAN(ip, candidate)
    || (insidePool(ip, candidate.dhcp.range_start, candidate.dhcp.range_end) ? "Choose an address outside the automatic pool." : "")
    || liveLeaseConflictMessage(ip, mac, leases);
  const problem = problemIn(config);
  const change = (next: Partial<typeof draft>) => { request.current?.abort(); request.current = null; setChecking(false); setCheck(null); setError(""); setDraft({ ...draft, ...next }); };

  const startCheck = () => {
    request.current?.abort();
    const controller = request.current = new AbortController();
    return controller;
  };
  async function assess(controller: AbortController): Promise<AddressAssessment | null> {
    const response = await apiFetch(`/api/v1/network/address-check?${new URLSearchParams({ ip, mac, exclude_reservation_id: original?.id || "" })}`, { signal: controller.signal });
    if (!response.ok) throw new Error(await responseError(response, "The address could not be checked. Try again."));
    const assessment = await response.json() as AddressAssessment;
    if (!known.includes(assessment.state)) throw new Error("The address check returned incomplete data. Try again.");
    return controller.signal.aborted || request.current !== controller ? null : assessment;
  }
  async function checkAddress() {
    if (problem || busy) return;
    const controller = startCheck();
    setChecking(true);
    setError("");
    try {
      const result = await assess(controller);
      if (result && request.current === controller) setCheck(result);
    } catch (e) {
      if (request.current === controller && !(e instanceof DOMException && e.name === "AbortError")) {
        setError(e instanceof Error ? e.message : "The address could not be checked. Try again.");
      }
    } finally {
      if (request.current === controller) setChecking(false);
    }
  }
  async function run(work: () => Promise<void>) {
    setWorking(true);
    setError("");
    try { await work(); }
    catch (e) { if (!(e instanceof DOMException && e.name === "AbortError")) setError(e instanceof Error ? e.message : "The reservation could not be saved."); }
    finally { setWorking(false); }
  }
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (problem || busy) return;
    void run(async () => {
      const assessment = await assess(startCheck());
      if (!assessment) return;
      if (assessment.state === "conflict") throw new Error(assessment.conflicts.join(" "));
      // Without the leases nobody can say that an address is free, so that is said instead.
      if (assessment.state === "unknown" && !await confirmAction("The list of leases is unavailable or incomplete, so the address could not be checked against all devices.", { title: "Reserve it anyway?", confirmLabel: "Continue" })) return;
      const reservation: StaticLease = { id: original?.id || `lease-${crypto.randomUUID()}`, hostname: hostname.trim(), mac: mac.trim().toLowerCase(), ip_address: ip.trim() };
      if (await applyConfig(next => {
        const list = next.dhcp.static_leases || [];
        if (original) assertUnchanged(original, list.find(item => item.id === original.id));
        if (assessment.revision !== next.revision) throw new Error("The settings changed during the check. Your entry is kept, try again.");
        const latest = problemIn(next);
        if (latest) throw new Error(latest);
        next.dhcp.static_leases = original ? list.map(item => item.id === original.id ? reservation : item) : [...list, reservation];
      }, `${reservation.hostname || "The device"} now always gets ${reservation.ip_address}.`)) { devicesChanged(); onClose(); }
    });
  };
  const remove = () => void run(async () => {
    if (!original || !await applyConfig(next => {
      assertUnchanged(original, next.dhcp.static_leases?.find(item => item.id === original.id));
      next.dhcp.static_leases = (next.dhcp.static_leases || []).filter(item => item.id !== original.id);
    }, "Reservation removed. The device may keep the address until its lease ends.")) return;
    devicesChanged();
    onClose();
  });

  return <Dialog icon="pin" title={original ? `Fixed address of ${original.hostname || original.mac}` : device ? `A fixed address for ${device.hostname || "this device"}` : "Reserve an address"} lead="The device then always gets this address." busy={working || saving} onClose={onClose}>
    <form data-unsaved={JSON.stringify(draft) !== JSON.stringify(start)} onSubmit={save}>
      <div className="hz-dialog-body">
        <div className="hz-fields">
          <Field wide label="Device name" hint="Letters, numbers and hyphens. The device can then be reached under this name."><input value={hostname} disabled={busy} onChange={event => change({ hostname: event.target.value })} maxLength={63} autoComplete="off" placeholder="office-laptop" /></Field>
          <Field label="MAC address"><input value={mac} readOnly={Boolean(device)} disabled={busy} required onChange={event => change({ mac: event.target.value })} placeholder="02:00:00:00:00:20" autoComplete="off" /></Field>
          <Field label="Address"><input value={ip} disabled={busy} required onChange={event => change({ ip: event.target.value.trim() })} inputMode="decimal" autoComplete="off" /></Field>
        </div>
        {(problem || error) && <p className="hz-error" role="alert">{problem || error}</p>}
        {check && <Notice tone={check.state === "conflict" ? "bad" : check.state === "unknown" ? "warning" : "good"}>
          {check.state === "conflict" ? check.conflicts.join(" ") : check.state === "unknown" ? "The list of leases is incomplete, so nobody can tell whether the address is free." : "No other device is known at this address."} {check.limitation}</Notice>}
      </div>
      <footer>{original && <button className="button quiet is-bad" type="button" disabled={busy} onClick={remove}>Remove reservation</button>}
        <button className="button quiet" type="button" disabled={busy || Boolean(problem)} onClick={() => void checkAddress()}>{checking ? "Checking" : "Check address"}</button>
        <span className="hz-spacer" />
        <button className="button primary" type="submit" disabled={busy || Boolean(problem)}>{saving ? "Saving" : original ? "Save reservation" : "Reserve IP"}</button></footer>
    </form>
  </Dialog>;
}
