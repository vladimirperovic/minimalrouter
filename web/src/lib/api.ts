import { useSyncExternalStore } from "react";

export const isDemoMode = import.meta.env.VITE_DEMO_MODE === "true";

let csrfToken = "";
let readOnly = false;
const sessionListeners = new Set<() => void>();
function subscribeSession(listener: () => void) {
  sessionListeners.add(listener);
  return () => { sessionListeners.delete(listener); };
}
export function useReadOnlySession() {
  return useSyncExternalStore(subscribeSession, () => readOnly);
}

type CachedResponse = {
  response: Response;
  storedAt: number;
};

// Full system status and stable configuration can share short-lived reads.
// The live bandwidth request bypasses this cache and samples fresh counters.
// Mutations invalidate this cache immediately below, so operator actions never
// wait for a polling TTL to become visible.
const PASSIVE_GET_TTL_MS = new Map<string, number>([
  ["/api/v1/system", 5_000],
  ["/api/v1/config", 30_000],
  ["/api/v1/gateway/summary", 30_000],
  ["/api/v1/gateway/settings", 30_000],
  ["/api/v1/gateway/history", 30_000],
  ["/api/v1/snapshots", 30_000],
  ["/api/v1/audit/events", 30_000],
  ["/api/v1/health", 30_000],
]);

type PendingGet = { response: Promise<Response>; controller: AbortController; readers: number };
const MAX_PASSIVE_RESPONSES = 32;
const passiveGetCache = new Map<string, CachedResponse>();
const passiveGetInFlight = new Map<string, PendingGet>();

export function setCSRFToken(token: string, isReadOnly = false) {
  if (csrfToken !== token || readOnly !== isReadOnly) clearPassiveGetCache();
  csrfToken = token;
  if (readOnly !== isReadOnly) {
    readOnly = isReadOnly;
    sessionListeners.forEach(listener => listener());
  }
}

export async function refreshSession(): Promise<boolean> {
  if (isDemoMode) {
    setCSRFToken("public-demo");
    return true;
  }
  try {
    const response = await fetch("/api/v1/auth/session", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      setCSRFToken("");
      return false;
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) {
      setCSRFToken("");
      return false;
    }
    const session = (await response.json()) as { csrf_token?: string; read_only?: boolean };
    setCSRFToken(session.csrf_token ?? "", session.read_only === true);
    return csrfToken !== "";
  } catch {
    setCSRFToken("");
    return false;
  }
}

function requestURL(input: RequestInfo | URL): URL {
  return input instanceof URL ? input : new URL(typeof input === "string" ? input : input.url, window.location.origin);
}

function clearPassiveGetCache() {
  passiveGetCache.clear();
  passiveGetInFlight.clear();
}

// Subscribers get independent bodies and cancellation. Only the last one
// leaving should interrupt the underlying download.
async function readPassiveResponse(key: string, flight: PendingGet, signal?: AbortSignal | null): Promise<Response> {
  flight.readers++;
  if (!signal) return (await flight.response).clone();
  let abort: () => void;
  const response = new Promise<Response>((resolve, reject) => {
    abort = () => {
      if (--flight.readers === 0) {
        if (passiveGetInFlight.get(key) === flight) passiveGetInFlight.delete(key);
        flight.controller.abort();
      }
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    flight.response.then(resolve, reject);
  });
  try {
    return (await response).clone();
  } finally {
    signal.removeEventListener("abort", abort!);
  }
}

async function networkFetch(
  input: RequestInfo | URL,
  init: RequestInit,
  headers: Headers,
): Promise<Response> {
  const response = await fetch(input, {
    ...init,
    headers,
    credentials: "same-origin",
    cache: "no-store",
  });
  // A 401 is also how the router rejects a failed re-authentication inside a
  // live session (wrong current password, invalid TOTP code). Only a session
  // that no longer validates may send the operator back to the sign-in screen;
  // otherwise the form and its error message would vanish with the dashboard.
  if (response.status === 401 && !(await refreshSession())) {
    clearPassiveGetCache();
    window.dispatchEvent(new Event("minimalrouter:unauthorized"));
  }
  return response;
}

export async function apiFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  if (input instanceof Request) {
    init = { method: input.method, headers: input.headers, signal: input.signal, cache: input.cache, ...init };
  }
  if (init.signal?.aborted) throw init.signal.reason || new DOMException("Request aborted", "AbortError");
  // Keep the dashboard on the appliance free of sample data and demo state.
  if (isDemoMode) {
    const { demoApiFetch } = await import("./demoApi");
    return demoApiFetch(input, init);
  }

  const method = (init.method ?? "GET").toUpperCase();
  const mutating = !["GET", "HEAD", "OPTIONS"].includes(method);
  if (mutating && !csrfToken && !(await refreshSession())) {
    throw new Error("Authenticated session required");
  }
  // Mirror the server's session policy, including the one allowed mutation.
  if (mutating && readOnly && requestURL(input).pathname !== "/api/v1/auth/logout") {
    return Response.json({ error: "This session is read-only. Sign out and sign back in to make changes." }, { status: 403 });
  }

  const headers = new Headers(init.headers);
  if (mutating) {
    headers.set("X-CSRF-Token", csrfToken);
  }
  // FormData must keep the browser-generated multipart boundary. Setting a
  // JSON content type here makes authenticated backup restore uploads
  // impossible even though the backend correctly accepts multipart/form-data.
  const isFormData = typeof FormData !== "undefined" && init.body instanceof FormData;
  if (init.body && !headers.has("Content-Type") && !isFormData) {
    headers.set("Content-Type", "application/json");
  }

  if (method === "GET" && init.cache !== "no-store") {
    const url = requestURL(input);
    const ttl = url.origin === window.location.origin ? PASSIVE_GET_TTL_MS.get(url.pathname) : undefined;
    if (ttl !== undefined) {
      const key = url.pathname + url.search;
      const cached = passiveGetCache.get(key);
      if (init.cache !== "reload" && cached && (document.hidden || Date.now() - cached.storedAt < ttl)) {
        return cached.response.clone();
      }
      passiveGetCache.delete(key);
      let flight = passiveGetInFlight.get(key);
      if (!flight || init.cache === "reload") {
        // The registry entry identifies the latest request. Mutation, session
        // change or a newer reload revokes the old request's right to publish.
        const controller = new AbortController();
        const response = networkFetch(input, { ...init, signal: controller.signal }, headers)
          .then(materializeResponse)
          .then(master => {
            if (master.ok && passiveGetInFlight.get(key)?.controller === controller) {
              if (passiveGetCache.size >= MAX_PASSIVE_RESPONSES) {
                const oldest = passiveGetCache.keys().next().value;
                if (oldest !== undefined) passiveGetCache.delete(oldest);
              }
              passiveGetCache.set(key, { response: master, storedAt: Date.now() });
            }
            return master;
          }).finally(() => {
            if (passiveGetInFlight.get(key)?.controller === controller) passiveGetInFlight.delete(key);
          });
        flight = { response, controller, readers: 0 };
        passiveGetInFlight.set(key, flight);
      }
      return readPassiveResponse(key, flight, init.signal);
    }
  }

  const response = await networkFetch(input, init, headers);
  if (mutating && response.ok) {
    clearPassiveGetCache();
  }
  return response;
}

// Cache only a fully consumed body. A component abort must never poison a
// cached stream that a later mount or another consumer will read.
async function materializeResponse(response: Response): Promise<Response> {
  const body = await response.arrayBuffer();
  return new Response([204, 205, 304].includes(response.status) ? null : body, {
    status: response.status, statusText: response.statusText, headers: response.headers,
  });
}

export async function responseError(response: Response, fallback: string): Promise<string> {
  const text = await response.text().catch(() => "");
  try { return (JSON.parse(text) as { error?: string }).error || fallback; }
  catch { return text.trim() || fallback; }
}
