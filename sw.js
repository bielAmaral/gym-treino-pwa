const CACHE = "treino-pwa-v73";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./coach.js",
  "./coach-context.js",
  "./diet.js",
  "./diet-presets.js",
  "./presets.js",
  "./sanitize-kg.js",
  "./sanitize-reps.js",
  "./workout-summary.js",
  "./timer.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);
  if (url.pathname.includes("/.netlify/functions/")) return;
  const isAppAsset =
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".webmanifest");

  if (event.request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(event.request);
          if (res && res.status === 200) {
            const c = await caches.open(CACHE);
            await c.put(event.request, res.clone());
          }
          return res;
        } catch {
          const c = await caches.match(event.request);
          if (c) return c;
          return caches.match("./index.html");
        }
      })()
    );
    return;
  }

  if (isAppAsset) {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(event.request);
          if (res && res.status === 200) {
            const c = await caches.open(CACHE);
            await c.put(event.request, res.clone());
          }
          return res;
        } catch {
          const cached = await caches.match(event.request);
          if (cached) return cached;
          throw new Error("offline");
        }
      })()
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((res) => {
          if (!res || res.status !== 200 || res.type !== "basic") return res;
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(event.request, copy));
          return res;
        })
        .catch(() => caches.match("./index.html"));
    })
  );
});
