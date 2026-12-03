import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { featureCatalog } from "../config/featureCatalog";
import { PATH_ACCOUNT, PATH_LOGIN, PATH_REGISTER } from "../config/paths";
import { prepareAppShell } from "./appWorker";

const origin = "https://my-utils.example.test";
const source = readFileSync("public/push-worker.js", "utf8");
const core = ["/", "/assets/index-12345abc.js", "/assets/index-12345abc.css"];
const optional = "/assets/AdminPage-12345abc.js";
const oldLazy = "/assets/AdminPage-87654abc.js";
const files = Object.fromEntries([...core, optional].map(path => [path, "sha256-" + path]));
const prepareMessage = { data: "prepare-app-shell" };

function worker({ current = true, previous = true, pushOnly = false } = {}) {
  const cached = new Response("known release");
  const contents = new Map<string, Map<string, Response>>([["iframe-cache", new Map()]]);
  if (previous) contents.set("my-utils-shell-old", new Map([["/", cached], [oldLazy, cached]]));
  if (current) contents.set("my-utils-shell-new", new Map(Object.keys(files).map(path => [path, cached])));
  const download = vi.fn<(request: Request) => Promise<Response>>().mockResolvedValue(cached);
  const addAll = vi.fn(async (requests: Request[], entries: Map<string, Response>) => {
    const batch = await Promise.all(requests.map(async request => {
      const response = await download(request);
      if (!response.ok) throw new TypeError("Could not cache response");
      return [new URL(request.url).pathname, response] as const;
    }));
    for (const [path, response] of batch) entries.set(path, response);
  });
  const caches = {
    keys: vi.fn(async () => [...contents.keys()]),
    match: vi.fn(async (path: string, { cacheName }: { cacheName: string }) => contents.get(cacheName)?.get(path)),
    open: vi.fn(async (name: string) => {
      const entries = contents.get(name) ?? new Map<string, Response>();
      contents.set(name, entries);
      return {
        addAll: (requests: Request[]) => addAll(requests, entries),
        match: async (path: string) => entries.get(path),
      };
    }),
    delete: vi.fn(async (name: string) => contents.delete(name)),
  };
  const network = vi.fn<typeof fetch>();
  const listeners = new Map<string, (event: object) => void>();
  const self = {
    location: { origin }, addEventListener: listeners.set.bind(listeners), registration: { active: previous || pushOnly ? {} : null },
    clients: { claim: vi.fn() }, skipWaiting: vi.fn(),
  };
  runInNewContext(source + '\ninstallAppShell("new", files, core);', {
    self, files, core, caches, fetch: network, URL, Request, AbortController, setTimeout, clearTimeout,
  });
  function dispatch(type: string, event: object = {}) {
    const accept = vi.fn<(result: Promise<unknown>) => void>();
    listeners.get(type)!({ ...event, waitUntil: accept, respondWith: accept });
    return accept.mock.calls[0]?.[0];
  }
  function request(path: string, options: object = {}) {
    return dispatch("fetch", { request: {
      url: new URL(path, origin).href, mode: "navigate", destination: "document",
      method: "GET", headers: new Headers(), ...options,
    } });
  }
  return { caches, cached, download, addAll, network, dispatch, request, self };
}

describe("offline app shell", () => {
  it("prepares the credential-free shell and optional assets without delaying first push registration", async () => {
    const { addAll, dispatch, self } = worker({ current: false, previous: false });
    expect(dispatch("install")).toBeUndefined();
    await Promise.all([dispatch("message", prepareMessage), dispatch("message", prepareMessage)]);
    expect(addAll.mock.calls.map(([requests]) => requests.map(request => new URL(request.url).pathname))).toEqual([
      core, [optional],
    ]);
    const requests = addAll.mock.calls.flatMap(([requests]) => requests);
    expect(requests.map(r => [r.url, r.method, r.credentials, r.redirect, r.integrity])).toEqual(
      Object.entries(files).map(([path, hash]) => [origin + path, "GET", "omit", "error", hash]),
    );
    expect(self.skipWaiting).not.toHaveBeenCalled();
  });

  it("serves the first offline shell during a stalled optional download and retries from a reconnect message", async () => {
    vi.useFakeTimers();
    try {
      const { addAll, caches, cached, dispatch, download, network, request } = worker({ current: false, previous: false });
      network.mockRejectedValue(new TypeError("disconnected"));
      let online = false;
      download.mockImplementation(async request => {
        if (online || request.url !== origin + optional) return cached;
        return new Promise((_resolve, reject) => {
          request.signal.addEventListener("abort", () => reject(request.signal.reason));
        });
      });

      const firstAttempt = dispatch("message", prepareMessage);
      await vi.advanceTimersByTimeAsync(0);
      expect(await request("/")).toBe(cached);
      expect(await request("/login")).toBe(cached);
      expect(await request(core[1], { destination: "script", mode: "cors" })).toBe(cached);
      expect(await request(core[2], { destination: "style", mode: "cors" })).toBe(cached);
      expect(await caches.match(optional, { cacheName: "my-utils-shell-new" })).toBeUndefined();

      online = true;
      // Reconnect can arrive before the first connection's timeout.
      const retry = dispatch("message", prepareMessage);
      await vi.advanceTimersByTimeAsync(30_000);
      await Promise.all([firstAttempt, retry]);
      expect(await caches.match(optional, { cacheName: "my-utils-shell-new" })).toBe(cached);
      expect(addAll.mock.calls.map(([requests]) => requests.length)).toEqual([core.length, 1, 1]);
      expect(caches.delete).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("keeps the previous release and its lazy chunks when a new release is incomplete", async () => {
    const { addAll, caches, cached, dispatch, download, network, request, self } = worker({ current: false });
    const newShell = new Response("new release");
    const { promise, resolve } = Promise.withResolvers<Response>();
    download.mockImplementation(async request => request.url === origin + optional ? promise : newShell);
    network.mockRejectedValue(new TypeError("disconnected"));

    const install = dispatch("install");
    const failed = expect(install).rejects.toThrow("Could not cache response");
    await vi.waitFor(() => expect(download).toHaveBeenCalledWith(expect.objectContaining({ url: origin + optional })));
    expect(await request("/login")).toBe(cached);
    resolve(new Response(null, { status: 503 }));
    await failed;
    expect(addAll.mock.calls.map(([requests]) => requests.length)).toEqual([Object.keys(files).length]);
    expect(await caches.keys()).toEqual(["iframe-cache", "my-utils-shell-old"]);
    expect(await request("/login")).toBe(cached);
    expect(await request(oldLazy, { destination: "script", mode: "cors" })).toBe(cached);
    expect(self.skipWaiting).not.toHaveBeenCalled();
  });

  it("can activate over an existing push worker as soon as the first shell is ready", async () => {
    const { addAll, dispatch, self } = worker({ current: false, previous: false, pushOnly: true });
    await dispatch("install");
    expect(addAll.mock.calls.map(([requests]) => requests.length)).toEqual([core.length]);
    expect(self.skipWaiting).toHaveBeenCalledOnce();
    await dispatch("message", prepareMessage);
    expect(addAll.mock.calls.map(([requests]) => requests.length)).toEqual([core.length, 1]);
  });

  it("requests current HTML online for catalog and account routes, with one query-free fallback", async () => {
    const { request, network, caches, cached } = worker();
    const fresh = new Response("fresh");
    network.mockResolvedValue(fresh);
    const paths = featureCatalog.flatMap(f => [f.path, ...(f.paths ?? []), ...(f.aliases ?? []).map(a => "/" + a)]);
    for (const path of [...paths.filter(p => p !== "/temporal"), PATH_ACCOUNT, PATH_REGISTER, PATH_LOGIN]) {
      expect(await request(path + "?return=private")).toBe(fresh);
    }
    expect(network.mock.calls.at(-1)?.[0]).toMatchObject({ url: origin + "/login?return=private" });
    expect(caches.match.mock.calls.every(([key, options]) => key === "/" && options.cacheName === "my-utils-shell-new")).toBe(true);
    const denied = new Response(null, { status: 403 });
    network.mockResolvedValueOnce(denied).mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await request("/business")).toBe(denied);
    expect(await request("/business")).toBe(cached);
  });

  it("returns the prepared shell when the network hangs", async () => {
    vi.useFakeTimers();
    try {
      const { network, request, cached } = worker();
      network.mockImplementation((_request, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new TypeError("disconnected")));
      }));
      const response = request("/login/");
      await vi.advanceTimersByTimeAsync(3000);
      expect(await response).toBe(cached);
    } finally { vi.useRealTimers(); }
  });

  it("leaves private resources, embeds, credentials, query-bearing assets and all writes to the network", async () => {
    const { request, caches, network, cached } = worker();
    for (const path of ["/api/auth/refresh", "/api/workouts/snapshot", "/api/admin/business/files/1.pdf",
      "/grafana", "/grafana/", "/temporal", "/temporal/", "/unknown", "/app-version.json", "https://other.example/"]) {
      expect(request(path)).toBeUndefined();
    }
    expect(request("/login", { method: "POST" })).toBeUndefined();
    expect(request("/business", { destination: "iframe" })).toBeUndefined();
    expect(request("/business", { headers: new Headers({ Authorization: "synthetic" }) })).toBeUndefined();
    expect(request("/assets/index-12345abc.js?token=private", { destination: "script" })).toBeUndefined();
    const range = new Request(origin, { headers: { Range: "bytes=0-8" } });
    expect(request("/assets/index-12345abc.js", { destination: "script", headers: range.headers })).toBeUndefined();
    expect(caches.match).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    expect(await request("/assets/index-12345abc.js", { destination: "script", mode: "cors" })).toBe(cached);
  });

  it("preserves other applications' caches while retiring an old release on activation", async () => {
    const { dispatch, caches, self } = worker();
    await dispatch("activate");
    expect(self.clients.claim).toHaveBeenCalledOnce();
    expect(caches.delete.mock.calls).toEqual([["my-utils-shell-old"]]);
  });
});

it("retries shell preparation on reconnect and foreground while using the active worker", async () => {
  const postMessage = vi.fn();
  const register = vi.fn().mockRejectedValueOnce(new TypeError("disconnected")).mockResolvedValue(undefined);
  const ready = Promise.resolve({ active: { postMessage } });
  const serviceWorker = Object.assign(new EventTarget(), { register, ready });
  const browser = { serviceWorker, onLine: true };
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const pageWindow = new EventTarget();
  vi.useFakeTimers();
  vi.stubGlobal("navigator", browser);
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", pageWindow);
  try {
    prepareAppShell();
    await vi.advanceTimersByTimeAsync(0);
    expect(postMessage).not.toHaveBeenCalled();

    pageWindow.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(register).toHaveBeenCalledTimes(2);
    expect(postMessage).toHaveBeenCalledWith("prepare-app-shell");

    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    page.visibilityState = "visible";
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(register).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
