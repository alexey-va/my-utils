import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { featureCatalog } from "../config/featureCatalog";
import { PATH_ACCOUNT, PATH_LOGIN, PATH_REGISTER } from "../config/paths";

const origin = "https://my-utils.example.test";
const source = readFileSync("public/push-worker.js", "utf8");
const files = { "/": "sha256-html", "/assets/index-12345abc.js": "sha256-script" };

function worker() {
  const cached = new Response("known release");
  const cache = { addAll: vi.fn().mockResolvedValue(undefined), match: vi.fn().mockResolvedValue(undefined) };
  const caches = {
    keys: vi.fn().mockResolvedValue(["iframe-cache", "my-utils-shell-old", "my-utils-shell-new"]),
    match: vi.fn().mockResolvedValue(cached), open: vi.fn().mockResolvedValue(cache), delete: vi.fn(),
  };
  const network = vi.fn<typeof fetch>();
  const listeners = new Map<string, (event: object) => void>();
  const self = {
    location: { origin }, addEventListener: listeners.set.bind(listeners), registration: { active: null },
    clients: { claim: vi.fn() }, skipWaiting: vi.fn(),
  };
  runInNewContext(source + '\ninstallAppShell("new", files);', {
    self, files, caches, fetch: network, URL, Request, AbortController, setTimeout, clearTimeout,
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
  return { caches, cache, cached, network, dispatch, request, self };
}

describe("offline app shell", () => {
  it("prepares one credential-free release without delaying the first push registration", async () => {
    const { cache, dispatch, self } = worker();
    expect(dispatch("install")).toBeUndefined();
    await Promise.all([dispatch("message", { data: "prepare-app-shell" }), dispatch("message", { data: "prepare-app-shell" })]);
    expect(cache.addAll).toHaveBeenCalledTimes(1);
    const requests: Request[] = cache.addAll.mock.calls[0][0];
    expect(requests.map(r => [r.url, r.method, r.credentials, r.redirect, r.integrity])).toEqual(
      Object.entries(files).map(([path, hash]) => [origin + path, "GET", "omit", "error", hash]),
    );
    expect(self.skipWaiting).not.toHaveBeenCalled();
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
