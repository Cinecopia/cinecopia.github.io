/* Cinecopia offline support.
   The app shell is cached so it opens without signal; your diary itself is kept offline by Firebase. */
const VERSION = "cinecopia-v24";
const SHELL = `${VERSION}-shell`, ASSETS = `${VERSION}-assets`, POSTERS = `${VERSION}-posters`;
const CORE = ["./", "./index.html", "./manifest.webmanifest", "./icon-180.png", "./icon-192.png", "./icon-512.png", "./favicon-32.png", "./paper-light.png", "./paper-dark.png"];
const MAX_POSTERS = 250; /* browsers count each saved poster as several MB, so a big cache fills the storage allowance */

self.addEventListener("install", e => {
  e.waitUntil(caches.open(SHELL).then(c => Promise.all(CORE.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => !k.startsWith(VERSION)).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function trim(name, max) {
  const c = await caches.open(name), keys = await c.keys();
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]);
}

async function networkFirst(req) {
  const c = await caches.open(SHELL);
  try {
    const res = await fetch(req, { cache: "no-cache" }); /* ask GitHub each time, or an update can hide behind the browser's own 10-minute copy */
    if (res && res.ok) c.put(req.mode === "navigate" ? "./index.html" : req, res.clone());
    return res;
  } catch (e) {
    return (await c.match(req, { ignoreSearch: true })) || (await c.match("./index.html")) || Response.error();
  }
}

async function cacheFirst(req, name, max) {
  const c = await caches.open(name), hit = await c.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    /* saving a copy must never stop the picture from showing: when storage is full, the save fails quietly and old copies are dropped */
    if (res && (res.ok || res.type === "opaque")) c.put(req, res.clone()).then(() => max && trim(name, max)).catch(() => trim(name, Math.floor((max || 200) / 2)).catch(() => {}));
    return res;
  } catch (e) { return Response.error(); }
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // The page and its own files: try the network so updates arrive, fall back to the cache offline
  if (url.origin === self.location.origin) { e.respondWith(networkFirst(req)); return; }
  // Fonts and the Firebase library never change for a given URL
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com" ||
      (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/"))) { e.respondWith(cacheFirst(req, ASSETS)); return; }
  // Posters: keep the most recent ones for offline browsing
  if (url.hostname === "image.tmdb.org") { if (req.mode === "cors") return; e.respondWith(cacheFirst(req, POSTERS, MAX_POSTERS)); return; }
  // Everything else (Firebase sync, TMDB and OMDb lookups) goes straight to the network
});

// Rate together notifications: tapping one opens (or focuses) Cinecopia on the Friends tab
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "./?tab=friends", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const c of list) { if (c.url.startsWith(self.registration.scope) && "focus" in c) { c.navigate(url).catch(() => {}); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
