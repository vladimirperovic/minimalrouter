import { useState, type FormEvent, type ReactNode } from "react";
import type { RouterConfig } from "../api-types";
import { confirmDiscard } from "../lib/unsavedChanges";
import { Dialog } from "../horizon/Dialog";
import { useRouter } from "../horizon/router";
import { Notice, Setting, type IconName, type Power, type Span, type Tone } from "../horizon/ui";
import { assertUnchanged, sameValue } from "../lib/network";

type Fields<T> = (draft: T, change: (draft: T) => void, disabled: boolean) => ReactNode;
type Draft<T> = {
  icon?: IconName; title: string;
  /** Explains the setting where it is changed. */
  lead?: ReactNode; wide?: boolean;
  read: (config: RouterConfig) => T; write: (next: RouterConfig, draft: T) => void;
  /** What is wrong with the draft, in one sentence, or an empty string. */
  validate?: (draft: T, config: RouterConfig) => string;
  label: string; success: string;
  children: Fields<T>;
};

/** The router sends this instead of a stored secret. Typed in by hand it would keep the old one without a word. */
export const secretProblem = (secret: string) => secret === "[REDACTED]" ? "Enter a new secret, or leave the field empty to keep the saved one." : "";

/** One part of the configuration: a card that says its value, and a window that changes it. */
export default function DraftSetting<T>({ icon, tone, value, note, power, action, span, id, ...draft }: Draft<T> & {
  icon: IconName; tone?: Tone; value: ReactNode; note?: ReactNode; power?: Power; action?: string; span?: Span; id?: string;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <Setting icon={icon} tone={tone} title={draft.title} value={value} power={power} action={action} span={span} id={id} onOpen={() => setOpen(true)}>{note}</Setting>
    {open && <DraftWindow icon={icon} {...draft} onClose={() => setOpen(false)} />}
  </>;
}

/** The window alone, for a setting that is opened from somewhere else. */
export function DraftWindow<T>({ read, write, validate, success, ...window }: Draft<T> & { onClose: () => void }) {
  const { config, changePending, applyConfig } = useRouter();
  return <EditWindow {...window} value={read(config)} validate={draft => validate?.(draft, config) ?? ""}
    blocked={changePending ? "Another change is on trial. Confirm it or let it return first." : undefined}
    save={(draft, base) => applyConfig(next => { assertUnchanged(base, read(next)); write(next, draft); }, success)} />;
}

/** Edits one value and closes when the router has taken it. Fresh readings never throw away an edited draft. */
export function EditWindow<T>({ icon, title, lead, wide, value, blocked, validate, label, save, children, onClose }: {
  icon?: IconName; title: string; lead?: ReactNode; wide?: boolean; value: T;
  /** Why nothing can be saved at the moment. */
  blocked?: string;
  validate?: (draft: T) => string; label: string;
  save: (draft: T, base: T) => Promise<boolean>; children: Fields<T>; onClose: () => void;
}) {
  const { locked, saving } = useRouter();
  const [base, setBase] = useState(value);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState("");
  const dirty = !sameValue(draft, base), elsewhere = dirty && !sameValue(value, base);
  const disabled = locked || Boolean(blocked);

  function load() { setBase(value); setDraft(value); setError(""); }
  // Follow the router while nothing is being edited.
  if (!sameValue(value, base) && (!dirty || sameValue(value, draft))) { setBase(value); setDraft(value); }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || !dirty || elsewhere) return;
    const problem = validate?.(draft) ?? "";
    setError(problem);
    if (!problem && await save(draft, base)) onClose();
  }

  return <Dialog icon={icon} title={title} lead={lead} wide={wide} busy={saving} onClose={onClose}>
    <form data-unsaved={dirty} onSubmit={event => void submit(event)}>
      <div className="hz-dialog-body">
        <fieldset className="hz-group-fields" disabled={disabled}>{children(draft, next => { setDraft(next); setError(""); }, disabled)}</fieldset>
        {elsewhere && <Notice tone="warning" role="alert" action={<button type="button" className="button secondary small" onClick={load}>Load current settings</button>}>
          These settings changed in another session. Your draft is kept.</Notice>}
        {blocked && <Notice tone="warning">{blocked}</Notice>}
        {error && <p className="hz-error" role="alert">{error}</p>}
      </div>
      <footer><span className="hz-spacer" /><button className="button secondary" type="button" disabled={saving} onClick={async () => { if (!dirty || await confirmDiscard("Closing this window will discard your edits.")) onClose(); }}>Cancel</button>
        <button className="button primary" type="submit" disabled={disabled || !dirty || elsewhere}>{saving && dirty ? "Saving" : label}</button></footer>
    </form>
  </Dialog>;
}
