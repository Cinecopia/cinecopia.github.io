/* Cinecopia offline support.
   Everything the app needs to open is kept on the device; your diary itself is kept offline by Firebase. */
const VERSION = "cinecopia-v32";
/* Only the shell belongs to a version. The libraries, fonts and posters keep their names, so an update never throws them away. */
const SHELL = `${VERSION}-shell`, ASSETS = "cinecopia-assets", POSTERS = "cinecopia-posters", KEPT = "cinecopia-kept";
const CORE = ["./manifest.webmanifest", "./icon-180.png", "./icon-192.png", "./icon-512.png", "./favicon-32.png", "./paper-light.png", "./paper-dark.png"];
const MAX_POSTERS = 400; /* posters met while browsing; KEPT holds your own films' posters, as listed by the page */
const SLOW = 4000;       /* with a connection this slow, a copy on the device is shown instead */
const ANY = { ignoreVary: true };

/* Firebase's three files and the fonts, read from the page itself so the addresses can't drift apart */
async function keepAssets(html) {
  const c = await caches.open(ASSETS), urls = [], css = (html.match(/href="(https:\/\/fonts\.googleapis\.com\/css2[^"]+)"/) || [])[1], ver = (html.match(/FB_VER = "([\d.]+)"/) || [])[1];
  if (ver) for (const n of ["app", "auth", "firestore"]) urls.push(`https://www.gstatic.com/firebasejs/${ver}/firebase-${n}-compat.js`);
  const get = async u => { let r = await c.match(u, ANY); if (!r || r.type === "opaque") { const n = await fetch(u, { mode: "cors", credentials: "omit" }); if (!n.ok) throw n.status; await c.put(u, n.clone()); r = n; } return r; };
  const fonts = async () => { const t = await (await get(css.replace(/&amp;/g, "&"))).text();
    await Promise.all([...t.matchAll(/\/\* latin(?:-ext)? \*\/[^}]*?url\((https:[^)]+)\)/g)].map(m => get(m[1]).catch(() => {}))); };
  await Promise.all([...urls.map(u => get(u).catch(() => {})), css ? fonts().catch(() => {}) : null]);
}

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL), page = await fetch("./index.html", { cache: "no-cache" });
    if (!page.ok) throw new Error("no page"); /* without the page this version is useless offline: keep the old one and try again later */
    const html = await page.clone().text();
    await c.put("./index.html", page);
    await Promise.all([...CORE.map(u => c.add(u).catch(() => {})), keepAssets(html)]);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", e => {
  const keep = [SHELL, ASSETS, POSTERS, KEPT];
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith("cinecopia-") && !keep.includes(k)).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function trim(name, max) {
  const c = await caches.open(name), keys = await c.keys();
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]);
}
const wait = ms => new Promise(r => setTimeout(r, ms));

/* The newest copy when the network answers, the copy on the device when it doesn't, is too slow or is broken */
function networkFirst(e) {
  const req = e.request, nav = req.mode === "navigate", key = nav ? "./index.html" : req;
  const net = (async () => {
    const res = await fetch(req, { cache: "no-cache" }); /* ask GitHub each time, or an update can hide behind the browser's own 10-minute copy */
    if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(SHELL).then(c => c.put(key, copy)).catch(() => {})); }
    return res;
  })();
  e.waitUntil(net.catch(() => {})); /* a slow answer still updates the copy for next time */
  return (async () => {
    const mine = () => caches.open(SHELL).then(c => c.match(key, { ignoreSearch: true, ...ANY })).catch(() => null);
    let res = null;
    try { res = await Promise.race([net, wait(SLOW)]); } catch (err) {}
    if (res && res.status < 500) return res;
    const hit = await mine(); if (hit) return hit;
    return res || net.catch(() => Response.error());
  })();
}

async function cacheFirst(req) {
  const c = await caches.open(ASSETS), hit = await c.match(req, ANY);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok || res.type === "opaque") c.put(req, res.clone()).catch(() => {});
    return res;
  } catch (e) { return Response.error(); }
}

/* Posters are fetched readable (CORS), not opaque: a page can then draw with them offline too, and browsers don't count each as several MB */
async function getPoster(url) {
  const opt = { mode: "cors", credentials: "omit" };
  let r; try { r = await fetch(url, opt); } catch (e) { r = await fetch(url, { ...opt, cache: "reload" }); } /* the browser may hold an unreadable copy */
  return r;
}
const SIZES = ["w185", "w342", "w154", "w92", "w500", "w780", "w1280"];
async function savedPoster(url, anySize) {
  const u = new URL(url), m = u.pathname.match(/^\/t\/p\/w\d+(\/.+)$/), base = u.origin + u.pathname;
  const cs = await Promise.all([caches.open(KEPT), caches.open(POSTERS)]);
  for (const a of anySize && m ? SIZES.map(s => `${u.origin}/t/p/${s}${m[1]}`) : [base]) for (const c of cs) { const hit = await c.match(a, ANY); if (hit) return hit; }
  return null;
}
async function poster(req) {
  const hit = await savedPoster(req.url).catch(() => null); if (hit) return hit;
  const u = new URL(req.url), net = (async () => {
    const res = await getPoster(req.url);
    /* saving a copy must never stop the picture from showing: when storage is full, the save fails quietly and old copies are dropped */
    if (res.ok) { const copy = res.clone(); caches.open(POSTERS).then(c => c.put(u.origin + u.pathname, copy)).then(() => trim(POSTERS, MAX_POSTERS)).catch(() => trim(POSTERS, MAX_POSTERS / 2).catch(() => {})); }
    return res;
  })();
  try { const res = await Promise.race([net, wait(SLOW)]); if (res) return res; } catch (e) {}
  const other = await savedPoster(req.url, true).catch(() => null); if (other) return other; /* the same poster in another size beats a gap */
  try { return await net; } catch (e) { return req.mode === "cors" ? Response.error() : fetch(req).catch(() => Response.error()); }
}

/* The page lists the posters of your diary, watchlist and Hall of fame; they are kept until they leave that list */
async function keepPosters(urls) {
  const c = await caches.open(KEPT), want = new Set(urls), have = new Set((await c.keys()).map(r => r.url));
  for (const u of have) if (!want.has(u)) await c.delete(u);
  const todo = urls.filter(u => !have.has(u)); let fails = 0;
  await Promise.all([1, 2, 3, 4].map(async () => {
    while (todo.length && fails < 8) { const u = todo.shift(); try { const r = await getPoster(u); if (r.ok) await c.put(u, r); } catch (e) { fails++; } }
  }));
}
self.addEventListener("message", e => {
  if (e.data && e.data.type === "posters" && Array.isArray(e.data.urls)) e.waitUntil(keepPosters(e.data.urls.filter(u => String(u).startsWith("https://image.tmdb.org/"))).catch(() => {}));
  if (e.data && e.data.type === "forget") e.waitUntil(Promise.all([caches.delete(KEPT), caches.delete(POSTERS)]));
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // The page and its own files: try the network so updates arrive, fall back to the cache offline
  if (url.origin === self.location.origin) { e.respondWith(networkFirst(e)); return; }
  // Fonts and the Firebase library never change for a given URL
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com" ||
      (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/"))) { e.respondWith(cacheFirst(req)); return; }
  if (url.hostname === "image.tmdb.org") { e.respondWith(poster(req)); return; }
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
