import { Component, lazy, Suspense, type ComponentType, type ReactNode } from "react";
import type { SectionID } from "../horizon/places";
import { Notice } from "../horizon/ui";
import Overview from "./Overview";

// A page can fail to load while the appliance is restarting or after an
// update. Keep the navigation and any pending access confirmation usable.
class PageBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="hz-page is-alone"><Notice tone="bad" action={<button type="button" className="button secondary small" onClick={() => window.location.reload()}>Reload dashboard</button>}>
      This page could not be opened.</Notice></div>;
  }
}

function page(load: () => Promise<{ default: ComponentType }>): ComponentType {
  const Page = lazy(load);
  return function Loaded() {
    return <PageBoundary><Suspense fallback={<p className="hz-loading" role="status">Loading</p>}><Page /></Suspense></PageBoundary>;
  };
}

export const views: Record<SectionID, ComponentType> = {
  overview: Overview,
  gateway: page(() => import("./Gateway")),
  qos: page(() => import("./QoS")),
  cloudflare: page(() => import("./DynamicDNS")),
  network: page(() => import("./Network")),
  wifi: page(() => import("./WiFi")),
  wireguard: page(() => import("./WireGuard")),
  firewall: page(() => import("./Firewall")),
  "dns-filter": page(() => import("./DNSFilter")),
  squid: page(() => import("./Squid")),
  traffic: page(() => import("./Traffic")),
  "dns-activity": page(() => import("./DNSActivity")),
  security: page(() => import("./Security")),
  recovery: page(() => import("./Recovery")),
  logs: page(() => import("./Logs")),
  about: page(() => import("./About")),
};
