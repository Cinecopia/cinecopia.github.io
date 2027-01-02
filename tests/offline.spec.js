// The app with no internet: the real service worker and the real Firebase library (from npm), signed in as a made-up
// person. Firestore's server never answers, so everything here has to come from, and stay on, this device.
const fs = require("fs"), path = require("path");
const base = require("playwright/test");
const { answer, savedFilm } = require("./helpers");
const { test, expect } = base;

test.use({ serviceWorkers: "allow" });

const HTML = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const API_KEY = HTML.match(/BUILTIN_FIREBASE_CONFIG = \{\s*apiKey: "([^"]+)"/)[1];
const USER = { uid: "sampleuser01", email: "sample@example.com", displayName: "Sample", emailVerified: true, isAnonymous: false, providerData: [],
  stsTokenManager: { refreshToken: "sample", accessToken: "sample", expirationTime: 1 }, createdAt: "1", lastLoginAt: "1", apiKey: API_KEY, appName: "[DEFAULT]" };
const FONT = "https://fonts.gstatic.com/s/sample.woff2";
if (require("firebase/package.json").version !== HTML.match(/FB_VER = "([\d.]+)"/)[1]) throw new Error("tests/package.json must use the same firebase version as FB_VER in index.html");
const sdk = name => fs.readFileSync(path.join(__dirname, "node_modules", "firebase", name));

// net.up = false cuts every request off, the app's own files included; net.slow leaves them hanging
async function start(page, context, { films = [], signedIn = true, watchlist = [] } = {}) {
  const net = { up: true, slow: false, seen: [], html: null }, errors = [];
  page.on("pageerror", e => errors.push(e.stack || e.message));
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (!net.up) return route.abort("internetdisconnected");
    if (net.slow) return; // never answered
    net.seen.push(url.href);
    const ok = (contentType, body) => route.fulfill({ status: 200, contentType, headers: { "access-control-allow-origin": "*" }, body });
    if (url.hostname === "localhost") return net.html && /^\/(index\.html)?$/.test(url.pathname) ? ok("text/html", net.html) : route.continue();
    if (url.pathname.startsWith("/firebasejs/")) return ok("text/javascript", sdk(path.basename(url.pathname)));
    if (url.hostname === "fonts.googleapis.com") return ok("text/css", `/* latin */\n@font-face { font-family: 'Shrikhand'; src: url(${FONT}) format('woff2'); }`);
    if (url.href === FONT) return ok("font/woff2", "font");
    const a = answer(url); return a ? route.fulfill(a) : route.abort("internetdisconnected"); // Firestore and sign-in: no server
  });
  await page.addInitScript(({ films, user, key, watchlist }) => {
    if (localStorage.getItem("fs-welcomed")) return;
    localStorage.setItem("fs-welcomed", "1"); localStorage.setItem("fs-hol", "0");
    localStorage.setItem("fs-films", JSON.stringify(films)); localStorage.setItem("fs-watchlist", JSON.stringify(watchlist));
    if (user) localStorage.setItem(`firebase:authUser:${key}:[DEFAULT]`, JSON.stringify(user));
  }, { films, user: signedIn ? USER : null, key: API_KEY, watchlist });
  await page.goto("/index.html");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => 1));
  if (signedIn) await signedInNow(page);
  return { net, errors, cut: async () => { net.up = false; await context.setOffline(true); }, back: async () => { net.up = true; await context.setOffline(false); } };
}
const signedInNow = page => page.waitForFunction(() => cloud && fbPersist && filmsCacheOnly && unsubFilms && films.length >= 0 && !$("signOutBtn").hidden);
const filmIn = (page, title) => page.evaluate(t => films.filter(f => f.title === t).length, title);
async function logFilm(page, title) {
  await page.keyboard.press("Escape"); await expect(page.locator(".printov")).toHaveCount(0); // the ticket of the film before
  await page.locator('nav.tabs [data-view="scale"]').click();
  await page.locator("#title").fill(title); await page.locator("#logLight").or(page.locator("#logBtn")).locator("visible=true").first().click();
}

test("signed in and offline: the app opens, and a new film, an edit and a delete are kept through a restart", async ({ page, context }) => {
  const s = await start(page, context, { films: [savedFilm(), savedFilm({ id: "t2", title: "Harbour Nine (2021)", watched: "2026-03-08" })] });
  await expect.poll(() => page.evaluate(async () => (await cloud.col.get({ source: "cache" })).size)).toBe(2);
  await s.cut();
  await page.reload(); await signedInNow(page);
  expect(await page.evaluate(() => films.length)).toBe(2);
  await expect(page.locator("#offPill")).toBeVisible();

  await logFilm(page, "Night Ferry (1999)");
  await expect.poll(() => filmIn(page, "Night Ferry (1999)")).toBe(1);
  await expect(page.locator("#save")).toBeEnabled({ timeout: 3000 }); // it used to wait for the server forever
  await expect(page.locator("#status")).toContainText("syncs when you're back online");
  await logFilm(page, "Second Ferry (2001)");
  await expect.poll(() => filmIn(page, "Second Ferry (2001)")).toBe(1);
  // both hang without the fix
  await page.evaluate(async () => { const { id, ...f } = films.find(x => x.id === "t1"); await filmsCol.doc("t1").set({ ...f, note: "edited offline" }); await filmsCol.doc("t2").delete(); });

  await page.reload(); await signedInNow(page);
  await expect.poll(() => page.evaluate(() => films.map(f => f.title).sort().join())).toBe("Night Ferry (1999),Second Ferry (2001),The Paper Lantern (2020)");
  expect(await page.evaluate(() => films.find(f => f.id === "t1").note)).toBe("edited offline");
  await expect.poll(() => page.evaluate(() => trashAll().map(t => t.id))).toEqual(["t2"]);
  await expect(page.locator("#offPill")).toHaveText(/Offline · \d/); // still waiting to be sent
  expect(s.errors).toEqual([]);
});

test("the posters of your films are there offline, also ones never shown, in any size, and can be drawn with", async ({ page, context }) => {
  const s = await start(page, context, { signedIn: false, films: [savedFilm()], watchlist: [{ k: "harbour nine|2021", name: "Harbour Nine", year: "2021", poster: { path: "/harbour.jpg", tmdbId: 102 }, addedAt: 1 }] });
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.evaluate(() => keepPosters(1));
  const kept = () => page.evaluate(async () => (await (await caches.open("cinecopia-kept")).keys()).map(r => new URL(r.url).pathname).sort());
  await expect.poll(kept).toEqual(["/t/p/w185/harbour.jpg", "/t/p/w185/lantern.jpg"]);
  await s.cut(); await page.reload();
  const draw = (path, cors) => page.evaluate(([path, cors]) => new Promise(res => { const im = new Image(); if (cors) im.crossOrigin = "anonymous"; im.onload = () => res(true); im.onerror = () => res(false); im.src = IMG + path; }), [path, cors]);
  expect(await draw("w185/harbour.jpg", false)).toBe(true);
  expect(await draw("w780/harbour.jpg", false)).toBe(true);
  expect(await page.evaluate(() => halftone("/lantern.jpg"))).toContain("data:image/png");
  expect(await draw("w185/unknown.jpg", false)).toBe(false);
  // a film leaves the list: its poster goes too
  await s.back();
  await page.evaluate(() => { saveWatchlist([]); keepPosters(1); });
  await expect.poll(kept).toEqual(["/t/p/w185/lantern.jpg"]);
  expect(s.errors).toEqual([]);
});

test("offline shows the newest page this device has seen, and a connection that never answers doesn't block the app", async ({ page, context }) => {
  const s = await start(page, context, { signedIn: false, films: [savedFilm()] });
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  expect(await page.evaluate(async () => (await (await caches.open("cinecopia-assets")).keys()).map(r => r.url.split("/").pop()).filter(n => !n.startsWith("css2")).sort()))
    .toEqual(["firebase-app-compat.js", "firebase-auth-compat.js", "firebase-firestore-compat.js", "sample.woff2"]);
  s.net.html = HTML.replace("<title>", "<title>Newer ");
  await page.reload(); await expect(page).toHaveTitle(/^Newer /);
  s.net.slow = true; const t = Date.now();
  await page.reload({ waitUntil: "commit" }); await expect(page).toHaveTitle(/^Newer /, { timeout: 15000 });
  await expect.poll(() => page.evaluate(() => films.length)).toBe(1);
  expect(Date.now() - t).toBeLessThan(12000);
  s.net.slow = false; await s.cut();
  await page.reload(); await expect(page).toHaveTitle(/^Newer /);
  await page.locator("#title").fill("Heat");
  await expect(page.locator("#suggest")).toContainText("You're offline");
  expect(s.errors).toEqual([]);
});

test("without the sync library, offline changes wait in the browser and reach the account once it loads", async ({ page, context }) => {
  const s = await start(page, context, { films: [savedFilm(), savedFilm({ id: "t2", title: "Harbour Nine (2021)", watched: "2026-03-08" })] });
  await expect.poll(() => page.evaluate(async () => (await cloud.col.get({ source: "cache" })).size)).toBe(2);
  await page.waitForTimeout(500); // the sync notes of this account
  await page.evaluate(() => caches.delete("cinecopia-assets"));
  await s.cut(); await page.reload();
  await expect.poll(() => page.evaluate(() => films.length)).toBe(2);
  expect(await page.evaluate(() => !!window.firebase)).toBe(false);
  await page.evaluate(async () => { const { id, ...f } = films.find(x => x.id === "t1"); await filmsCol.doc("t1").set({ ...f, note: "edited without sync", updatedAt: Date.now() }); await filmsCol.doc("t2").delete(); });
  await s.back(); await signedInNow(page);
  await expect.poll(() => page.evaluate(async () => (await cloud.col.get({ source: "cache" })).docs.map(d => d.id + ":" + d.data().note).join())).toBe("t1:edited without sync");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("fs-unsent")), { timeout: 25000 }).toBe(null); // no server here, so it waits its full 15 seconds
  expect(s.errors).toEqual([]);
});
