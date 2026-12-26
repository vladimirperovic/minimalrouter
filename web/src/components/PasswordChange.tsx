import { useState, type FormEvent } from "react";
import { useRouter } from "../horizon/router";
import { Field, Section } from "../horizon/ui";
import { apiFetch, responseError } from "../lib/api";
import { trackFormEdits } from "../lib/unsavedChanges";
import { endSession } from "./TwoFactor";

export default function PasswordChange() {
  const { readOnly } = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget, form = new FormData(element), read = (name: string) => String(form.get(name) ?? "");
    if (read("new_password") !== read("confirm_password")) return setError("The two new passwords are not the same.");
    if (read("new_password") === read("old_password")) return setError("The new password is the same as the current one.");
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch("/api/v1/auth/change-password", { method: "POST", body: JSON.stringify({ old_password: read("old_password"), new_password: read("new_password") }) });
      if (!response.ok) throw new Error(await responseError(response, "The password was not changed."));
      element.reset();
      delete element.dataset.unsaved;
      endSession("The password was changed and every session was signed out. Sign in with the new one.");
    } catch (e) { setError(e instanceof Error ? e.message : "The password was not changed."); }
    finally { setBusy(false); }
  }

  return <Section icon="key" span={6} id="sec-password" title="Password" lead="One password for the whole router. It also encrypts your backups, so keep the old one for backups made before the change.">
    {readOnly ? <p className="hz-empty">Sign in with write access to change the password.</p> : <form className="hz-form" onChange={trackFormEdits} onSubmit={event => void submit(event)}>
      <div className="hz-fields">
        <Field label="Current password" wide><input type="password" name="old_password" autoComplete="current-password" required disabled={busy} /></Field>
        <Field label="New password" hint="At least 12 characters. A few unrelated words are easy to remember."><input type="password" name="new_password" autoComplete="new-password" minLength={12} required disabled={busy} /></Field>
        <Field label="New password again"><input type="password" name="confirm_password" autoComplete="new-password" minLength={12} required disabled={busy} /></Field>
      </div>
      {error && <p className="hz-error" role="alert">{error}</p>}
      <div className="hz-actions"><button type="submit" className="button primary" disabled={busy}>{busy ? "Changing" : "Change password"}</button><span className="hz-hint">Every session is signed out, this one too.</span></div>
    </form>}
  </Section>;
}
