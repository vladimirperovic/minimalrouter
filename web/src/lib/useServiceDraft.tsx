import { useState, type FormEvent } from "react";
import { trackFormEdits } from "./unsavedChanges";

export type ServiceSubmit = (event: FormEvent<HTMLFormElement>) => Promise<boolean>;

// Keep the saved defaults that the user started editing. Typed credentials
// stay in the form controls and never become part of this snapshot.
export function useServiceDraft<T>(current: T) {
  const [base, setBase] = useState<T | null>(null);
  const value = base ?? current;
  const key = JSON.stringify(value);
  const conflict = base !== null && key !== JSON.stringify(current);
  const reset = () => setBase(null);
  const markEdited = () => setBase(value);

  function onChange(event: FormEvent<HTMLFormElement>) {
    trackFormEdits(event);
    if (event.currentTarget.dataset.unsaved === "true") markEdited();
    else reset();
  }

  function submit(save: ServiceSubmit) {
    return async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!conflict && await save(event)) reset();
    };
  }

  const notice = conflict && (
    <div className="net-notice is-warning" role="alert">
      These settings changed in another session. Your draft is kept.
      <button type="button" className="button secondary small" onClick={reset}>Load current settings</button>
    </div>
  );
  return { key, value, conflict, notice, reset, markEdited, onChange, submit };
}
