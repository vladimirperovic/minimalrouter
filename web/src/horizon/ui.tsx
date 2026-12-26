import { cloneElement, isValidElement, useEffect, useId, useRef, useState, type AnchorHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { count } from "./format";
import { Icon, type IconName } from "./icons";
import type { SectionID } from "./places";
import { useRouter } from "./router";

export type Tone = "good" | "warning" | "bad" | "neutral" | "off";

/** A small disc and a word. The disc is the same sign as the one in the sky; the word carries the meaning. */
export function State({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`hz-state is-${tone}`}><i aria-hidden="true" />{children}</span>;
}

/** The sign of a function in a round field. It is lit while the function works. */
export function Sign({ icon, tone = "neutral" }: { icon: IconName; tone?: Tone }) {
  return <span className={`hz-sign is-${tone}`} aria-hidden="true"><Icon name={icon} /></span>;
}

export type Span = 3 | 4 | 5 | 6 | 7 | 8 | 9 | 12;

/** One part of a page: a card with its title. `bare` is a title over cards that stand on their own. */
export function Section({ title, lead, icon, tone, action, span = 12, bare, busy, id, className = "", headingRef, children }: {
  title: ReactNode; lead?: ReactNode; action?: ReactNode; id?: string; className?: string;
  icon?: IconName; tone?: Tone;
  /** Columns of twelve on a wide screen. */
  span?: Span; bare?: boolean;
  /** Newer content is on its way; what is shown stays readable until then. */
  busy?: boolean;
  headingRef?: Ref<HTMLHeadingElement>; children?: ReactNode;
}) {
  const heading = useId();
  return <section className={["hz-section", `is-${span}`, bare ? "is-bare" : "hz-card", className].filter(Boolean).join(" ")} id={id} aria-labelledby={heading}>
    <header>{icon && <Sign icon={icon} tone={tone} />}<div className="hz-section-title"><h2 id={heading} ref={headingRef} tabIndex={headingRef || id ? -1 : undefined}>{title}</h2>{lead && <div className="hz-section-lead">{lead}</div>}</div>{action && <div className="hz-section-action">{action}</div>}</header>
    {children && <div className="hz-section-body" aria-busy={busy || undefined}>{children}</div>}
  </section>;
}

export type Power = { label: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void };

/** One setting to read: its value in large type. Its form opens on a tap, so nobody has to look past fields that are fine. */
export function Setting({ icon, tone = "neutral", title, value, power, action = "Change", disabled, span = 4, id, onOpen, children }: {
  icon: IconName; tone?: Tone; title: string; value: ReactNode; power?: Power;
  /** The word on the button. */
  action?: string; disabled?: boolean; span?: Span; id?: string; onOpen?: () => void;
  /** What the value means, or what depends on it. */
  children?: ReactNode;
}) {
  const heading = useId();
  return <section className={`hz-card hz-setting is-${span} ${tone === "good" ? "is-on" : ""}`} id={id} aria-labelledby={heading}>
    <Sign icon={icon} tone={tone} />
    <h2 id={heading} tabIndex={id ? -1 : undefined}>{title}</h2>
    <p className="hz-setting-value">{value}</p>
    {power && <PowerSwitch {...power} />}
    {children && <div className="hz-setting-note">{children}</div>}
    {onOpen && <button type="button" className="hz-setting-open" id={`${heading}b`} aria-labelledby={`${heading}b ${heading}`} disabled={disabled} onClick={event => { event.currentTarget.focus({ preventScroll: true }); onOpen(); }}>{action}<Icon name="arrow" /></button>}
  </section>;
}

/** The switch alone, where its name already stands beside it. */
export function PowerSwitch({ label, checked, disabled, onChange, describedBy }: Power & { describedBy?: string }) {
  return <input type="checkbox" role="switch" aria-label={label} aria-describedby={describedBy} checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />;
}

/** One thing in a list: its sign, its name, a line about it and what can be done with it. With `onOpen` a tap on the row opens its window. */
export function Row({ icon, tone, title, note, power, openLabel, disabled, onOpen, children, className }: {
  icon?: IconName; tone?: Tone; title: ReactNode; note?: ReactNode; power?: Power;
  openLabel?: string; disabled?: boolean; onOpen?: () => void; className?: string; children?: ReactNode;
}) {
  return <li className={[onOpen && "is-open", className].filter(Boolean).join(" ") || undefined}>
    {icon && <Sign icon={icon} tone={tone} />}
    <div className="hz-deed-text">{onOpen ? <button type="button" className="hz-row-open" aria-label={openLabel} disabled={disabled} onClick={event => { event.currentTarget.focus({ preventScroll: true }); onOpen(); }}>{title}</button> : <strong>{title}</strong>}
      {note && <small>{note}</small>}</div>
    {(children || power) && <div className="hz-row-actions">{children}{power && <PowerSwitch {...power} />}</div>}
    {onOpen && <Icon name="arrow" />}
  </li>;
}

/** One thing that is on or off. The whole tile is the switch. */
export function Tile({ icon, title, note, meta, ...input }: { icon?: IconName; title: ReactNode; note?: ReactNode; meta?: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, "title">) {
  return <label className={`hz-card hz-tile ${input.checked ? "is-on" : ""}`}>
    <span className="hz-tile-head">{icon && <Sign icon={icon} tone={input.checked ? "good" : "neutral"} />}<input type="checkbox" role="switch" {...input} /></span>
    <b>{title}</b>{note && <small>{note}</small>}{meta && <small className="hz-tile-meta">{meta}</small>}
  </label>;
}

/** Goes to a section of the page and leaves the reader at its title. */
export function reveal(id: string, behavior: ScrollBehavior = "smooth"): boolean {
  const target = document.getElementById(id);
  target?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : behavior, block: "start" });
  target?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
  return target !== null;
}

/** Jumps on a long page. Plain buttons: the address bar belongs to the pages themselves. */
export function PageIndex({ items }: { items: Array<[id: string, label: string]> }) {
  return <nav className="hz-index" aria-label="On this page">{items.map(([id, label]) => <button key={id} type="button" onClick={() => reveal(id)}>{label}</button>)}</nav>;
}

/** A group of facts. Each is a label, a value and, where it helps, one line of context. */
export function Readings({ label, compact, children }: { label?: string; compact?: boolean; children: ReactNode }) {
  return <dl className={`hz-readings ${compact ? "is-compact" : ""}`} aria-label={label}>{children}</dl>;
}

export function Reading({ label, note, tone, mono, className, children }: { label: ReactNode; note?: ReactNode; tone?: Tone; mono?: boolean; className?: string; children: ReactNode }) {
  return <div className={className}><dt>{label}</dt><dd className={[tone && `is-${tone}`, mono && "is-mono"].filter(Boolean).join(" ") || undefined}>{children}</dd>{note && <dd className="hz-reading-note">{note}</dd>}</div>;
}

export function Meter({ label, percent, value, note }: { label: string; percent: number | undefined; value: string; note?: ReactNode }) {
  const tone = percent === undefined ? "neutral" : percent >= 90 ? "bad" : percent >= 80 ? "warning" : "good";
  return <div className={`hz-meter is-${tone}`}>
    <p><span>{label}</span><strong>{value}</strong></p>
    {percent !== undefined && <progress aria-label={`${label} usage`} max="100" value={Math.min(100, Math.max(0, percent))} />}
    {note && <small>{note}</small>}
  </div>;
}

/** Something the reader should know now. Errors are announced at once, everything else politely. */
export function Notice({ tone = "neutral", title, action, dismiss, onDismiss, role, className = "", children }: {
  tone?: Tone; title?: ReactNode; action?: ReactNode; dismiss?: string; onDismiss?: () => void; role?: string; className?: string; children?: ReactNode;
}) {
  return <div className={`hz-notice is-${tone} ${className}`} role={role ?? (tone === "bad" ? "alert" : "status")}>
    <i aria-hidden="true" /><div className="hz-notice-text">{title && <strong>{title}</strong>}{children}</div>
    {action && <div className="hz-notice-action">{action}</div>}
    {onDismiss && <button type="button" className="hz-round" aria-label={dismiss ?? "Dismiss"} onClick={onDismiss}><Icon name="close" /></button>}
  </div>;
}

/** Stays in view while something is edited, until it is applied or undone. Belongs inside the form it submits. */
export function Changes({ amount, text, label = "Review and apply", busy, onUndo }: { amount: number; text?: string; label?: string; busy: boolean; onUndo: () => void }) {
  if (amount === 0) return null;
  return <div className="hz-changes"><span role="status">{text ?? `${count(amount, "change")} not applied yet`}</span>
    <button type="button" className="button quiet small" disabled={busy} onClick={onUndo}>Undo</button>
    <button type="submit" className="button primary small" disabled={busy}>{label}</button></div>;
}

export function Switch({ label, note, ...input }: { label: ReactNode; note?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return <label className="hz-switch"><span><b>{label}</b>{note && <small>{note}</small>}</span><input type="checkbox" role="switch" {...input} /></label>;
}

/** One of a few, all of them in view. */
export function Choice<T extends string>({ label, items, value, onChange }: { label: string; items: ReadonlyArray<readonly [value: T, text: string]>; value: T; onChange: (value: T) => void }) {
  return <div className="hz-choice" role="group" aria-label={label}>{items.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{text}</button>)}</div>;
}

/** The hint describes the control and is not part of its name, so a screen reader hears "Protocol" and then the explanation. */
export function Field({ label, hint, wide, children }: { label: ReactNode; hint?: ReactNode; wide?: boolean; children: ReactNode }) {
  const id = useId();
  const control = hint && isValidElement<{ "aria-describedby"?: string }>(children) && typeof children.type === "string"
    ? cloneElement(children, { "aria-describedby": children.props["aria-describedby"] ?? id }) : children;
  return <div className={`field ${wide ? "is-wide" : ""}`}><label><span>{label}</span>{control}</label>{hint && <small id={id}>{hint}</small>}</div>;
}

/** Copies a value. Where the browser refuses, the value is selected for a manual copy. */
export function CopyButton({ value, label, target }: { value: string; label: string; target: { current: HTMLElement | null } }) {
  const [answer, setAnswer] = useState("");
  useEffect(() => {
    if (!answer) return;
    const timer = window.setTimeout(() => setAnswer(""), 3000);
    return () => window.clearTimeout(timer);
  }, [answer]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setAnswer("Copied"); }
    catch {
      if (target.current) window.getSelection()?.selectAllChildren(target.current);
      setAnswer("Selected, copy it by hand");
    }
  };
  return <><button type="button" className="hz-copy" aria-label={label} title={label} onClick={() => void copy()}><Icon name={answer === "Copied" ? "check" : "copy"} /></button>
    {answer && <small className="hz-copied" role="status">{answer}</small>}</>;
}

export function CopyText({ label, value }: { label: string; value: string }) {
  const code = useRef<HTMLElement>(null);
  return <div className="hz-copy-text"><span>{label}</span><div><code ref={code}>{value}</code><CopyButton value={value} label={`Copy: ${label}`} target={code} /></div></div>;
}

/** Detail that most visits do not need, one tap away. */
export function Fold({ summary, note, open, className = "", onToggle, children }: {
  summary: ReactNode; note?: ReactNode; open?: boolean; className?: string; onToggle?: (open: boolean) => void; children: ReactNode;
}) {
  return <details className={`hz-fold ${className}`} open={open} onToggle={onToggle && (event => { if (event.target === event.currentTarget) onToggle(event.currentTarget.open); })}>
    <summary><span>{summary}</span>{note && <small>{note}</small>}<Icon name="chevron" /></summary>
    <div className="hz-fold-body">{children}</div>
  </details>;
}

/** An in-app link that asks before it drops unsaved edits. `place` is the section of the page to open. */
export function PageLink({ to, place, children, onClick, ...anchor }: { to: SectionID; place?: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const { go } = useRouter();
  return <a href={`#${to}`} {...anchor} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(to, place);
  }}>{children}</a>;
}

export { Icon, deviceIcon, type IconName } from "./icons";
