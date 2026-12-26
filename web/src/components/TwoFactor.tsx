import { useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "../horizon/router";
import { CopyText, Field, Notice, Section, State } from "../horizon/ui";
import { apiFetch, responseError } from "../lib/api";
import { confirmAction } from "../lib/confirmAction";
import { useResource } from "../lib/useResource";

type Enrollment = { secret: string; qr_uri: string; qr_code_data?: string };
type Session = { authenticated: boolean; totp_enabled?: boolean | null };
const isSession = (value: unknown): value is Session => (value as Session | null)?.authenticated === true;
const code = { autoComplete: "one-time-code", inputMode: "numeric", maxLength: 8, pattern: "[0-9]{6,8}", title: "The digits from the app", required: true } as const;

/** Every session ends with a change of the sign-in. The sign-in page then says why. */
export const endSession = (reason: string) => window.dispatchEvent(new CustomEvent("minimalrouter:unauthorized", { detail: { reason } }));

/** A code from an app on a phone, asked for after the password. */
export default function TwoFactor() {
  const { readOnly } = useRouter();
  const { data, error: unread, loading } = useResource("/api/v1/auth/session", isSession, { interval: 60_000 });
  const [step, setStep] = useState<"password" | "scan" | "off" | null>(null);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const on = data?.totp_enabled;

  async function send(action: "enroll" | "enable" | "disable", body: Record<string, string>): Promise<Response | null> {
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch(`/api/v1/auth/totp/${action}`, { method: "POST", body: JSON.stringify(body) });
      if (!response.ok) throw new Error(await responseError(response, "The router did not accept this."));
      return response;
    } catch (e) {
      setError(e instanceof Error ? e.message : "The router did not accept this.");
      return null;
    } finally { setBusy(false); }
  }
  const leave = () => { setStep(null); setEnrollment(null); setError(""); };
  const fields = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); return new FormData(event.currentTarget); };

  async function start(event: FormEvent<HTMLFormElement>) {
    const response = await send("enroll", { current_password: String(fields(event).get("current_password") ?? "") });
    const next = await response?.json().catch(() => null) as Enrollment | null;
    if (!response) return;
    if (!next?.secret || !next.qr_uri) return setError("The router did not send a complete answer. Try again.");
    setEnrollment(next);
    setStep("scan");
  }
  async function enable(event: FormEvent<HTMLFormElement>) {
    if (await send("enable", { code: String(fields(event).get("code") ?? "").trim() })) endSession("Two-factor sign-in is on. Sign in with your password and the code from the app.");
  }
  async function disable(event: FormEvent<HTMLFormElement>) {
    const form = fields(event), body = { current_password: String(form.get("disable_current_password") ?? ""), code: String(form.get("disable_code") ?? "").trim() };
    if (!await confirmAction("From then on the password alone opens this router. Every session is signed out.", { title: "Turn off two-factor sign-in?", confirmLabel: "Turn off", danger: true })) return;
    if (await send("disable", body)) endSession("Two-factor sign-in is off. Sign in with your password.");
  }

  const actions = (children: ReactNode) => <>{error && <p className="hz-error" role="alert">{error}</p>}
    <div className="hz-actions">{children}<button type="button" className="button quiet" disabled={busy} onClick={leave}>Cancel</button></div></>;

  return <Section icon="phone" span={6} id="sec-two-factor" title="Two-factor sign-in" lead={<><p>Require a one-time code from your phone as well as your password.</p>
    <p>Lost your phone? Use <code>router-recovery reset-auth</code> at the console to reset access.</p></>}
    action={!readOnly && !loading && typeof on === "boolean" ? <State tone={on ? "good" : "off"}>{on ? "On" : "Off"}</State> : undefined}>
    {readOnly ? <p className="hz-empty">Sign in with write access to manage two-factor sign-in.</p>
      : step === "scan" && enrollment ? <div className="hz-issued" data-unsaved="true"><div className="hz-issued-body">
        {enrollment.qr_code_data && <img src={enrollment.qr_code_data} alt="QR code for the authenticator app" width="232" height="232" />}
        <div>
          <h3>Add the router to the app</h3>
          <ol><li>Open an authenticator app and scan the code.</li><li>Type the six digits it shows for this router.</li></ol>
          <form className="hz-form" onSubmit={event => void enable(event)}>
            <Field label="Code from the app" hint="The set-up has to be finished within 10 minutes."><input name="code" autoFocus {...code} /></Field>
            {actions(<button type="submit" className="button primary" disabled={busy}>{busy ? "Checking" : "Turn on"}</button>)}
          </form>
        </div>
      </div>
        <CopyText label="No camera? Type this key into the app" value={enrollment.secret} />
        <p className="hz-hint"><a className="hz-link" href={enrollment.qr_uri}>Open in an app on this device</a>. Keep the key to yourself. Whoever has it can make the codes. It is not shown again.</p></div>
        : step === "password" ? <form className="hz-form" onSubmit={event => void start(event)}>
          <Field label="Current password" hint="Nothing changes yet. The router first shows a code for your app."><input type="password" name="current_password" autoComplete="current-password" autoFocus required /></Field>
          {actions(<button type="submit" className="button primary" disabled={busy}>{busy ? "Preparing" : "Continue"}</button>)}</form>
          : step === "off" ? <form className="hz-form" onSubmit={event => void disable(event)}>
            <div className="hz-fields"><Field label="Current password"><input type="password" name="disable_current_password" autoComplete="current-password" autoFocus required /></Field>
              <Field label="Code from the app"><input name="disable_code" {...code} /></Field></div>
            {actions(<button type="submit" className="button danger" disabled={busy}>{busy ? "Turning off" : "Turn off"}</button>)}</form>
            : loading ? <p className="hz-empty" role="status">Reading whether it is on.</p>
              : <>
                {typeof on !== "boolean" && <Notice tone="warning">{unread || "The router could not say whether it is on."} Both steps stay available, and the router refuses the one that does not fit.</Notice>}
                <p>{on ? "Each code works once. Twenty wrong codes in an hour pause every sign-in that uses one." : typeof on === "boolean" ? "Only the password protects this router now." : ""}</p>
                <div className="hz-actions">{on !== true && <button type="button" className="button primary" onClick={() => setStep("password")}>Set up two-factor sign-in</button>}
                  {on !== false && <button type="button" className="button secondary" onClick={() => setStep("off")}>Turn off</button>}</div>
              </>}
  </Section>;
}
