import type { RouterConfig } from "../api-types";
import type { Lease } from "./network";
import { ipNumber } from "./network";
import {
  insidePool,
  liveLeaseConflictMessage,
  reservationConflictMessage,
  suggestReservationAddress,
} from "../components/deviceReservation";

let pauses: Array<{ ip: string; until_unix: number }> = [];

// The inventory, Overview and Traffic report the same synthetic addresses.
export function demoMonthlyDevices(leases: Lease[]) {
  const now = Math.floor(Date.now() / 1000);
  const usage = [
    { address: "192.168.1.20", rx_bytes: 61_420_000_000, tx_bytes: 8_310_000_000, last_seen_epoch: now - 42 },
    { address: "192.168.1.42", rx_bytes: 43_170_000_000, tx_bytes: 1_870_000_000, last_seen_epoch: now - 110 },
    { address: "192.168.1.64", rx_bytes: 24_650_000_000, tx_bytes: 3_120_000_000, last_seen_epoch: now - 360 },
  ];
  return usage.map(device => {
    const lease = leases.find(item => item.ip_address === device.address);
    return { ...device, hostname: lease?.hostname, mac: lease?.mac, total_bytes: device.rx_bytes + device.tx_bytes };
  });
}

export function demoNetworkRequest(
  url: URL,
  init: RequestInit,
  config: RouterConfig,
  leases: Lease[],
  trafficHistoryCleared: boolean,
): Response | null {
  const path = url.pathname,
    method = init.method || "GET";
  const json = (value: unknown) =>
    new Response(JSON.stringify(value), {
      headers: { "Content-Type": "application/json" },
    });
  const now = new Date().toISOString();
  const lease_status = {
    available: true,
    collected_at: now,
    truncated: false,
    rejected_entries: 0,
  };
  if (path === "/api/v1/system/interfaces")
    return json({
      interfaces: [config.wan.interface, config.lan.interface, "eth2", "eth3", "wlan0"].map((name) => ({
        name,
        up: name !== "eth3",
        carrier: name !== "eth3",
        carrier_known: true,
        physical: true,
      })),
    });
  if (path === "/api/v1/network/lan") {
    const capacity =
      ipNumber(config.dhcp.range_end) - ipNumber(config.dhcp.range_start) + 1;
    const observed = leases.filter((lease) =>
      insidePool(
        lease.ip_address,
        config.dhcp.range_start,
        config.dhcp.range_end,
      ),
    ).length;
    return json({
      revision: config.revision,
      generated_at: now,
      lan: config.lan,
      runtime_interface: config.lan.interface,
      dhcp_enabled: config.dhcp.enabled,
      lease_status,
      warnings: [],
      pool: {
        start: config.dhcp.range_start,
        end: config.dhcp.range_end,
        capacity,
        observed_leases: observed,
        free: capacity - observed,
        reservations: config.dhcp.static_leases?.length || 0,
      },
      dns: {
        enabled: true,
        encrypted_upstream_supported: false,
        client_resolver: config.lan.ip_address,
        upstreams: config.dhcp.dns_servers,
        local_records: config.dns?.records?.length || 0,
      },
    });
  }
  if (path === "/api/v1/network/devices")
    return json({
      revision: config.revision,
      updated_at: now,
      lease_status,
      leases,
      reservations: config.dhcp.static_leases,
      activity: {
        available: true,
        enabled: config.accounting?.enabled,
        devices: !config.accounting?.enabled || trafficHistoryCleared ? [] : demoMonthlyDevices(leases).map(item => ({
          address: item.address,
          last_seen_epoch: item.last_seen_epoch,
          month_bytes: item.total_bytes,
          new_this_month: item.address === "192.168.1.64",
        })),
      },
    });
  if (path === "/api/v1/network/address-check") {
    const ip = url.searchParams.get("ip") || "",
      mac = url.searchParams.get("mac") || "",
      exclude = url.searchParams.get("exclude_reservation_id");
    const conflict =
      reservationConflictMessage(
        ip,
        mac,
        (config.dhcp.static_leases || []).filter((item) => item.id !== exclude),
      ) ||
      liveLeaseConflictMessage(ip, mac, leases) ||
      (insidePool(ip, config.dhcp.range_start, config.dhcp.range_end)
        ? "Address is in the DHCP pool"
        : "");
    return json({
      revision: config.revision,
      address: ip,
      state: conflict ? "conflict" : "no_known_conflict",
      conflicts: conflict ? [conflict] : [],
      lease_status,
      suggested_address: suggestReservationAddress(
        config.lan.ip_address,
        config.dhcp.range_start,
        [
          ...leases.map((item) => item.ip_address),
          ...(config.dhcp.static_leases || []).map((item) => item.ip_address),
        ],
        config.lan.cidr,
        config.dhcp.range_end,
      ),
      limitation: "Demonstration only. No real network was checked.",
    });
  }
  pauses = pauses.filter(
    (item) => !item.until_unix || item.until_unix > Date.now() / 1000,
  );
  if (path === "/api/v1/devices/pauses") return json({ pauses });
  if (
    (path === "/api/v1/devices/pause" || path === "/api/v1/devices/resume") &&
    method === "POST"
  ) {
    const { ip, seconds } = JSON.parse(String(init.body));
    pauses = pauses.filter((item) => item.ip !== ip);
    if (path.endsWith("/pause"))
      pauses.push({
        ip,
        until_unix: seconds ? Math.floor(Date.now() / 1000) + seconds : 0,
      });
    return json({ pauses });
  }
  if (path === "/api/v1/network/wol")
    return json({ success: true, demo: true });
  return null;
}
