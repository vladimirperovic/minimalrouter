import { useMemo, useRef, useState } from "react";
import { ago, count } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { deviceIcon, Icon, Notice, PageLink, Section, Sign, type Span } from "../horizon/ui";
import { filterDevices, sortDevices } from "../lib/deviceInventory";
import { devicesChanged, useDeviceRows } from "../lib/useDeviceRows";
import DeviceLink from "./DeviceLink";
import TablePager, { useTablePage } from "./TablePager";

/** Devices that moved traffic in the last ten minutes. */
export default function DeviceLeasesTable({ span }: { span?: Span }) {
  const { config } = useRouter();
  const { rows, inventory, failed, measured, observedAt, pausesFailed } = useDeviceRows();
  const heading = useRef<HTMLHeadingElement>(null);
  const active = useMemo(() => sortDevices(rows.filter(row => row.recent), "seen"), [rows]);
  const [search, setSearch] = useState("");
  const { visible, pager } = useTablePage(filterDevices(active, "all", search));
  const noResults = search.trim() && measured && active.length > 0;
  return <Section icon="devices" id="overview-devices" title={measured && active.length > 0 ? count(active.length, "active device") : "Active devices"} headingRef={heading} span={span}
    action={<PageLink to="network" place="network-devices">All devices</PageLink>}>
    {pausesFailed && <Notice tone="warning" action={<button type="button" className="button secondary small" onClick={devicesChanged}>Retry</button>}>Internet pause state unavailable</Notice>}
    {(active.length > 0 || search) && <label className="hz-search"><Icon name="search" /><input type="search" aria-label="Search active devices" placeholder="Name, IP or MAC" value={search} onChange={event => { setSearch(event.target.value); pager.setPage(0); }} />
      {search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")}><Icon name="close" /></button>}</label>}
    {visible.length > 0 ? <ul className="hz-rows is-tight">{visible.map(row => <li key={row.ip}><div className="hz-who"><Sign icon={deviceIcon(row.name)} tone={row.pause || row.conflict ? "warning" : "good"} />
      <div><DeviceLink address={row.ip}>{row.name}</DeviceLink><small>{row.conflict ? "Address conflict" : row.pause ? "Internet paused" : row.ip}{row.isNew && ", new this month"}</small></div></div>
      <span className="hz-aside" title={row.lastSeen ? new Date(row.lastSeen * 1000).toLocaleString() : undefined}>{row.lastSeen ? ago(row.lastSeen, observedAt) : ""}</span></li>)}</ul>
      : <p className="hz-empty" role="status">{!inventory && !failed ? "Loading." : config.accounting?.enabled !== true ? <>Turn on counting under <PageLink to="traffic">Traffic</PageLink> to see who is active.</> : !measured ? "The activity of devices could not be read." : noResults ? "No devices match your search." : "No device moved traffic in the last ten minutes."}</p>}
    <TablePager label="Active device pages" pager={pager} heading={heading} />
  </Section>;
}
