import { createContext, useContext } from "react";
import type { ApplianceHealth, GatewaySettings, GatewaySummary, RouterConfig, SystemStatus } from "../api-types";
import type { ApplyConfig } from "../lib/configuration";
import type { Lease } from "../lib/network";
import type { UpdatesController } from "../lib/updates";
import type { Outline } from "./landscape";
import type { SectionID } from "./places";
import type { TrafficDay } from "./useTrafficDay";

/** Everything a page may read or do. The logic stays in DashboardApp; pages only present it. */
export type Router = {
  active: SectionID;
  /** Opens a page, at one of its sections when that is given. */
  go: (id: SectionID, place?: string) => void;
  config: RouterConfig;
  system: SystemStatus;
  runtime: NonNullable<SystemStatus["runtime"]>;
  leases: Lease[];
  gatewaySummary: GatewaySummary | null;
  gatewaySettings: GatewaySettings | null;
  health: ApplianceHealth | null;
  healthUnavailable: boolean;
  lastRefresh: Date | null;
  /** Measured traffic of this day and the one before. */
  day: TrafficDay | null;
  dayFailed: boolean;
  /** The same traffic as a landscape, once it is measured. */
  traffic: Outline | null;
  /** Alerts waiting on a page. */
  badges: Partial<Record<SectionID, number>>;
  stale: boolean;
  /** A change is being saved. */
  saving: boolean;
  /** Saving, or a session that may not change anything. */
  locked: boolean;
  readOnly: boolean;
  changePending: boolean;
  load: () => Promise<void>;
  applyConfig: ApplyConfig;
  /** Answers whether the settings were saved, so the window with the form can close. */
  applyGatewayMonitoring: (settings: GatewaySettings) => Promise<boolean>;
  setError: (message: string) => void;
  /** Reports what a page has just done. */
  tell: (message: string) => void;
  updates: UpdatesController;
  openUpdates: () => void;
};

export const RouterContext = createContext<Router | null>(null);

export function useRouter(): Router {
  const router = useContext(RouterContext);
  if (!router) throw new Error("useRouter needs the dashboard shell");
  return router;
}
