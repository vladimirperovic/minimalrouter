import { FormEvent, MouseEvent, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import AuthGate from "./components/AuthGate";
import AppearancePicker from "./components/AppearancePicker";
import StudioOverview from "./components/StudioOverview";
import { DeviceNavigation } from "./components/DeviceLink";
import DashboardSearch from "./components/DashboardSearch";
import MobileNavigationBehavior from "./components/MobileNavigationBehavior";
import { DESIGN_STORAGE_KEY, THEME_STORAGE_KEY, initialDesign, initialDark } from "./theme/preferences";
import ClassicOverview from "./components/ClassicOverview";
import SecuritySettings from "./components/SecuritySettings";
import ProfileMenu from "./components/ProfileMenu";
import PendingChangeBanner from "./components/PendingChangeBanner";
import UpdateDialog from "./components/UpdateDialog";
import { clearConfiguration, previewAndApplyConfig, readConfiguration, useConfiguration } from "./lib/configuration";
import { apiFetch, responseError, useReadOnlySession } from "./lib/api";
import { updateBadgeLabel, useUpdates } from "./lib/updates";
import type { GatewaySettings, GatewaySummary, PendingTransaction, RouterConfig, SystemStatus } from "./api-types";
import DashboardSections, { type SectionID } from "./components/DashboardSections";
import { assertUnchanged } from "./lib/network";
import { confirmDiscard, hasUnsavedChanges } from "./lib/unsavedChanges";
import { useApplianceHealth } from "./components/HealthBanner";
import { DNSRiskProvider, useDNSRisk } from "./lib/dnsRisk";
import { DNSRiskCallout } from "./components/DNSRiskPanel";
import "./DashboardApp.css";
import "./ClassicDashboard.css";
import "./components/DashboardAdditions.css";

const navigationGroups: Array<{ label: string; items: Array<[SectionID, string]> }> = [
  { label: "", items: [["overview", "Overview"], ["gateway", "Gateway Quality"], ["network", "LAN & DHCP"]] },
  { label: "Protect", items: [["firewall", "Firewall"], ["security", "Security"], ["dns-filter", "DNS Filter"]] },
  { label: "Connect", items: [["qos", "QoS / SQM"], ["wireguard", "WireGuard"], ["cloudflare", "DynDNS"], ["wifi", "Wi-Fi AP"]] },
  { label: "Operate", items: [["traffic", "Traffic"], ["dns-activity", "DNS Activity"], ["squid", "Squid Proxy"], ["recovery", "Recovery"], ["logs", "Logs"]] },
];

const navigation = navigationGroups.flatMap((group) => group.items);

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

function sectionFromHash(): SectionID {
  const candidate = window.location.hash.slice(1);
  return navigation.some(([id]) => id === candidate) ? candidate as SectionID : "overview";
}

const navIcons: Record<SectionID, ReactNode> = {
  overview: <path d="M3 3h8v8H3zM13 3h8v5h-8zM13 12h8v9h-8zM3 15h8v6H3z" />,
  gateway: <path d="M22 12h-4l-3 9L9 3l-3 9H2" />,
  network: <><circle cx="5" cy="5" r="2" /><circle cx="19" cy="5" r="2" /><circle cx="12" cy="19" r="2" /><path d="m6.8 6.1 4 10.9M17.2 6.1l-4 10.9M7 5h10" /></>,
  firewall: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />,
  qos: <path d="M5 20V10M10 20V4M15 20v-7M20 20V7" />,
  wireguard: <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />,
  cloudflare: <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z" />,
  squid: <path d="M2 20h20M4 20V9h16v11M12 9V5m-4 0h8M12 20v-4h-2m2 4h-2" />,
  "dns-filter": <path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z" />,
  wifi: <path d="M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01" />,
  recovery: <path d="M23 4v6h-6M1 20v-6h6M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />,
  security: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></>,
  logs: <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8" />,
  traffic: <><path d="M3 3v18h18" /><path d="m7 15 4-4 3 3 5-6" /></>,
  "dns-activity": <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></>,
};

function rawField(form: FormData, name: string) {
  return String(form.get(name) ?? "");
}

function field(form: FormData, name: string) {
  return rawField(form, name).trim();
}

function Dashboard() {
  const [active, setActive] = useState<SectionID>(sectionFromHash);
  const [deviceTarget, setDeviceTarget] = useState<{ address: string | null }>({ address: null });
  const deviceAddress = deviceTarget.address;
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [dark, setDark] = useState(initialDark);
  const [design, setDesign] = useState(initialDesign);
  const [pendingTx, setPendingTx] = useState<ReturnType<typeof pendingChange>>(null);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const pollController = useRef<AbortController | null>(null);
  const { health, unavailable: healthUnavailable } = useApplianceHealth();
  const { summary: dnsRisk } = useDNSRisk();
  // One update controller for the whole dashboard: the sidebar entry and the
  // profile menu open the same dialog over the same state.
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
    if (!dashboardReady || deviceAddress !== null) return;
    const frame = window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "instant" }));
    return () => window.cancelAnimationFrame(frame);
  }, [active, dashboardReady, deviceAddress]);

  const showSection = useCallback(async (id: SectionID, address: string | null = null, fromHistory = false) => {
    if (id !== active && hasUnsavedChanges() && !await confirmDiscard()) {
      if (fromHistory) history.replaceState(null, "", `#${active}`);
      return false;
    }
    if (!fromHistory && location.hash !== `#${id}`) history.pushState(null, "", `#${id}`);
    // Re-selecting LAN exits a deep link. Preserve ordinary, user-entered filters.
    if (id !== active || address !== null || deviceAddress) setDeviceTarget({ address });
    setActive(id);
    setMenuOpen(false);
    setNotificationsOpen(false);
    if (address === null) window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: "instant" });
      document.getElementById("dashboard-title")?.focus({ preventScroll: true });
    });
    return true;
  }, [active, deviceAddress]);

  useEffect(() => {
    const syncSection = () => void showSection(sectionFromHash(), null, true);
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

  const deviceNavigation = useMemo(() => ({
    ...deviceTarget,
    open: (address: string) => showSection("network", address),
  }), [deviceTarget, showSection]);

  const navigateToSection = (event: MouseEvent<HTMLAnchorElement>, id: SectionID) => {
    event.preventDefault();
    showSection(id);
  };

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

  function saveService(event: FormEvent<HTMLFormElement>, success: string, mutate: (next: RouterConfig, fields: FormData) => void) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const secrets = Array.from(form.querySelectorAll<HTMLInputElement>('input[type="password"]'));
    return applyConfig(next => {
      if (secrets.some(input => rawField(fields, input.name) === "[REDACTED]")) {
        throw new Error("Enter a new secret or leave the field blank to keep the saved value.");
      }
      mutate(next, fields);
    }, success).then(saved => {
      // Secret-only changes return the same masked config and do not remount the form.
      if (saved) delete form.dataset.unsaved;
      if (saved) for (const input of secrets) {
        if (input.value === fields.get(input.name)) input.value = "";
      }
      return saved;
    });
  }

  const submitWireGuardClient = (event: FormEvent<HTMLFormElement>) => {
    return saveService(event, "WireGuard client settings applied.", (next, form) => {
      assertUnchanged(config?.wg_client, next.wg_client);
      next.wg_client = {
        ...next.wg_client,
        endpoint: field(form, "client_endpoint"),
        public_key: field(form, "client_public_key"),
        preshared_key: form.has("remove_preshared_key") ? "" : field(form, "client_preshared_key") || next.wg_client.preshared_key,
        address: field(form, "client_address"),
        allowed_ips: field(form, "client_allowed_ips").split(",").map(item => item.trim()).filter(Boolean),
        persistent_keepalive: Number(field(form, "client_keepalive")),
        private_key: field(form, "client_private_key") || next.wg_client.private_key,
      };
    });
  };

  const toggleWGClient = (enabled: boolean) => {
    void applyConfig((next) => {
      next.wg_client = { ...next.wg_client, enabled };
    }, enabled ? "WireGuard client enabled." : "WireGuard client disabled.");
  };

  const applyGatewayMonitoring = (settings: GatewaySettings) => {
    if (busy || readOnly || !gatewaySettings) return;
    void (async () => {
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
      } catch (settingsError) {
        setError(settingsError instanceof Error ? settingsError.message : "Gateway settings update failed");
      } finally {
        setBusy(false);
      }
    })();
  };
  const submitCloudflare = (event: FormEvent<HTMLFormElement>) => {
    return saveService(event, "Dynamic DNS configuration applied.", (next, form) => {
      assertUnchanged(config?.cloudflare, next.cloudflare);
      const provider = field(form, "provider");
      const previousProvider = next.cloudflare.ddns_provider || "cloudflare";
      const credential = rawField(form, "credential");
      if (provider !== previousProvider && !credential) throw new Error("Enter the new provider credential to switch Dynamic DNS providers.");
      next.cloudflare = {
        ...next.cloudflare,
        ddns_provider: provider,
        ddns_username: field(form, "username"),
        domain: field(form, "domain"),
        zone_name: field(form, "zone"),
        api_token: credential || next.cloudflare.api_token,
      };
    });
  };

  const submitSquid = (event: FormEvent<HTMLFormElement>) => {
    return saveService(event, "Squid proxy configuration applied.", (next, form) => {
      assertUnchanged(config?.squid_proxy, next.squid_proxy);
      next.squid_proxy = {
        ...next.squid_proxy,
        port: Number(field(form, "port")),
        username: field(form, "username"),
        password: rawField(form, "password") || next.squid_proxy.password,
      };
    });
  };

  const submitWiFi = (event: FormEvent<HTMLFormElement>) => {
    return saveService(event, "Wi-Fi configuration applied.", (next, form) => {
      assertUnchanged(config?.wifi, next.wifi);
      const ssid = rawField(form, "ssid");
      const passphrase = rawField(form, "passphrase");
      const encoder = new TextEncoder();
      if (!ssid || encoder.encode(ssid).length > 32) throw new Error("SSID must contain 1–32 bytes.");
      const bytes = encoder.encode(passphrase).length;
      if (passphrase && (bytes < 12 || bytes > 63)) throw new Error("Wi-Fi passphrase must contain 12–63 bytes.");
      next.wifi = {
        ...next.wifi,
        interface: field(form, "interface"),
        ssid,
        passphrase: passphrase || next.wifi.passphrase,
        band: field(form, "band"),
        channel: Number(field(form, "channel")),
        hide_ssid: form.has("hide_ssid"),
      };
    });
  };

  const toggleCloudflare = (enabled: boolean) => {
    void applyConfig((next) => {
      next.cloudflare = { ...next.cloudflare, ddns_enabled: enabled };
    }, enabled ? "Dynamic DNS enabled." : "Dynamic DNS disabled.");
  };

  const toggleSquid = (enabled: boolean) => {
    void applyConfig((next) => {
      next.squid_proxy = { ...next.squid_proxy, enabled };
    }, enabled ? "Squid proxy enabled." : "Squid proxy disabled.");
  };

  const toggleWiFi = (enabled: boolean) => {
    void applyConfig((next) => {
      next.wifi = { ...next.wifi, enabled };
    }, enabled ? "Wi-Fi access point enabled." : "Wi-Fi access point disabled.");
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

  const changePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const oldPassword = String(form.get("old_password") ?? "");
    const newPassword = String(form.get("new_password") ?? "");
    const confirm = String(form.get("confirm_password") ?? "");
    if (newPassword.length < 12 || newPassword !== confirm) {
      setError("New password must be at least 12 characters and both entries must match.");
      return false;
    }
    setBusy(true);
    try {
      const response = await apiFetch("/api/v1/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
      });
      if (!response.ok) throw new Error(await responseError(response, `Password change failed (${response.status})`));
      window.dispatchEvent(new Event("minimalrouter:unauthorized"));
      return true;
    } catch (passwordError) {
      setError(passwordError instanceof Error ? passwordError.message : "Password change failed");
      return false;
    } finally {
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
  const memoryPercent = runtime.memory_total_bytes ? Math.round(((runtime.memory_used_bytes || 0) / runtime.memory_total_bytes) * 100) : 0;
  const diskPercent = runtime.disk_total_bytes ? Math.round(((runtime.disk_used_bytes || 0) / runtime.disk_total_bytes) * 100) : 0;
  const leases = useMemo(() => runtime.dhcp_leases || [], [runtime.dhcp_leases]);

  if (!config) {
    return <main className="dashboard-loading"><p>{error || liveError || "Loading secure router state…"}</p><button className="button secondary" onClick={() => void load()} type="button">Retry</button></main>;
  }

  const activeLabel = navigation.find(([id]) => id === active)?.[1] || "Overview";
  const failingChecks = health?.checks?.filter((check) => check.state !== "healthy") ?? [];
  const riskCount = dnsRisk?.new_count ?? 0;
  const recoveryRequired = Boolean(system.recovery_required || health?.state === "recovery_required");
  const alertTarget = recoveryRequired ? "recovery" : failingChecks.length || healthUnavailable || systemStale
    ? "overview" : riskCount ? "dns-activity" : "overview";
  const alerts = [
    recoveryRequired && "Recovery required.",
    systemStale && "System data may be out of date.",
    healthUnavailable && "Appliance health could not be read.",
    failingChecks.length > 0 && `Checks needing attention: ${failingChecks.map(check => check.label).join(", ")}.`,
    riskCount > 0 && `${riskCount} new DNS risk alert${riskCount === 1 ? "" : "s"}.`,
  ].filter(Boolean);
  const alertSummary = alerts.join(" ") || "No active appliance alerts. All health checks are passing.";

  const Overview = design === "studio" ? StudioOverview : ClassicOverview;
  const notificationButton = (className: string) => (
    <button aria-label={`Notifications: ${alertSummary}`} className={className}
      onClick={async () => { if (await showSection(alertTarget)) setNotificationsOpen(true); }} type="button">
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
      {alerts.length > 0 && <i aria-hidden="true" />}
    </button>
  );

  return (
    <div className="dashboard-app">
      <a inert={menuOpen} className="dashboard-skip" href="#dashboard-title" onClick={event => {
        event.preventDefault();
        document.getElementById("dashboard-title")?.focus();
      }}>Skip to content</a>
      <MobileNavigationBehavior open={menuOpen} setOpen={setMenuOpen} />
      <aside id="dashboard-sidebar" className={menuOpen ? "dashboard-sidebar is-open" : "dashboard-sidebar"}>
        <div className="dashboard-brand">{design === "studio" && <span className="studio-brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M7 24V8l9 9 9-9v16" fill="none" stroke="currentColor" strokeWidth="3"/></svg></span>}<div className="dashboard-brand-title"><strong>{design === "studio" ? "minimal." : "minimalrouter"}</strong>{design === "studio" && <small>ROUTER OS</small>}</div></div>
        <nav className="dashboard-navigation" aria-label="Router sections">
          <div className="dashboard-shortcuts">
            <DashboardSearch sections={navigation} navigate={showSection}
              readOnly={readOnly}
              preferences={choice => {
                setMenuOpen(false);
                setAppearanceOpen(choice === "appearance");
                setAccountOpen(choice === "account");
              }}
              devices={() => showSection("network", "")}
              updates={() => { setMenuOpen(false); setUpdateDialogOpen(true); }}
            />
            {menuOpen && notificationButton("mobile-notifications")}
          </div>
          {navigationGroups.map((group) => <section className="dashboard-nav-group" key={group.label || "top"}>
            {group.label !== "" && <h2>{group.label}</h2>}
            <div>{group.items.map(([id, label]) => (
              <a className={active === id ? "is-active" : ""} aria-current={active === id ? "page" : undefined} href={`#${id}`} key={id} onClick={(event) => navigateToSection(event, id)}><svg className="dashboard-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{navIcons[id]}</svg><span>{label}</span>{id === "dns-activity" && riskCount > 0 && <b className="dns-risk-nav-count" aria-label={`${riskCount} new alerts`}>{riskCount > 99 ? "99+" : riskCount}</b>}</a>
            ))}</div>
          </section>)}
        </nav>
        <div className="dashboard-sidebar-footer">
          {updateBadge
            ? <button className="sidebar-update-button" onClick={event => { event.currentTarget.focus({ preventScroll: true }); setUpdateDialogOpen(true); }} type="button">
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
                <span>{updateBadge}</span>
              </button>
            : <button className="sidebar-update-link" onClick={event => { event.currentTarget.focus({ preventScroll: true }); setUpdateDialogOpen(true); }} type="button">Updates</button>}
          <div className="dashboard-brand-revision">Minimal Router OS <span>{system.version && system.version !== "dev" ? system.version : `r${config.revision}`}</span></div>
        </div>
      </aside>

      <main className="dashboard-main" inert={menuOpen}>
        <header className="dashboard-topbar classic-topbar">
          <div className="classic-page-heading"><h1 id="dashboard-title" tabIndex={-1}>{activeLabel}</h1></div>
          <div className="classic-topbar-actions">
            <div className="classic-live-sync"><i aria-hidden="true" /><span><strong>{systemStale ? "Out of date" : "Live"}</strong><small>{lastRefresh ? `Updated ${lastRefresh.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : systemStale ? "Unavailable" : "Connecting"}</small></span></div>
            <AppearancePicker open={appearanceOpen} setOpen={setAppearanceOpen}
              design={design} onDesign={setDesign} dark={dark} onDark={setDark} />
            <button title={dark ? "Switch to light mode" : "Switch to dark mode"} aria-pressed={dark} className="classic-topbar-button" onClick={() => setDark((value) => !value)} type="button" aria-label="Toggle appearance">
              {dark
                ? <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20.7 15.2A8.5 8.5 0 0 1 8.8 3.3 8.5 8.5 0 1 0 20.7 15.2Z" /></svg>
                : <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3.8" /><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42" /></svg>}
            </button>
            {notificationButton("classic-topbar-button classic-notification-button")}
            <a aria-label="Help and operator guide" className="classic-topbar-button classic-help-button" href={`${import.meta.env.BASE_URL}help.html`} rel="noreferrer" target="_blank"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9.2" /><path d="M9.2 9.2a2.8 2.8 0 1 1 3.9 2.6c-.7.3-1.1.8-1.1 1.6" /><circle cx="12" cy="16.8" r=".5" /></svg><span>Help</span></a>
            <ProfileMenu open={accountOpen} setOpen={setAccountOpen}
              changePassword={changePassword} logout={logout} error={error} setError={setError} openUpdates={() => setUpdateDialogOpen(true)} updateAvailable={Boolean(updates.status?.update_available)} />
          </div>
        </header>

        {readOnly && <div className="dashboard-alert is-warning" role="status">Read-only session. Sign out and sign back in to make changes.</div>}
        {(error || liveError) && <div className="dashboard-alert is-error" role="alert">{error || liveError}<button aria-label="Dismiss error" onClick={() => error ? setError("") : setLiveError("")} type="button">✕</button></div>}
        {notificationsOpen && <div className={`dashboard-alert ${alerts.length ? "is-warning" : "is-success"}`} role="status">{alertSummary}<button aria-label="Dismiss notifications" onClick={() => setNotificationsOpen(false)} type="button">✕</button></div>}
        {notice && <div className="dashboard-alert is-success" role="status">{notice}<button aria-label="Dismiss notice" onClick={() => setNotice("")} type="button">✕</button></div>}
        {system.recovery_required && <div className="dashboard-alert is-error" role="alert"><strong>Recovery required:</strong> {system.recovery_reason || "Canonical reconciliation failed."}<button className="button primary classic-alert-recover" disabled={busy || readOnly} onClick={() => void triggerRecovery()} type="button">{busy ? "Recovering..." : "Reconcile now"}</button></div>}
        {pendingTx && <PendingChangeBanner key={pendingTx.id} transaction={pendingTx} config={config}
          disabled={busy || readOnly} recoveryRequired={!!system.recovery_required || (pendingTx.state === "RecoveryRequired" && system.recovery_required !== false)}
          refresh={refreshAfterDeadline} resolve={resolvePending} />}

        <DeviceNavigation.Provider value={deviceNavigation}>
          {active !== "dns-activity" && (riskCount > 0 || active === "overview" || active === "security" || active === "dns-filter") && <DNSRiskCallout onOpen={() => showSection("dns-activity")} />}
          {active === "overview" && <Overview config={config} system={system} runtime={runtime} gatewaySummary={gatewaySummary} gatewayTargetCount={gatewaySettings?.targets.length ?? 0} memoryPercent={memoryPercent} diskPercent={diskPercent} lastRefresh={lastRefresh} health={health} healthUnavailable={healthUnavailable} onOpenUpdates={() => setUpdateDialogOpen(true)} />}
          {active === "security" && <SecuritySettings config={config} onError={setError} />}
          {active !== "security" && !(active === "overview" && design === "studio") && (
            <DashboardSections
              key={active}
              active={active}
              health={healthUnavailable ? null : health}
              applyConfig={applyConfig}
              applyGatewayMonitoring={applyGatewayMonitoring}
              busy={busy}
              networkChangePending={!!pendingTx}
              config={config}
              gatewaySummary={gatewaySummary}
              gatewaySettings={gatewaySettings}
              leases={leases}
              load={load}
              setError={setError}
              submitCloudflare={submitCloudflare}
              submitSquid={submitSquid}
              submitWiFi={submitWiFi}
              submitWireGuardClient={submitWireGuardClient}
              toggleWGClient={toggleWGClient}
              toggleCloudflare={toggleCloudflare}
              toggleSquid={toggleSquid}
              toggleWiFi={toggleWiFi}
              runtime={runtime}
            />
          )}
        </DeviceNavigation.Provider>
      </main>

      {updateDialogOpen && <UpdateDialog controller={updates} readOnly={readOnly} onClose={() => setUpdateDialogOpen(false)} />}
    </div>
  );
}

export default function DashboardApp() {
  return <AuthGate><DNSRiskProvider><Dashboard /></DNSRiskProvider></AuthGate>;
}
