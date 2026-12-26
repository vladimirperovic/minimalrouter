import { useId, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { confirmDiscard } from "../lib/unsavedChanges";
import { useModalFocus } from "../lib/useModalFocus";
import { Icon, type IconName } from "./icons";
import { Sign, type Tone } from "./ui";

/** A window over the page for one task. Edits are never dropped without a question. */
export function Dialog({ icon, tone, title, lead, wide, className = "", busy, closeLabel = "Close", onClose, children }: {
  icon?: IconName; tone?: Tone; title: ReactNode; lead?: ReactNode; wide?: boolean; className?: string; closeLabel?: string;
  /** Something is running that must not be left half done. */
  busy?: boolean;
  onClose: () => void; children: ReactNode;
}) {
  const heading = useId();
  const dialog = useModalFocus(true, () => void close());
  async function close() {
    if (busy) return;
    if (dialog.current?.querySelector('[data-unsaved="true"]') && !await confirmDiscard("Closing this window will discard your edits.")) return;
    onClose();
  }
  return createPortal(<div className="hz-veil" onMouseDown={event => { if (event.target === event.currentTarget) void close(); }}>
    <div ref={dialog} tabIndex={-1} className={["hz-dialog", wide && "is-wide", className].filter(Boolean).join(" ")} role="dialog" aria-modal="true" aria-labelledby={heading}>
      <header>{icon && <Sign icon={icon} tone={tone} />}<div><h2 id={heading}>{title}</h2>{lead && <div className="hz-dialog-lead">{lead}</div>}</div>
        <button type="button" className="hz-round" aria-label={closeLabel} disabled={busy} onClick={() => void close()}><Icon name="close" /></button></header>
      {children}
    </div>
  </div>, document.body);
}
