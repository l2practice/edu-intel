/* EduIntel service worker.
 * Caches ONLY the static app shell (same-origin GET of built assets). It never caches API
 * responses (other origin, and marked no-store) or private documents. On logout the page
 * posts {type:"clear"} and every cache is deleted. */
const CACHE = "eduintel-shell-v3";
// Paths relative to the SW scope, so the app works at "/" (Cloudflare) or "/edu-intel/" (GitHub Pages).
const BASE = new URL(self.registration.scope).pathname;
const SHELL = ["", "index.html", "manifest.webmanifest", "icon.svg"].map((p) => BASE + p);

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "clear") e.waitUntil(caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return; // API & fonts: network only
  if (url.pathname.startsWith(BASE + "api/")) return;
  const isAsset = url.pathname.startsWith(BASE + "assets/") || SHELL.includes(url.pathname);
  if (e.request.mode === "navigate") {
    // SPA navigation: network first, revalidated with the server (cache: "no-cache") so a page
    // cached during a deploy is never shown again; fall back to the cached shell when offline.
    e.respondWith(fetch(e.request.url, { cache: "no-cache", credentials: "same-origin" }).catch(() => caches.match(BASE + "index.html")));
    return;
  }
  if (!isAsset) return;
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      if (res.ok && res.type === "basic") { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    })),
  );
});
