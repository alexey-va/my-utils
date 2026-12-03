self.addEventListener("push", event => {
  let payment;
  try {
    payment = event.data?.json();
  } catch {
    // A user-visible notification is required even if the payload is unreadable.
  }
  const title = typeof payment?.title === "string" && payment.title ? payment.title : "My Utils";
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof payment?.body === "string" ? payment.body : "Откройте раздел «Бизнес».",
    tag: typeof payment?.tag === "string" ? payment.tag : undefined,
    icon: "/icon-192.png",
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(openBusiness());
});

async function openBusiness() {
  const url = new URL("/business", self.location.origin).href;
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const business = windows.find(client => client.url === url);
  if (business) {
    try { return await business.focus(); } catch { /* The window may have closed. */ }
  }
  return self.clients.openWindow(url);
}

// Vite appends the call with the final HTML and hashed JS/CSS digests. Dev only uses push.
function installAppShell(version, files, core) {
  const prefix = "my-utils-shell-";
  const cacheName = prefix + version;
  const paths = Object.keys(files);
  const optional = paths.filter(path => !core.includes(path));
  const routes = new Set([
    "/", "/workout", "/workout/overview", "/workout/journal", "/generators", "/json",
    "/business", "/properties", "/agents", "/wireguard", "/network", "/observability",
    "/workflows", "/admin", "/login", "/register", "/account",
  ]);
  const shellCaches = async () => (await caches.keys()).filter(name => name.startsWith(prefix));
  let preparing;

  async function storeBatch(cache, urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      // addAll commits the batch together. SRI also rejects an HTML fallback for a chunk.
      await cache.addAll(urls.map(path => new Request(new URL(path, self.location.origin), {
        credentials: "omit", redirect: "error", integrity: files[path], signal: controller.signal,
      })));
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  async function prepare(mode = "incremental") {
    const cache = await caches.open(cacheName);
    if (!await cache.match("/")) {
      try {
        await storeBatch(cache, mode === "release" ? paths : core);
      } catch (error) {
        await caches.delete(cacheName);
        throw error;
      }
    }
    // The optional batch is atomic, so its first asset records completion.
    if (mode !== "core" && optional.length && !await cache.match(optional[0])) {
      await storeBatch(cache, optional);
    }
  }

  function prepareOnce() {
    preparing ??= prepare().finally(() => { preparing = undefined; });
    return preparing;
  }

  self.addEventListener("install", event => {
    // First registration can receive push immediately, even when offline storage is unavailable.
    if (!self.registration.active) return;
    event.waitUntil((async () => {
      const hasPreviousShell = await findCached("/");
      await prepare(hasPreviousShell ? "release" : "core");
      if (!hasPreviousShell) await self.skipWaiting();
    })());
  });

  self.addEventListener("message", event => {
    if (event.data !== "prepare-app-shell") return;
    // A reconnect can happen before the old download has timed out.
    event.waitUntil((preparing ? preparing.catch(prepareOnce) : prepareOnce()).catch(() => undefined));
  });

  self.addEventListener("activate", event => {
    event.waitUntil((async () => {
      await self.clients.claim();
      // Regular updates wait for old clients to close, so their lazy imports keep working.
      const names = await shellCaches();
      const current = names.indexOf(cacheName);
      if (current > 0) await Promise.all(names.slice(0, current).map(name => caches.delete(name)));
    })());
  });

  async function findCached(path) {
    try {
      // A newer worker can finish preparing its release while this one still controls a tab.
      for (const name of (await shellCaches()).reverse()) {
        const hit = await caches.match(path, { cacheName: name });
        if (hit) return hit;
      }
    } catch { /* The browser may have disabled storage. */ }
  }

  async function navigate(request) {
    const fallback = await findCached("/");
    if (!fallback) return fetch(request);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const response = await fetch(request, { signal: controller.signal });
      if (response.status >= 500) return fallback;
      // Headers can arrive before a stalled HTML body. Keep the deadline until the document is readable.
      if (response.ok && response.headers.get("content-type")?.startsWith("text/html")) {
        await response.clone().arrayBuffer();
      }
      return response;
    } catch {
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  }

  self.addEventListener("fetch", event => {
    const { request } = event;
    if (request.method !== "GET" || request.headers.has("authorization") || request.headers.has("range")) return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    if (request.mode === "navigate" && request.destination === "document" &&
        routes.has(url.pathname.replace(/([^/])\/$/, "$1"))) {
      event.respondWith(navigate(request));
    } else if ((request.destination === "script" || request.destination === "style") && !url.search &&
        /^\/assets\/[\w.-]+-[\w-]{8}\.(?:js|css)$/.test(url.pathname)) {
      event.respondWith(findCached(url.pathname).then(hit => hit ?? fetch(request)));
    }
  });
}
