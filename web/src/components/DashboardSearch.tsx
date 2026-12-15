import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { SectionID } from "./DashboardSections";
import "./DashboardSearch.css";

// Search static labels locally. Never index router data, form values or logs.
const descriptions: Record<SectionID, string> = {
  overview: "System health, live bandwidth and NTP time synchronization",
  gateway: "Latency, packet loss, reconnect WAN and restart services",
  network: "LAN addresses, DHCP, DNS records and WAN / PPPoE",
  firewall: "Connection checks, rules and port forwards",
  security: "Trusted networks, sign-ins and two-factor authentication (2FA)",
  "dns-filter": "Blocklists, exceptions, device profiles and schedules",
  qos: "Speed test, bandwidth limits, CAKE and FQ-CoDel",
  wireguard: "VPN peers, QR codes and outbound client tunnel",
  cloudflare: "Dynamic DNS with No-IP or Cloudflare",
  wifi: "Wireless network, SSID, channel and password",
  traffic: "Usage, monthly totals, per-device accounting and CSV export",
  "dns-activity": "Lookups, sites, risk alerts and history",
  squid: "Proxy authentication and restricted clients",
  recovery: "Backup, restore, snapshots, diagnostics and migration",
  logs: "Audit events, startup timeline, reboot history and exports",
};

const keywords: Partial<Record<SectionID, string>> = {
  overview: "cpu memory ram storage disk uptime",
  network: "mtu subnet hostname dns resolver uplink",
  gateway: "gateway recovery downtime outages monitor",
  firewall: "port forwarding nat rules",
  security: "totp login management access authentication",
  "dns-filter": "adblock ads parental controls exceptions exemptions filtering",
  qos: "shaping bufferbloat upload download",
  cloudflare: "ddns noip provider",
  wifi: "wifi wlan hotspot access point",
  recovery: "import pfsense export restore configuration",
};
const words = (text: string) => text.toLowerCase().replace(/[-‐‑]/g, "").split(/[^a-z0-9]+/).filter(Boolean);

type Props = {
  sections: [SectionID, string][];
  navigate: (id: SectionID) => void;
  devices: () => void;
  updates: () => void;
  preferences: (choice: "account" | "appearance") => void;
  readOnly: boolean;
};

export default function DashboardSearch({ sections, navigate, devices, updates, preferences, readOnly }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    function shortcut(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.shiftKey || event.isComposing ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      if (dialog.current?.open) {
        event.preventDefault();
        input.current?.focus();
        return;
      }
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      event.preventDefault();
      setOpen(true);
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);
  useEffect(() => {
    if (!open) return;
    dialog.current?.showModal();
    input.current?.focus();
  }, [open]);

  const terms = words(query);
  const results = open ? [
    { label: "Devices & reservations", detail: "LAN & DHCP · IP, MAC, internet pause and wake", extra: "lease leases static address hostname", run: devices },
    ...sections.map(([id, label]) => ({ label, detail: descriptions[id], extra: keywords[id], run: () => navigate(id) })),
    { label: "Updates", detail: "Firmware version and release information", run: updates },
    { label: "Appearance", detail: "Theme, light and dark mode, Noema and Studio", run: () => preferences("appearance") },
    { label: "Account", detail: readOnly ? "Read-only session and sign out" : "Change password and sign out", extra: "logout signout", run: () => preferences("account") },
  ].filter(result => {
    if (!terms.length) return !query.trim();
    const searchable = words([result.label, result.detail, "extra" in result ? result.extra : ""].join(" "));
    return terms.every(term => searchable.some(word => word.startsWith(term)));
  }) : [];

  function close() {
    dialog.current?.close();
    setOpen(false);
    setQuery("");
  }
  function choose(index: number) {
    if (!results[index]) return;
    close();
    results[index].run();
  }
  function onKey(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === "Enter" && event.target === input.current) {
      event.preventDefault();
      if (terms.length) choose(0);
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".dashboard-search-results button"));
    if (!items.length) return;
    event.preventDefault();
    const index = items.findIndex(item => item === event.target);
    const next = index + (event.key === "ArrowDown" ? 1 : -1);
    if (next === -1 || next === items.length) input.current?.focus();
    else items[next < 0 ? items.length - 1 : next].focus();
  }

  return <>
    <button type="button" className="dashboard-search-trigger" aria-haspopup="dialog"
      aria-keyshortcuts="Control+k Meta+k" onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        setOpen(true);
      }}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <circle cx="10" cy="10" r="6.5" /><path d="m15 15 6 6"/>
      </svg>
      Find settings <kbd aria-hidden="true">{navigator.platform.includes("Mac") ? "⌘ K" : "Ctrl K"}</kbd>
    </button>
    {open && createPortal(
      <dialog className="dashboard-search" ref={dialog} onCancel={close}
        onClick={event => {
          if (event.target !== event.currentTarget) return;
          const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
          if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close();
        }}
        aria-labelledby="dashboard-search-title" onKeyDown={onKey}>
        <header>
          <h2 id="dashboard-search-title">Find settings</h2>
          <button type="button" aria-label="Close search" onClick={close}>×</button>
        </header>
        <input type="search" ref={input} aria-label="Search pages and settings" autoComplete="off"
          placeholder="Try DHCP, VPN or backup" value={query} onChange={event => {
            setQuery(event.target.value);
            list.current?.scrollTo(0, 0);
          }} />
        <div className="dashboard-search-results" ref={list}>
          <p role="status" className={results.length ? "sr-only" : undefined}>
            {results.length ? `${results.length} results` : "No matching pages. Try another term."}
          </p>
          {results.map(({label, detail}, index) =>
            <button key={label} type="button" onClick={() => choose(index)}>
              <strong>{label}</strong><small>{detail}</small>
            </button>)}
        </div>
      </dialog>, document.body)}
  </>;
}
