import { memo, useMemo, useRef, useState } from "react";
import { ago, bytes, clock, count, moment } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { deviceIcon, Icon, Notice, PageLink, Section, Sign } from "../horizon/ui";
import { filterDevices, sortDevices, type DeviceRow } from "../lib/deviceInventory";
import { useDeviceRows } from "../lib/useDeviceRows";
import { useDevice } from "./DeviceLink";
import ReservationDialog from "./ReservationDialog";
import TablePager, { useTablePage } from "./TablePager";

/** Everything with an address on the network. A tap on a device opens all that can be done to it. */
export default function NetworkDevices() {
  const { config, locked } = useRouter();
  const { rows, inventory, failed, incomplete, measured, observedAt, pausesFailed } = useDeviceRows();
  const open = useDevice();
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("name");
  const [adding, setAdding] = useState(false);
  const filtered = useMemo(() => filterDevices(sortDevices(rows, sort), filter, search), [rows, sort, filter, search]);
  const { visible, pager } = useTablePage(filtered);
  const clear = () => { setSearch(""); setFilter("all"); pager.setPage(0); field.current?.focus(); };
  const narrowed = Boolean(search) || filter !== "all", accounting = config.accounting?.enabled === true, status = inventory?.lease_status;

  return <Section id="network-devices" title="Devices" headingRef={heading}
    action={<button type="button" className="button primary" disabled={locked} onClick={event => { event.currentTarget.focus(); setAdding(true); }}><Icon name="plus" />Reserve an address</button>}>
    <div className="hz-toolbar">
      <label className="hz-search"><Icon name="search" /><input ref={field} type="search" aria-label="Search devices" placeholder="Name, IP or MAC" value={search} onChange={event => { setSearch(event.target.value); pager.setPage(0); }} />
        {search && <button type="button" aria-label="Clear search" onClick={() => { setSearch(""); pager.setPage(0); field.current?.focus(); }}><Icon name="close" /></button>}</label>
      <select aria-label="Filter devices" value={filter} onChange={event => { setFilter(event.target.value); pager.setPage(0); }}>
        <option value="all">All devices</option>
        <option value="recent" disabled={!measured || !Number.isFinite(observedAt)}>Active now</option>
        <option value="leased">With a lease now</option>
        <option value="reserved">Reserved</option>
        <option value="paused">Internet paused</option>
        <option value="new" disabled={!measured}>New this month</option>
        <option value="history" disabled={!measured}>History only</option>
        <option value="conflict">Address conflicts</option>
      </select>
      <select aria-label="Sort devices" value={sort} onChange={event => { setSort(event.target.value); pager.setPage(0); }}>
        <option value="name">Sort by name</option>
        <option value="ip">Sort by address</option>
        <option value="seen" disabled={!measured}>Sort by last traffic</option>
        <option value="traffic" disabled={!measured}>Sort by traffic</option>
      </select>
      <span role="status">{narrowed ? <>{filtered.length} of {count(rows.length, "device")} <button type="button" className="hz-link" onClick={clear}>Clear filters</button></> : count(rows.length, "device")}</span>
    </div>
    {failed ? <Notice tone="warning">The device list could not be read. What you see may be out of date.</Notice> : incomplete && inventory && <Notice tone="warning">The list of leases is unavailable or incomplete, so some devices may be missing.</Notice>}
    {accounting && inventory && !measured && !failed && <Notice tone="warning">Traffic per device is unavailable right now.</Notice>}
    {measured && inventory?.activity.truncated && <Notice>Traffic is shown for the {inventory.activity.devices.length} most recently active devices. Others may be missing.</Notice>}
    {pausesFailed && <Notice>The state of paused devices could not be read.</Notice>}

    {!inventory && !failed ? <p className="hz-empty" role="status">Loading the devices.</p> : filtered.length === 0 ? <p className="hz-empty">{narrowed ? "No device matches." : "No leases, reservations or recent traffic."}</p>
      : <div className="hz-table is-open"><table aria-label="Devices">
        <thead><tr><th>Device</th><th>Address</th><th>Lease</th>{measured && <><th>This month</th><th>Last traffic</th></>}<th><span className="sr-only">Open</span></th></tr></thead>
        <tbody>{visible.map(row => <Device key={row.ip} row={row} observedAt={observedAt} incomplete={incomplete} measured={measured} open={open} />)}</tbody>
      </table></div>}
    <TablePager label="Device pages" pager={pager} heading={heading} />
    <p className="hz-hint">{status?.collected_at ? `Read at ${clock(Date.parse(status.collected_at))}. ` : ""}A lease does not prove that a device is on.{!accounting && <> For traffic and last activity, turn on counting under <PageLink to="traffic">Traffic</PageLink>.</>}</p>
    {adding && <ReservationDialog leases={inventory?.leases ?? []} onClose={() => setAdding(false)} />}
  </Section>;
}

// Typing in the search field often leaves most of the visible rows unchanged.
const Device = memo(function Device({ row, observedAt, incomplete, measured, open }: { row: DeviceRow; observedAt: number; incomplete: boolean; measured: boolean; open: (address: string) => void }) {
  const { pause, lease, reservation } = row;
  return <tr>
    <td><div className="hz-who"><Sign icon={deviceIcon(row.name)} tone={pause || row.conflict ? "warning" : row.recent ? "good" : "neutral"} /><div>
      <button type="button" className="hz-row-open" onClick={event => { event.currentTarget.focus({ preventScroll: true }); open(row.ip); }}>{row.name}</button>
      <small>{row.conflict ? `Address conflict with ${lease?.mac}` : pause ? `Internet paused${pause.until_unix ? ` until ${clock(pause.until_unix * 1000)}` : ""}` : [row.recent && "Active", reservation && "Reserved", row.isNew && "New this month", !lease && !reservation && row.lastSeen && "History"].filter(Boolean).join(", ")}</small></div></div></td>
    <td data-label="Address"><code>{row.ip}</code><small className="is-mono is-detail">{row.mac || "MAC not seen"}</small></td>
    <td data-label="Lease" className="is-detail"><span>{lease ? lease.expires_at ? `Until ${moment(lease.expires_at * 1000)}` : "Without an end" : incomplete ? "Unknown" : "None now"}</span></td>
    {measured && <><td data-label="This month" className="is-detail"><span>{row.bytes === undefined ? "None" : bytes(row.bytes)}</span></td>
      <td data-label="Last traffic"><span title={row.lastSeen ? new Date(row.lastSeen * 1000).toLocaleString() : undefined}>{row.lastSeen ? ago(row.lastSeen, observedAt) : "Not seen"}</span></td></>}
    <td className="hz-row-go"><Icon name="arrow" /></td>
  </tr>;
});
