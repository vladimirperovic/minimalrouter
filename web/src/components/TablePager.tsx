import { useState, type RefObject } from "react";

export function useTablePage<T>(rows: T[], pageSize = 25) {
  const [page, setPage] = useState(0);
  const pages = Math.ceil(rows.length / pageSize);
  const current = Math.min(page, Math.max(0, pages - 1));
  // Never jump back to an obsolete page if polling later grows the list.
  if (page !== current) setPage(current);
  const start = current * pageSize;
  const visible = rows.slice(start, start + pageSize);
  const pager = { current, pages, setPage, start, end: start + visible.length, total: rows.length };
  return { visible, pager };
}

export type Pager = { current: number; pages: number; setPage: (page: number) => void; start: number; end: number; total: number };
type Props = { label: string; heading: RefObject<HTMLElement | null>; pager: Pager };

export default function TablePager({ label, heading, pager }: Props) {
  const { current, pages, setPage, start, end, total } = pager;
  if (pages <= 1) return null;

  function goTo(index: number) {
    setPage(index);
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }

  return <nav className="hz-pager" aria-label={label}>
    <span role="status">{start + 1} to {end} of {total}</span>
    <div>
      <button type="button" className="button secondary small" disabled={!current} onClick={() => goTo(current - 1)}>Previous</button>
      <select aria-label="Go to page" value={current} onChange={e => goTo(Number(e.target.value))}>
        {Array.from({ length: pages }, (_, i) => <option key={i} value={i}>{i + 1} / {pages}</option>)}
      </select>
      <button type="button" className="button secondary small" disabled={current + 1 >= pages} onClick={() => goTo(current + 1)}>Next</button>
    </div>
  </nav>;
}
