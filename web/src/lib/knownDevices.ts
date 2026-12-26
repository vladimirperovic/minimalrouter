import type { RouterConfig } from "../api-types";
import type { Lease } from "./network";

/** Addresses on the local network that have a name. A reservation decides over what the device calls itself. */
export function knownDevices(config: RouterConfig, leases: Lease[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const lease of leases) if (lease.hostname) names.set(lease.ip_address, lease.hostname);
  for (const lease of config.dhcp.static_leases ?? []) if (lease.hostname) names.set(lease.ip_address, lease.hostname);
  return names;
}
