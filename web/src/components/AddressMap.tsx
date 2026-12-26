import { useId, useState, type PointerEvent } from "react";
import { useRouter } from "../horizon/router";
import { count } from "../horizon/format";
import { ipNumber, subnetBounds } from "../lib/network";
import { usePlotWidth } from "../lib/usePlotWidth";

type Pin = { ip: string; name: string; kind: "router" | "reserved" | "lease"; x: number };

const HEIGHT = 178, BASE = 142, SHELF = 40, EDGE = 10, TIP = 226;
const tall = { router: 104, reserved: 80, lease: 62 };
const words = { router: "This router", reserved: "Reserved", lease: "In use now" };

/** Every address of the network on one line. The automatic pool is the plateau, devices stand on it. */
export default function AddressMap() {
  const { config, leases } = useRouter();
  const id = useId();
  const [box, width] = usePlotWidth<HTMLDivElement>(1200);
  const [active, setActive] = useState<Pin | null>(null);
  const bounds = subnetBounds(config.lan.cidr);
  if (!bounds) return null;

  const x = (address: string) => EDGE + (Math.min(bounds.last, Math.max(bounds.first, ipNumber(address))) - bounds.first) / (bounds.last - bounds.first) * (width - 2 * EDGE);
  const { range_start: from, range_end: to, static_leases: reservations = [] } = config.dhcp;
  const reserved = new Set(reservations.map(item => item.ip_address));
  const pins: Pin[] = [
    ...leases.filter(item => !reserved.has(item.ip_address)).map(item => ({ ip: item.ip_address, name: item.hostname || item.mac, kind: "lease" as const, x: x(item.ip_address) })),
    ...reservations.map(item => ({ ip: item.ip_address, name: item.hostname || item.mac, kind: "reserved" as const, x: x(item.ip_address) })),
    { ip: config.lan.ip_address, name: words.router, kind: "router" as const, x: x(config.lan.ip_address) },
  ];
  // Neighbours whose heads would cover each other stand at different heights.
  const raised = new Map<Pin, number>();
  [...pins].sort((a, b) => a.x - b.x).forEach((pin, i, all) => { const beside = all[i - 1]; raised.set(pin, beside?.kind === pin.kind && pin.x - beside.x < 13 ? (raised.get(beside)! + 1) % 3 : 0); });
  const head = (pin: Pin) => BASE - tall[pin.kind] - raised.get(pin)! * 14;
  const left = x(from), right = Math.max(left + 2, x(to)), slope = 16;
  const shelf = (height: number) => `M${left - slope},${BASE} C${left - slope * .4},${BASE} ${left - slope * .6},${BASE - height} ${left},${BASE - height} L${right},${BASE - height} C${right + slope * .6},${BASE - height} ${right + slope * .4},${BASE} ${right + slope},${BASE}`;
  const flip = active !== null && active.x + 14 + TIP > width;

  function follow(event: PointerEvent<HTMLDivElement>) {
    const at = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const near = pins.reduce((best, pin) => Math.abs(pin.x - at) <= Math.abs(best.x - at) ? pin : best);
    setActive(Math.abs(near.x - at) < 26 ? near : null);
  }

  return <div className="hz-map">
    <p className="hz-legend"><span><i className="is-router" />This router</span><span><i className="is-reserved" />Reserved</span><span><i className="is-lease" />In use now</span><span><i />Given out automatically</span></p>
    <div ref={box} onPointerMove={follow} onPointerDown={follow} onPointerLeave={() => setActive(null)}>
      <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img"
        aria-label={`Address space ${config.lan.cidr}. Automatic pool ${from} to ${to}, router ${config.lan.ip_address}, ${count(reservations.length, "reservation")}, ${count(leases.length, "address", "addresses")} in use.`}>
        <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={BASE - SHELF} y2={BASE}><stop offset="0" className="hz-c-near-1" /><stop offset="1" className="hz-c-near-2" /></linearGradient></defs>
        {config.dhcp.enabled && <><path className="hz-profile-area" fill={`url(#${id})`} d={`${shelf(SHELF)} Z`} /><path className="hz-profile-line" d={shelf(SHELF)} />
          {[.72, .46, .22].map(share => <path key={share} className="hz-map-contour" d={shelf(SHELF * share)} />)}</>}
        <line className="hz-waterline" x2={width} y1={BASE} y2={BASE} />
        {pins.map(pin => <g key={`${pin.kind}-${pin.ip}`} className={`hz-pin is-${pin.kind} ${active?.ip === pin.ip ? "is-active" : ""}`}>
          <line x1={pin.x} x2={pin.x} y1={BASE} y2={head(pin)} /><circle cx={pin.x} cy={head(pin)} r={pin.kind === "router" ? 8 : 5} /></g>)}
        <text x={left} y={HEIGHT - 12} textAnchor={left < 60 ? "start" : "middle"}>{from}</text>
        {right - left > 130 && <text x={Math.min(width, right)} y={HEIGHT - 12} textAnchor={right > width - 60 ? "end" : "middle"}>{to}</text>}
        {active && <g className="hz-reading" transform={`translate(${Math.max(0, flip ? active.x - 14 - TIP : active.x + 14)},6)`}>
          <rect width={TIP} height="62" rx="16" /><text className="hz-reading-title" x="16" y="26">{active.name.length > 26 ? `${active.name.slice(0, 25)}…` : active.name}</text>
          <text x="16" y="48">{active.ip}</text><text className="hz-reading-value" x={TIP - 16} y="48" textAnchor="end">{active.kind === "router" ? "" : words[active.kind]}</text></g>}
      </svg>
    </div>
  </div>;
}
