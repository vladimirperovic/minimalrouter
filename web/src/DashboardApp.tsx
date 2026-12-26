import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import AppearancePicker from "./components/AppearancePicker";
import AuthGate from "./components/AuthGate";
import DashboardSearch from "./components/DashboardSearch";
import { DeviceNavigation } from "./components/DeviceLink";
import DeviceWindow from "./components/DeviceWindow";
import { useApplianceHealth } from "./components/HealthBanner";
import PendingChangeBanner from "./components/PendingChangeBanner";
import ProfileMenu from "./components/ProfileMenu";
import UpdateDialog from "./components/UpdateDialog";
import { clock } from "./horizon/format";
import Notifications, { type Alert } from "./horizon/Notifications";
import { isSection, type SectionID } from "./horizon/places";
import { RouterContext, type Router } from "./horizon/router";
import { sections, TabBar, TopBar } from "./horizon/TopBar";
import { Notice, reveal } from "./horizon/ui";
import { trafficOutline, useTrafficDay } from "./horizon/useTrafficDay";
import { apiFetch, responseError, useReadOnlySession } from "./lib/api";
import { clearConfiguration, previewAndApplyConfig, readConfiguration, useConfiguration } from "./lib/configuration";
import { DNSRiskProvider, useDNSRisk } from "./lib/dnsRisk";
import { assertUnchanged } from "./lib/network";
import { overviewStatus } from "./lib/overviewStatus";
import { confirmDiscard, hasUnsavedChanges } from "./lib/unsavedChanges";
import { updateBadgeLabel, useUpdates } from "./lib/updates";
import { views } from "./pages";
import { DESIGN_STORAGE_KEY, THEME_STORAGE_KEY, initialDark, initialDesign } from "./theme/preferences";
import type { GatewaySettings, GatewaySummary, PendingTransaction, RouterConfig, SystemStatus } from "./api-types";

async function readStatus<T>(path: string, signal: AbortSignal, cache?: RequestCache): Promise<T | null> {
  try {
    const response = await apiFetch(path, { signal, cache });
    if (!response.ok) return null;
    const body = await response.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body as T : null;
  } catch {
    return null;
  }
}

function pendingChange(tx: PendingTransaction) {
  if (!tx.id || tx.pending === false) return null;
  // The browser's wall clock may differ from the router's. Only older
  // responses and the initial apply result need the absolute deadline.
  const ms = tx.remaining_ms ?? (Date.parse(tx.confirmation_deadline ?? "") - Date.now());
  const expiresAt = Number.isFinite(ms) ? (ms > 0 ? performance.now() + ms : 0) : null;
  return { ...tx, expiresAt };
}

/** A page loads its code and its readings first, so its sections may take a moment to appear. */
function revealSoon(id: SectionID, place?: string) {
  const until = performance.now() + 4000;
  const attempt = () => {
    if (sectionFromHash() !== id || document.querySelector('[aria-modal="true"]')) return;
    const heading = document.getElementById(id)?.querySelector<HTMLElement>("#dashboard-title");
    if (heading) {
      if (!place) { heading.focus({ preventScroll: true }); return; }
      if (reveal(place, "instant")) return;
    }
    if (performance.now() < until) window.setTimeout(attempt, 60);
  };
  window.requestAnimationFrame(attempt);
}

function sectionFromHash(): SectionID {
  const candidate = window.location.hash.slice(1);
  return isSection(candidate) ? candidate : "overview";
}

function Dashboard() {
  const [active, setActive] = useState<SectionID>(sectionFromHash);
  /** The address whose device window is open. */
  const [device, setDevice] = useState<string | null>(null);
  const config = useConfiguration();
  const readOnly = useReadOnlySession();
  const [system, setSystem] = useState<SystemStatus>({});
  const [gatewaySummary, setGatewaySummary] = useState<GatewaySummary | null>(null);
  const [gatewaySettings, setGatewaySettings] = useState<GatewaySettings | null>(null);
  const [error, setError] = useState("");
  const [liveError, setLiveError] = useState("");
  const [systemStale, setSystemStale] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [dark, setDark] = useState(initialDark);
  const [design, setDesign] = useState(initialDesign);
  const [pendingTx, setPendingTx] = useState<ReturnType<typeof pendingChange>>(null);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const pollController = useRef<AbortController | null>(null);
  const { health, unavailable: healthUnavailable } = useApplianceHealth();
  const { summary: dnsRisk } = useDNSRisk();
  const { day, failed: dayFailed } = useTrafficDay(config?.accounting?.enabled === true);
  const traffic = useMemo(() => day && trafficOutline(day), [day]);
  // One update controller for the whole dashboard: the footer and the account
  // menu open the same dialog over the same state.
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);
  const updates = useUpdates(true);
  const updateBadge = updateBadgeLabel(updates.status);

  const load = useCallback(async (fresh = false) => {
    pollController.current?.abort();
    const controller = new AbortController();
    pollController.current = controller;
    const { signal } = controller;
    // Keep a slow endpoint from delaying live readings or blocking the next poll.
    const readSignal = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
    const cache = fresh ? "reload" : undefined;
    const [configuration, status, gateway, settings, pending] = await Promise.all([
      readConfiguration({ signal: readSignal, cache }).catch(() => null),
      readStatus<SystemStatus>("/api/v1/system", readSignal, cache).then(value => {
        if (signal.aborted) return null;
        const valid = value && (value.runtime || typeof value.recovery_required === "boolean");
        setSystemStale(!valid);
        if (!valid) return null;
        setSystem(value);
        setLastRefresh(new Date());
        return value;
      }),
      readStatus<GatewaySummary>("/api/v1/gateway/summary", readSignal, cache).then(value => {
        const summary = value?.link && typeof value.link === "object" ? value : null;
        if (!signal.aborted) setGatewaySummary(summary);
        return summary;
      }),
      readStatus<GatewaySettings>("/api/v1/gateway/settings", readSignal, cache).then(value => {
        const valid = value && typeof value.enabled === "boolean" && Array.isArray(value.targets)
          && value.targets.length > 0 && value.targets.length <= 2 && value.targets.every(target => typeof target === "string")
          && Number.isInteger(value.interval_seconds) && value.interval_seconds >= 15 && value.interval_seconds <= 300;
        if (!signal.aborted) setGatewaySettings(valid ? value : null);
        return valid;
      }),
      readStatus<PendingTransaction>("/api/v1/transactions/pending", readSignal).then(tx => {
        if (tx && !signal.aborted) setPendingTx(pendingChange(tx));
        return tx;
      }),
    ]);
    if (signal.aborted) return;
    const unavailable: string[] = [];
    if (!status) unavailable.push("system status");
    if (!gateway) unavailable.push("gateway quality");
    if (!settings) unavailable.push("monitoring settings");
    if (!pending) unavailable.push("pending changes");
    setLiveError(!configuration ? "Configuration unavailable" : unavailable.length ? `Live data unavailable: ${unavailable.join(", ")}.` : "");
  }, []);
  const refreshAfterDeadline = useCallback(() => void load(true), [load]);

  useEffect(() => {
    let polling = true;
    let timer = 0;

    const schedule = () => {
      window.clearTimeout(timer);
      if (!polling || document.hidden) return;
      timer = window.setTimeout(() => void poll(), 30_000);
    };

    const poll = async () => {
      if (!polling || document.hidden) return;
      await load();
      schedule();
    };

    const onVisibilityChange = () => {
      window.clearTimeout(timer);
      if (!polling) return;
      if (document.hidden) {
        pollController.current?.abort();
        return;
      }
      // Returning to the dashboard gets one fresh coherent snapshot immediately.
      void poll();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    void poll();
    return () => {
      polling = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      pollController.current?.abort();
    };
  }, [load]);

  useEffect(() => {
    const applied = (event: Event) => {
      // A poll started before apply could still report no pending transaction.
      pollController.current?.abort();
      const { transaction: tx, refreshError } = (event as CustomEvent<{ transaction: PendingTransaction; refreshError?: string }>).detail;
      if (refreshError) setError(refreshError);
      const pending = tx?.state === "AwaitingConfirmation" ? pendingChange(tx) : null;
      setPendingTx(pending);
      if (pending) {
        // The editor may be well below the banner, especially on a phone.
        window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "instant" }));
        void load();
      }
    };
    const clear = () => clearConfiguration();
    window.addEventListener("minimalrouter:config-applied", applied);
    window.addEventListener("minimalrouter:unauthorized", clear);
    return () => {
      window.removeEventListener("minimalrouter:config-applied", applied);
      window.removeEventListener("minimalrouter:unauthorized", clear);
      clearConfiguration();
    };
  }, [load]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY && (event.newValue === "light" || event.newValue === "dark")) setDark(event.newValue === "dark");
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, dark ? "dark" : "light");
    } catch {
      // Persisting the theme is a convenience; failing to store it must never
      // break the dashboard.
    }
  }, [dark]);

  useEffect(() => {
    document.documentElement.dataset.design = design;
    try { localStorage.setItem(DESIGN_STORAGE_KEY, design); } catch { /* Storage is optional. */ }
  }, [design]);

  const dashboardReady = Boolean(config);

  useEffect(() => {
    if (!dashboardReady) return;
    const frame = window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "instant" }));
    return () => window.cancelAnimationFrame(frame);
  }, [active, dashboardReady]);

  const showSection = useCallback(async (id: SectionID, place?: string, fromHistory = false) => {
    if (id !== active && hasUnsavedChanges() && !await confirmDiscard()) {
      if (fromHistory) history.replaceState(null, "", `#${active}`);
      return false;
    }
    if (!fromHistory && location.hash !== `#${id}`) history.pushState(null, "", `#${id}`);
    setActive(id);
    setNotificationsOpen(false);
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: "instant" });
      revealSoon(id, place);
    });
    return true;
  }, [active]);

  useEffect(() => {
    const syncSection = () => void showSection(sectionFromHash(), undefined, true);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedChanges()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("hashchange", syncSection);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("hashchange", syncSection);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [showSection]);

  // Returns whether the apply succeeded so callers can show a per-section
  // confirmation only when the write actually landed.
  const applyConfig = async (mutate: (next: RouterConfig) => void, success: string): Promise<boolean> => {
    if (busy) return false;
    if (readOnly) { setError("A read-only session cannot apply configuration changes."); return false; }
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const next = await readConfiguration({ cache: "reload" });
      mutate(next);
      const result = await previewAndApplyConfig(next);
      if (result.cancelled) return false;
      const body = result.transaction;
      if (body.state !== "AwaitingConfirmation") {
        setNotice(success);
        await load();
      }
      return true;
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : "Configuration apply failed");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const triggerRecovery = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch("/api/v1/recovery/reconcile", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Recovery failed (${res.status})`);
      setNotice("Recovery successful. Services reconciled.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Recovery reconciliation failed");
    } finally {
      setBusy(false);
    }
  };

  const applyGatewayMonitoring = async (settings: GatewaySettings): Promise<boolean> => {
    if (busy || readOnly || !gatewaySettings) return false;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const latest = await apiFetch("/api/v1/gateway/settings", { cache: "reload" });
      if (!latest.ok) throw new Error("Cannot verify the current monitoring settings. Your changes have not been sent.");
      assertUnchanged(gatewaySettings, await latest.json());
      const response = await apiFetch("/api/v1/gateway/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `Gateway settings update failed (${response.status})`);
      setNotice("Gateway monitoring settings applied.");
      await load();
      return true;
    } catch (settingsError) {
      setError(settingsError instanceof Error ? settingsError.message : "Gateway settings update failed");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const resolvePending = async (action: "confirm" | "rollback") => {
    if (!pendingTx?.id || busy || readOnly) return;
    if (pendingTx.expiresAt === null || pendingTx.expiresAt <= performance.now()) {
      await load(true);
      return;
    }
    const { id } = pendingTx;
    const undo = action === "rollback";
    const failure = undo ? "Rollback could not be verified. Check the router at its previous address." : "Confirmation failed";
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const response = await apiFetch(`/api/v1/transactions/${encodeURIComponent(id)}/${action}`, { method: "POST" });
      if (!response.ok) throw new Error(await responseError(response, failure));
      if (undo) {
        const result = await response.json().catch(() => null);
        if (result?.id !== id || result?.state !== "RolledBack") throw new Error(failure);
      }
      setPendingTx(current => current?.id === id ? null : current);
      setNotice(undo ? "Previous settings restored and verified." : "Connectivity confirmed; configuration committed.");
      window.dispatchEvent(new Event("minimalrouter:transaction-resolved"));
    } catch (error) {
      setError(error instanceof Error && !(error instanceof TypeError) ? error.message : failure);
    } finally {
      // A different tab or the timeout may already have resolved this change.
      await load(true);
      setBusy(false);
    }
  };

  const logout = async () => {
    setBusy(true);
    try {
      const response = await apiFetch("/api/v1/auth/logout", { method: "POST" });
      if (!response.ok && response.status !== 401) throw new Error(`Sign out failed (${response.status}). Your session may still be active. Try signing out again.`);
      clearConfiguration();
      window.dispatchEvent(new Event("minimalrouter:unauthorized"));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Sign out failed. Your session may still be active. Try again.");
    } finally { setBusy(false); }
  };

  const runtime = systemStale ? { ...system.runtime, available: false, storage: undefined,
    dhcp_lease_status: { available: false, collected_at: "", rejected_entries: 0, truncated: false } } : system.runtime || {};
  const leases = useMemo(() => runtime.dhcp_leases || [], [runtime.dhcp_leases]);

  if (!config) return <main className="hz-loading"><p role="status">{error || liveError || "Loading the secure router state."}</p>
    <button className="button secondary" onClick={() => void load()} type="button">Retry</button></main>;

  const line = overviewStatus({ config, system, runtime, gatewaySummary, health, healthUnavailable });
  const failing = health?.checks?.filter(check => check.state !== "healthy") ?? [];
  const riskCount = dnsRisk?.new_count ?? 0;
  const alerts: Alert[] = [];
  if (system.recovery_required || health?.state === "recovery_required") alerts.push({ text: "Recovery required.", tone: "bad", to: "recovery" });
  if (systemStale) alerts.push({ text: "System data may be out of date.", tone: "warning", to: "overview" });
  if (healthUnavailable) alerts.push({ text: "Appliance health could not be read.", tone: "warning", to: "overview" });
  if (failing.length > 0) alerts.push({ text: `Checks needing attention: ${failing.map(check => check.label).join(", ")}.`, tone: "warning", to: "overview" });
  if (riskCount > 0) alerts.push({ text: `${riskCount} new DNS risk alert${riskCount === 1 ? "" : "s"}.`, tone: "warning", to: "dns-activity" });

  const badges = { "dns-activity": riskCount };
  const router: Router = {
    active, go: (id, place) => void showSection(id, place), config, system, runtime, leases, gatewaySummary, gatewaySettings, health, healthUnavailable, lastRefresh,
    day, dayFailed, traffic, badges, stale: systemStale, saving: busy, locked: busy || readOnly, readOnly, changePending: !!pendingTx,
    load, applyConfig, applyGatewayMonitoring, setError, tell: message => { setError(""); setNotice(message); }, updates, openUpdates: () => setUpdateDialogOpen(true),
  };
  const Page: ComponentType = views[active];
  const version = system.version && system.version !== "dev" ? system.version : `r${config.revision}`;
  const synced = lastRefresh ? clock(lastRefresh) : "";
  const navigation = { active, go: router.go, badges };

  return <RouterContext value={router}><DeviceNavigation value={setDevice}>
    <div className="hz-app">
      <a className="hz-skip" href="#dashboard-title" onClick={event => { event.preventDefault(); document.getElementById("dashboard-title")?.focus(); }}>Skip to content</a>
      <TopBar {...navigation} online={line.connectionKnown ? line.connected : null}>
        <span className={`hz-sync ${systemStale ? "is-stale" : ""}`} title={systemStale ? "The router did not answer the last request" : `Live, updated at ${synced || "the first reading"}`}>
          <i aria-hidden="true" /><span className="sr-only">{systemStale ? "Out of date" : "Live"}{synced && ", updated "}</span>{synced || (systemStale ? "Unavailable" : "Connecting")}</span>
        <DashboardSearch sections={sections} navigate={showSection} readOnly={readOnly}
          preferences={choice => { setAppearanceOpen(choice === "appearance"); setAccountOpen(choice === "account"); }}
          devices={() => void showSection("network", "network-devices")} updates={() => setUpdateDialogOpen(true)} />
        <Notifications alerts={alerts} open={notificationsOpen} setOpen={setNotificationsOpen} />
        <AppearancePicker open={appearanceOpen} setOpen={setAppearanceOpen} design={design} onDesign={setDesign} dark={dark} onDark={setDark} />
        <ProfileMenu open={accountOpen} setOpen={setAccountOpen} logout={logout}
          openUpdates={() => setUpdateDialogOpen(true)} updateAvailable={Boolean(updates.status?.update_available)} />
      </TopBar>

      <main className="hz-main">
        <div className="hz-messages">
          {pendingTx && <PendingChangeBanner key={pendingTx.id} transaction={pendingTx} config={config} disabled={busy || readOnly}
            recoveryRequired={!!system.recovery_required || (pendingTx.state === "RecoveryRequired" && system.recovery_required !== false)}
            refresh={refreshAfterDeadline} resolve={resolvePending} />}
          {system.recovery_required && <Notice tone="bad" title="Recovery required." action={<button className="button primary small" disabled={busy || readOnly} onClick={() => void triggerRecovery()} type="button">{busy ? "Recovering" : "Reconcile now"}</button>}>
            {system.recovery_reason || "Canonical reconciliation failed."}</Notice>}
          {liveError && <Notice tone="bad" dismiss="Dismiss error" onDismiss={() => setLiveError("")}>{liveError}</Notice>}
          {readOnly && <Notice>Read-only session. Sign out and sign back in to make changes.</Notice>}
        </div>
        <Page key={active} />
      </main>

      <footer className="hz-footer">
        <a href="#about" onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); router.go("about"); }}>Minimal Router OS {version}</a>
        <button type="button" className="hz-link" onClick={event => { event.currentTarget.focus({ preventScroll: true }); setUpdateDialogOpen(true); }}>{updateBadge || "Updates"}</button>
        <a href={`${import.meta.env.BASE_URL}help.html`} rel="noreferrer" target="_blank">Help and operator guide</a>
      </footer>
      <TabBar {...navigation} />
      <div className="hz-toasts">
        {error && <Notice tone="bad" dismiss="Dismiss error" onDismiss={() => setError("")}>{error}</Notice>}
        {notice && <Toast key={notice} text={notice} clear={setNotice} />}
      </div>
      {device !== null && <DeviceWindow address={device} onClose={() => setDevice(null)} />}
      {updateDialogOpen && <UpdateDialog controller={updates} readOnly={readOnly} onClose={() => setUpdateDialogOpen(false)} />}
    </div>
  </DeviceNavigation></RouterContext>;
}

/** What was just done. It leaves by itself, unless the reader is on it. Errors stay until they are dismissed. */
function Toast({ text, clear }: { text: string; clear: (text: string) => void }) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held) return;
    const timer = window.setTimeout(() => clear(""), 9000);
    return () => window.clearTimeout(timer);
  }, [held, clear]);
  return <div onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
    <Notice tone="good" dismiss="Dismiss notice" onDismiss={() => clear("")}>{text}</Notice></div>;
}

export default function DashboardApp() {
  return <AuthGate><DNSRiskProvider><Dashboard /></DNSRiskProvider></AuthGate>;
}
