import { FormEvent, ReactNode, useEffect, useState } from "react";
import SetupWizard from "./SetupWizard";
import { Entry } from "../horizon/Entry";
import { Field, Notice, State, Switch } from "../horizon/ui";
import { apiFetch, isDemoMode, refreshSession, setCSRFToken } from "../lib/api";

type AuthState = "loading" | "setup" | "login" | "offline" | "authenticated";

type LoginResult = {
  csrf_token?: string;
  read_only?: boolean;
  error?: string;
  totp_required?: string;
};

function loginFailureMessage(status: number, result: LoginResult) {
  if (result.totp_required === "true") {
    return "Sign-in failed. Re-enter your password and, if two-factor authentication is enabled, the current six-digit code.";
  }
  if (status === 429) return "Too many sign-in attempts. Try again shortly.";
  if (result.error) return result.error;
  if (status === 401) return "Incorrect password or TOTP code.";
  return `Sign-in failed (${status}).`;
}

async function probeRouterState(): Promise<"setup" | "login" | "authenticated"> {
  if (await refreshSession()) return "authenticated";
  const status = await fetch("/api/v1/setup/status", {
    credentials: "same-origin",
    cache: "no-store",
  });
  const contentType = status.headers.get("content-type") ?? "";
  if (!status.ok || !contentType.includes("application/json")) {
    throw new Error("Router API unavailable");
  }
  const result = (await status.json()) as { is_configured?: boolean };
  return result.is_configured ? "login" : "setup";
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(isDemoMode ? "authenticated" : "loading");
  const [password, setPassword] = useState("");
  const [readOnly, setReadOnly] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [requiresTOTP, setRequiresTOTP] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  // Why the last session ended, when the dashboard ended it on purpose.
  const [reason, setReason] = useState("");

  useEffect(() => {
    let active = true;
    const initialize = async () => {
      const localPreviewHosts = new Set(["localhost", "127.0.0.1", "::1"]);
      try {
        const nextState = await probeRouterState();
        if (active) setState(nextState);
      } catch {
        if (active) {
          if (localPreviewHosts.has(window.location.hostname)) {
            setPreviewMode(true);
            setState("login");
          } else {
            setState("offline");
          }
        }
      }
    };
    if (!isDemoMode) void initialize();
    // "Unauthorized" reports a lost session, so it only ends an authenticated
    // one. Requests made before sign-in also answer 401, and their verdict can
    // arrive after the router state probe: it must not replace the first-run
    // wizard or a pending probe with the sign-in form.
    const unauthorized = (event: Event) => {
      setCSRFToken("");
      setReason((event instanceof CustomEvent && (event.detail as { reason?: string } | null)?.reason) || "");
      setState((current) => (current === "authenticated" ? "login" : current));
    };
    window.addEventListener("minimalrouter:unauthorized", unauthorized);
    return () => {
      active = false;
      window.removeEventListener("minimalrouter:unauthorized", unauthorized);
    };
  }, []);

  useEffect(() => {
    if (state !== "offline" || previewMode) return;

    let active = true;
    let timer = 0;
    const retry = async () => {
      try {
        const nextState = await probeRouterState();
        if (active) {
          setError("");
          setState(nextState);
        }
      } catch {
        if (active) timer = window.setTimeout(retry, 5000);
      }
    };
    timer = window.setTimeout(retry, 5000);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [previewMode, state]);

  const login = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      if (isDemoMode) {
        setPassword("");
        setReason("");
        setState("authenticated");
        return;
      }
      if (previewMode) {
        if (password.trim() !== "password") {
          setError("Incorrect preview password");
          return;
        }
        setPassword("");
        setState("authenticated");
        return;
      }

      const response = await fetch("/api/v1/auth/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, totp_code: totpCode, read_only: readOnly || undefined }),
      });
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.includes("application/json")) {
        throw new Error("The router sign-in service returned an invalid response.");
      }
      const result = (await response.json()) as LoginResult;
      if (!response.ok || !result.csrf_token) {
        const needsTOTP = result.totp_required === "true";
        setRequiresTOTP(needsTOTP);
        setError(loginFailureMessage(response.status, result));
        return;
      }

      setCSRFToken(result.csrf_token, result.read_only === true);
      setPassword("");
      setTotpCode("");
      setRequiresTOTP(false);
      if (readOnly && result.read_only !== true) {
        // A legacy router may accept the password but ignore the requested mode.
        const logout = await apiFetch("/api/v1/auth/logout", { method: "POST" }).catch(() => null);
        setCSRFToken("");
        setError(logout?.ok || logout?.status === 401
          ? "The router did not confirm a read-only session. You have been signed out."
          : "The router could not confirm read-only access or sign out. An administrator session may still be active.");
        return;
      }
      setReadOnly(false);
      setReason("");
      setState("authenticated");
    } catch (loginError) {
      setError(loginError instanceof Error && loginError.message
        ? loginError.message
        : "The router sign-in service is unavailable.");
    } finally {
      setSubmitting(false);
    }
  };

  if (state === "authenticated") return <>{children}</>;
  if (state === "setup") {
    return (
      <SetupWizard
        onComplete={() => {
          void refreshSession().then((ok) => setState(ok ? "authenticated" : "login"));
        }}
      />
    );
  }
  if (state === "loading") return <Entry><p className="hz-lead">Checking the secure session.</p></Entry>;
  if (state === "offline") return <Entry tone="bad">
    <h1 id="offline-title">Router unavailable</h1>
    <p className="hz-lead">Connect to the router LAN and try again. This page reconnects on its own.</p>
    <div className="hz-actions"><button className="button primary" type="button" onClick={() => window.location.reload()}>Try again now</button></div>
  </Entry>;

  return <Entry>
    <h1 id="login-title">Sign in</h1>
    {(previewMode || isDemoMode) && <p className="hz-lead"><State tone="neutral">{isDemoMode ? "Demo, any password opens it" : "UI preview"}</State></p>}
    {reason && !error && <Notice tone="good">{reason}</Notice>}
    <form className="hz-form" onSubmit={login} aria-labelledby="login-title">
      <Field label="Password"><input autoComplete="current-password" autoFocus onChange={event => setPassword(event.target.value)} required type="password" value={password} /></Field>
      {requiresTOTP && <Field label="Two-factor code" hint="Leave this blank if two-factor authentication is not configured.">
        <input autoComplete="one-time-code" inputMode="numeric" maxLength={6} onChange={event => setTotpCode(event.target.value.replace(/\D/g, ""))} value={totpCode} /></Field>}
      {!requiresTOTP && !previewMode && <button type="button" className="hz-link" onClick={() => setRequiresTOTP(true)}>I have a two-factor code</button>}
      {!previewMode && <Switch label="Read-only session" note="Look around without the right to change anything." checked={readOnly} disabled={submitting} onChange={event => setReadOnly(event.target.checked)} />}
      {error && <Notice tone="bad">{error}</Notice>}
      <button className="button primary large" disabled={submitting} type="submit">{submitting ? "Signing in" : "Sign in"}</button>
    </form>
  </Entry>;
}
