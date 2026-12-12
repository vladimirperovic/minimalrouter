import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("window", { location: { origin: "https://router.test" }, dispatchEvent: vi.fn() });
  vi.stubGlobal("document", { hidden: false });
});
afterEach(() => vi.unstubAllGlobals());

it("keeps read-only sessions passive while allowing reads and sign-out", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => Response.json({ csrf_token: "observer", read_only: true }));
  vi.stubGlobal("fetch", fetch);
  const { apiFetch, refreshSession, setCSRFToken } = await import("./api");
  expect(await refreshSession()).toBe(true);
  for (const method of ["POST", "PUT", "DELETE"]) {
    const response = await apiFetch("/api/v1/config", { method });
    expect(response.status).toBe(403);
  }
  expect(fetch).toHaveBeenCalledTimes(1);
  expect((await apiFetch("/api/v1/system")).ok).toBe(true);
  expect((await apiFetch("/api/v1/auth/logout", { method: "POST" })).ok).toBe(true);
  setCSRFToken("administrator");
  expect((await apiFetch("/api/v1/config/preview", { method: "POST" })).ok).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(4);
});

describe("passive response cache", () => {
  it("shares one fetch while allowing individual panels to cancel independently", async () => {
    const first = new AbortController();
    const second = new AbortController();
    let finish!: (response: Response) => void;
    const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise<Response>(resolve => { finish = resolve; }));
    vi.stubGlobal("fetch", fetch);
    const { apiFetch } = await import("./api");
    const a = apiFetch("/api/v1/system", { signal: first.signal });
    const b = apiFetch("/api/v1/system", { signal: second.signal });
    const c = apiFetch("/api/v1/system");
    expect(fetch).toHaveBeenCalledTimes(1);
    first.abort();
    await expect(a).rejects.toMatchObject({ name: "AbortError" });
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(false);
    finish(Response.json({ uptime: 12 }));
    expect(await (await b).json()).toEqual({ uptime: 12 });
    expect(await (await c).json()).toEqual({ uptime: 12 });
  });

  it("cancels the network when the last subscriber leaves and accepts a new request immediately", async () => {
    const first = new AbortController();
    const second = new AbortController();
    const fetch = vi.fn().mockImplementationOnce((_url, { signal }) => new Promise<Response>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    })).mockResolvedValueOnce(Response.json({ revision: 3 }));
    vi.stubGlobal("fetch", fetch);
    const { apiFetch } = await import("./api");
    const old = Promise.allSettled([first, second].map(owner => apiFetch("/api/v1/config", { signal: owner.signal })));
    first.abort();
    second.abort();
    const fresh = apiFetch("/api/v1/config");
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect((await old).map(result => result.status)).toEqual(["rejected", "rejected"]);
    expect(await (await fresh).json()).toEqual({ revision: 3 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("does not overwrite a reload with an older response that finished later", async () => {
    let finish!: (response: Response) => void;
    const fetch = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(Response.json({ revision: 8 }));
    vi.stubGlobal("fetch", fetch);
    const { apiFetch } = await import("./api");
    const old = apiFetch("/api/v1/config", { signal: new AbortController().signal });
    await apiFetch("/api/v1/config", { cache: "reload" });
    finish(Response.json({ revision: 7 }));
    expect(await (await old).json()).toEqual({ revision: 7 });
    expect(await (await apiFetch("/api/v1/config")).json()).toEqual({ revision: 8 });
  });

  it("does not retain no-store responses such as exported log pages", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ events: [1] })).mockResolvedValueOnce(Response.json({ events: [2] }));
    vi.stubGlobal("fetch", fetch);
    const { apiFetch } = await import("./api");
    const path = "/api/v1/audit/events?limit=100";
    await apiFetch(path, { cache: "no-store" });
    expect(await (await apiFetch(path)).json()).toEqual({ events: [2] });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("does not publish an unfinished body, or retain a body aborted by its owner", async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const owner = new AbortController();
    const fetch = vi.fn().mockImplementationOnce(() => Promise.resolve(new Response(new ReadableStream({ start(controller) {
      stream = controller;
      owner.signal.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
    } }), { headers: { "Content-Type": "application/json" } }))).mockImplementation(() => Promise.resolve(Response.json({ revision: 2 })));
    vi.stubGlobal("fetch", fetch);
    const { apiFetch } = await import("./api");
    const pending = apiFetch("/api/v1/config", { signal: owner.signal });
    let finished = false; void pending.then(() => { finished = true; }, () => {});
    await vi.waitFor(() => expect(stream).toBeDefined());
    stream.enqueue(new TextEncoder().encode('{"revision":'));
    expect(finished).toBe(false);
    owner.abort(); await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(await (await apiFetch("/api/v1/config")).json()).toEqual({ revision: 2 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("a completed snapshot stays readable after the original request is aborted", async () => {
    const owner = new AbortController();
    const fetch = vi.fn().mockResolvedValue(Response.json({ revision: 3 }));
    vi.stubGlobal("fetch", fetch);
    const { apiFetch } = await import("./api");
    await (await apiFetch("/api/v1/config", { signal: owner.signal })).json();
    owner.abort();
    const cached = await apiFetch("/api/v1/config");
    expect(await cached.json()).toEqual({ revision: 3 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("late pre-mutation GETs cannot repopulate the invalidated cache", async () => {
    let finish!: (value: Response) => void;
    const fetch = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(Response.json({ state: "Committed" }))
      .mockResolvedValueOnce(Response.json({ revision: 5 }));
    vi.stubGlobal("fetch", fetch);
    const { apiFetch, setCSRFToken } = await import("./api"); setCSRFToken("test");
    const old = apiFetch("/api/v1/config");
    await apiFetch("/api/v1/config", { method: "PUT", body: "{}" });
    finish(Response.json({ revision: 4 })); await old;
    expect(await (await apiFetch("/api/v1/config")).json()).toEqual({ revision: 5 });
  });
});

describe("unauthorized responses", () => {
  it("keep a live session when a re-authentication check fails", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response("Current administrator password is incorrect", { status: 401 }))
      .mockResolvedValueOnce(Response.json({ csrf_token: "still-valid" }));
    vi.stubGlobal("fetch", fetch);
    const { apiFetch, setCSRFToken } = await import("./api");
    setCSRFToken("still-valid");
    const response = await apiFetch("/api/v1/backup/export", { method: "POST", body: "{}" });
    expect(response.status).toBe(401);
    expect(fetch.mock.calls[1][0]).toBe("/api/v1/auth/session");
    expect(window.dispatchEvent).not.toHaveBeenCalled();
  });

  it("return to sign-in once the session itself no longer validates", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: "Unauthorized or expired session" }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ error: "Unauthorized or expired session" }, { status: 401 }));
    vi.stubGlobal("fetch", fetch);
    const { apiFetch } = await import("./api");
    await apiFetch("/api/v1/system");
    expect(window.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "minimalrouter:unauthorized" }));
  });
});
