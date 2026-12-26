import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Logo } from "./Logo";
import { pages, placeOf, places, type PlaceID, type SectionID } from "./places";
import { Icon } from "./ui";

type Navigation = { active: SectionID; go: (id: SectionID) => void; badges: Partial<Record<SectionID, number>> };

const plain = (event: MouseEvent) => !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
const waiting = (badges: Navigation["badges"], ids: SectionID[]) => ids.reduce((sum, id) => sum + (badges[id] ?? 0), 0);

function Badge({ count }: { count: number }) {
  return count > 0 ? <b className="hz-badge" aria-label={`${count} new alerts`}>{count > 99 ? "99+" : count}</b> : null;
}

/** The six places. Hovering or focusing one shows its pages; a tap goes straight to the first. */
function Places({ active, go, badges }: Navigation) {
  const [open, setOpen] = useState<PlaceID | null>(null);
  const bar = useRef<HTMLElement>(null);
  const timer = useRef(0);
  const here = placeOf(active).id;
  useEffect(() => () => window.clearTimeout(timer.current), []);

  function show(id: PlaceID | null, delay = 0) {
    window.clearTimeout(timer.current);
    // A short wait lets the pointer cross a gap or pass over the bar without flicker.
    if (delay) timer.current = window.setTimeout(() => setOpen(id), delay);
    else setOpen(id);
  }
  function visit(event: MouseEvent<HTMLAnchorElement>, id: SectionID) {
    if (!plain(event)) return;
    event.preventDefault();
    show(null);
    go(id);
  }

  return <nav className="hz-places" ref={bar} aria-label="Router sections" onPointerLeave={() => show(null, 160)}
    onBlur={event => { if (!bar.current?.contains(event.relatedTarget)) show(null); }}
    onKeyDown={event => {
      if (event.key !== "Escape" || !open) return;
      event.preventDefault();
      bar.current?.querySelector<HTMLElement>(`[data-place="${open}"]`)?.focus();
      show(null);
    }}>
    {places.map(({ id, label, pages: list }) => <div className="hz-place" key={id}
      onPointerEnter={event => { if (event.pointerType === "mouse") show(id, open ? 0 : 70); }}>
      <a href={`#${list[0][0]}`} data-place={id} aria-current={here === id ? "page" : undefined}
        aria-expanded={list.length > 1 ? open === id : undefined}
        onFocus={event => { if (event.currentTarget.matches(":focus-visible")) show(id); }}
        onClick={event => visit(event, list[0][0])}>{label}<Badge count={here === id ? 0 : waiting(badges, list.map(([page]) => page))} /></a>
      {list.length > 1 && open === id && <div className="hz-panel hz-pages">
        {list.map(([page, name, note]) => <a key={page} href={`#${page}`} aria-current={active === page ? "page" : undefined} onClick={event => visit(event, page)}>
          <strong>{name}<Badge count={badges[page] ?? 0} /></strong><small>{note}</small></a>)}
      </div>}
    </div>)}
  </nav>;
}

/** The same six places at the bottom of a phone, within reach of a thumb. */
export function TabBar({ active, go, badges }: Navigation) {
  const here = placeOf(active).id;
  return <nav className="hz-tabs" aria-label="Router places">{places.map(({ id, label, pages: list }) =>
    <a key={id} href={`#${list[0][0]}`} aria-current={here === id ? "page" : undefined} onClick={event => {
      if (!plain(event)) return;
      event.preventDefault();
      go(list[0][0]);
    }}><Icon name={id} /><span>{label}</span>{waiting(badges, list.map(([page]) => page)) > 0 && <i aria-hidden="true" />}</a>)}</nav>;
}

/** Transparent over the sky, frosted once the page scrolls under it. The lamp of the sign is the state of the line, `null` while it is unknown. */
export function TopBar({ children, online, ...navigation }: Navigation & { online: boolean | null; children: ReactNode }) {
  const sentinel = useRef<HTMLDivElement>(null);
  const [afloat, setAfloat] = useState(false);
  useEffect(() => {
    if (!sentinel.current) return;
    const observer = new IntersectionObserver(([entry]) => setAfloat(!entry.isIntersecting));
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, []);
  return <>
    <div className="hz-sentinel" ref={sentinel} aria-hidden="true" />
    <header className={`hz-bar ${afloat ? "is-afloat" : ""}`}>
      <a className={`hz-brand ${online === null ? "" : online ? "is-online" : "is-offline"}`} href="#overview" aria-label="Minimal Router, Overview" onClick={event => {
        if (!plain(event)) return;
        event.preventDefault();
        navigation.go("overview");
      }}><Logo /></a>
      <Places {...navigation} />
      <div className="hz-tools">{children}</div>
    </header>
  </>;
}

export const sections = pages.map(([id, label]) => [id, label] as [SectionID, string]);
