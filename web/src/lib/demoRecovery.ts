import type { DNSFilterPolicy, RouterConfig, Snapshot } from "../api-types";
import type { ChangePreview } from "./changeReview";
import type { RecoveryOperation } from "./recovery";

type Saved = Snapshot & { settings: RouterConfig };
type Applied = { id: string; state: "Committed" | "AwaitingConfirmation"; confirmation_deadline?: string };
type Router = {
  config: () => RouterConfig; pending: () => string | null; review: (next: RouterConfig) => ChangePreview;
  apply: (next: RouterConfig) => Applied; policy: () => DNSFilterPolicy; setPolicy: (next: DNSFilterPolicy) => void;
};

const DAY = 86_400_000;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const checksum = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), value => value.toString(16).padStart(2, "0")).join("");

/** Older settings of the demo, so that a snapshot has something to bring back. */
function earlier(config: RouterConfig, change: (settings: RouterConfig) => void) { const settings = structuredClone(config); change(settings); return settings; }

/** Snapshots, backups and restores of the demo. Nothing is encrypted and no router is touched. */
export function createDemoRecovery(router: Router) {
  const now = Date.now(), first = router.config();
  let snapshots: Saved[] = [
    { id: "s3", kind: "manual", label: "Before firewall changes", created_at: new Date(now - 3_600_000).toISOString(), revision: 41, checksum: "b7f1c3a95d24e08fa1c6d4e2b8093f7a5c1e6d2b4a8f0c3e9d7b5a1f2c4e6d80", settings: earlier(first, next => { next.firewall.custom_rules = next.firewall.custom_rules.slice(0, 1); }) },
    { id: "s2", kind: "automatic", label: "", created_at: new Date(now - DAY).toISOString(), revision: 40, checksum: "e3a8d1f60c92b4785ade3c1097f2b6d40e8a5c39b7f1d2e604a8c9b3d5e7f102", settings: earlier(first, next => { next.firewall.custom_rules = next.firewall.custom_rules.slice(0, 1); next.dhcp.static_leases = next.dhcp.static_leases.slice(0, 3); next.dhcp.lease_time = "24h"; }) },
    { id: "s1", kind: "manual", label: "Stable configuration", created_at: new Date(now - 7 * DAY).toISOString(), revision: 38, checksum: "a2e77f3101d64ea909a7f321d3ec5b9014df22c9d12d5540beae4a942f2518cf", settings: earlier(first, next => { next.wifi.channel = 44; next.qos.download_limit_mbps = 180; }) },
  ];
  let lastBackup = new Date(now - 11 * DAY).toISOString();
  let operation: RecoveryOperation | null = null;
  const imports = new Map<string, { settings: RouterConfig; policy: DNSFilterPolicy }>();

  function keep(kind: "manual" | "automatic", label = "") {
    const { revision } = router.config();
    snapshots = [{ id: `demo-${crypto.randomUUID()}`, kind, label, created_at: new Date().toISOString(), revision, checksum: checksum(), settings: structuredClone(router.config()) }, ...snapshots];
    snapshots = snapshots.filter((item, index, all) => all.slice(0, index + 1).filter(previous => previous.kind === item.kind).length <= 20);
    return snapshots[0];
  }
  const shown = ({ id, kind, label, created_at, revision, checksum }: Saved): Snapshot => ({ id, kind, label, created_at, revision, checksum });
  function candidate(settings: RouterConfig) { const { revision, updated_at } = router.config(); return { ...structuredClone(settings), revision, updated_at }; }
  function preview(settings: RouterConfig) {
    const next = candidate(settings), blockers = router.pending() ? ["Confirm or roll back the pending network change first."] : [];
    return { base_revision: next.revision, candidate: next, assessment: { can_apply: blockers.length === 0, blockers, ...router.review(next) } };
  }
  function restore(settings: RouterConfig, source: string, policy: DNSFilterPolicy | null) {
    if (router.pending()) return json({ error: "Another change is waiting for confirmation" }, 409);
    const applied = router.apply(candidate(settings));
    operation = { id: applied.id, transaction_id: applied.id, source, state: applied.state === "AwaitingConfirmation" ? "awaiting_confirmation" : policy ? "dns_pending" : "completed", target_revision: router.config().revision, started_at: new Date().toISOString(), confirmation_deadline: applied.confirmation_deadline, dns_policy: policy };
    return json(applied, applied.state === "Committed" ? 200 : 202);
  }

  return {
    keep,
    /** The pending change was confirmed or taken back, by a person or by the clock. */
    decided(id: string, confirmed: boolean) { if (operation?.id === id && operation.state === "awaiting_confirmation") operation = { ...operation, state: !confirmed ? "rolled_back" : operation.dns_policy ? "dns_pending" : "completed" }; },
    async request(url: URL, init: RequestInit): Promise<Response | null> {
      const path = url.pathname, method = (init.method ?? "GET").toUpperCase();
      const body = () => { try { return JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>; } catch { return {}; } };
      if (path === "/api/v1/recovery/status") {
        const until = router.pending();
        return json({ generated_at: new Date().toISOString(), revision: router.config().revision, last_backup_export_at: lastBackup, snapshot_count: snapshots.length, retention: { manual: 20, automatic: 20 }, pending: until ? { id: operation?.id ?? "demo", state: "AwaitingConfirmation", confirmation_deadline: until } : null, operation, demo: true });
      }
      if (path === "/api/v1/snapshots") return method === "POST" ? json({ success: true, snapshot: shown(keep("manual", String(body().label ?? "").trim())) }) : json({ snapshots: snapshots.map(shown) });
      const [, id, action] = path.match(/^\/api\/v1\/snapshots\/([^/]+)(?:\/(preview|restore))?$/) ?? [];
      if (id) {
        const snapshot = snapshots.find(item => item.id === decodeURIComponent(id));
        if (!snapshot) return json({ error: "Snapshot not found" }, 404);
        if (method === "DELETE") { snapshots = snapshots.filter(item => item !== snapshot); return json({ success: true }); }
        if (action === "restore") return restore(snapshot.settings, "snapshot", null);
        return json({ snapshot_id: snapshot.id, source: "snapshot", ...preview(snapshot.settings) });
      }
      if (path === "/api/v1/backup/export") {
        lastBackup = new Date().toISOString();
        return json({ demo: "Made-up settings of the demo. Only a real router encrypts this file.", settings: router.config(), dns_filter: router.policy() });
      }
      if (path === "/api/v1/backup/import/preview") {
        const file = init.body instanceof FormData ? init.body.get("backup") : null;
        const saved = await (file instanceof Blob ? file.text() : Promise.resolve("")).then(text => JSON.parse(text) as { demo?: string; settings: RouterConfig; dns_filter: DNSFilterPolicy }).catch(() => null);
        if (!saved?.demo || !saved.settings?.lan) return json({ error: "The demo reads only a backup that was downloaded from the demo." }, 422);
        const token = crypto.randomUUID();
        imports.set(token, { settings: saved.settings, policy: saved.dns_filter });
        return json({ import_id: token, source: "backup", expires_at: new Date(Date.now() + 600_000).toISOString(), ...preview(saved.settings), dns_filter: saved.dns_filter });
      }
      const [, token] = path.match(/^\/api\/v1\/import\/backup\/([^/]+)\/apply$/) ?? [];
      if (token) {
        const chosen = imports.get(token); imports.delete(token);
        return chosen ? restore(chosen.settings, "backup", chosen.policy) : json({ error: "Preview expired or replaced; validate again" }, 404);
      }
      const [, step] = path.match(/^\/api\/v1\/recovery\/operations\/[^/]+\/(dns|dismiss)$/) ?? [];
      if (step && operation) {
        const current = operation;
        if (step === "dismiss") { operation = { ...current, state: "dismissed" }; return json(operation); }
        operation = { ...current, state: "dns_running" };
        setTimeout(() => { if (operation?.id !== current.id) return; if (current.dns_policy) router.setPolicy(current.dns_policy); operation = { ...current, state: "completed" }; }, 2500);
        return json(operation, 202);
      }
      if (path.startsWith("/api/v1/import/")) return json({ error: "The demo cannot read pfSense files. A real router shows here what it would take over." }, 501);
      return null;
    },
  };
}
