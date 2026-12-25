// Cinecopia news relay: a tiny Cloudflare Worker that reads film sites' RSS feeds for Cinecopia's Discover tab.
// Browsers can't read these feeds directly (no CORS), so this does it. No keys needed. Only cinecopia.github.io may use it.
//
// Set up once: Cloudflare -> Workers -> Create -> name it "cinecopia-news" -> paste this file -> Deploy.
// For self-updating (optional, then you never paste code again):
//   CF_TOKEN    Secret: a Cloudflare API token made from the "Edit Cloudflare Workers" template (the Hitbox one works too)
//   CF_ACCOUNT  Text: your Cloudflare account ID
// Every change to this file must bump WORKER_VERSION (and NEWS_WANT in index.html).
const WORKER_VERSION = "2026.12.25.2";
const CODE_URL = "https://cinecopia.github.io/worker/cinecopia-news-worker.js";
//
// Routes (all GET, except /mdb):
//   /news        film headlines from Variety, Deadline, IndieWire, The Hollywood Reporter, /Film and Collider, newest first
//   /lb?ids=603,27205   Letterboxd average ratings (out of 5) for up to 20 TMDB ids
//   /rt?t=The%20Matrix&y=1999   Rotten Tomatoes critics' score (Tomatometer %) for one film, found through RT's search
//   /imdb?ids=tt0133093,tt1375666   IMDb ratings (out of 10) and vote counts for up to 25 IMDb ids
//   /mdb         POST {"key":"<the person's own MDBList key>","ids":["603"]}: Letterboxd ratings from MDBList for up to 50 TMDB ids. The key is only passed on, never kept
//   /version     this worker's version
//   /selfupdate  install a newer version of this file from cinecopia.github.io

const ORIGINS = ["https://cinecopia.github.io", "http://localhost:8765"];

const FEEDS = [
  ["Variety", "https://variety.com/v/film/feed/"],
  ["Deadline", "https://deadline.com/v/film/feed/"],
  ["IndieWire", "https://www.indiewire.com/c/film/feed/"],
  ["The Hollywood Reporter", "https://www.hollywoodreporter.com/c/movies/feed/"],
  ["/Film", "https://www.slashfilm.com/feed/"],
  ["Collider", "https://collider.com/feed/"]
];
const ent = s => String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(n)).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
const tag = (x, n) => { const m = x.match(new RegExp("<" + n + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + n + ">", "i")); return m ? ent(m[1]).trim() : ""; };
const text = s => ent(String(s || "").replace(/<[^>]+>/g, " ")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
async function feed(name, u) {
  try {
    const r = await fetch(u, { headers: { "User-Agent": "Cinecopia news (cinecopia.github.io)" }, cf: { cacheEverything: true, cacheTtl: 1200 } });
    if (!r.ok) return [];
    const x = await r.text();
    return (x.match(/<item[\s>][\s\S]*?<\/item>/gi) || []).slice(0, 30).map(it => {
      const imgM = it.match(/<media:(?:content|thumbnail)[^>]*url="([^"]+)"/i) || it.match(/<enclosure[^>]*url="([^"]+)"[^>]*type="image/i) || it.match(/<img[^>]*src="([^"]+)"/i) || ent(it).match(/<img[^>]*src="([^"]+)"/i);
      const d = Date.parse(tag(it, "pubDate") || tag(it, "dc:date"));
      return { source: name, title: text(tag(it, "title")), url: tag(it, "link") || ((it.match(/<guid[^>]*>([^<]+)</i) || [])[1] || ""),
        date: isNaN(d) ? 0 : d, img: imgM ? ent(imgM[1]) : "", summary: text(tag(it, "description")).slice(0, 280) };
    }).filter(n => n.title && /^https?:/.test(n.url) && (!n.img || /^https:/.test(n.img)));
  } catch (e) { return []; }
}
async function news() {
  const lists = await Promise.all(FEEDS.map(f => feed(f[0], f[1])));
  const seen = new Set(), all = [];
  lists.flat().sort((a, b) => b.date - a.date).forEach(n => { const k = n.url.split("?")[0]; if (!seen.has(k)) { seen.add(k); all.push(n); } });
  return { results: all.slice(0, 200), at: Date.now() };
}

/* Letterboxd ratings: each film's page (letterboxd.com/tmdb/<id>/ leads to it) carries its average rating */
async function lbOne(id) {
  try {
    const r = await fetch("https://letterboxd.com/tmdb/" + id + "/", { headers: { "User-Agent": "Mozilla/5.0 (compatible; Cinecopia/1.0; +https://cinecopia.github.io)" }, redirect: "follow", cf: { cacheEverything: true, cacheTtl: 86400 } });
    if (r.status === 404) return { r: null };
    if (!r.ok) return { err: r.status };
    const x = await r.text();
    const ld = x.match(/"aggregateRating"\s*:\s*\{[^}]*\}/);
    if (ld) { const v = ld[0].match(/"ratingValue"\s*:\s*"?([\d.]+)/), n = ld[0].match(/"ratingCount"\s*:\s*"?(\d+)/); if (v) return { r: Math.round(parseFloat(v[1]) * 100) / 100, n: n ? +n[1] : 0 }; }
    const tw = x.match(/name="twitter:data2" content="([\d.]+) out of 5"/);
    if (tw) return { r: parseFloat(tw[1]), n: 0 };
    return /letterboxd/i.test(x) && /film-poster|"@type"\s*:\s*"Movie"/.test(x) ? { r: null } : { err: "page" };
  } catch (e) { return { err: "fetch" }; }
}
async function lb(url) {
  const ids = (url.searchParams.get("ids") || "").split(",").filter(x => /^\d+$/.test(x)).slice(0, 20), out = {};
  for (let i = 0; i < ids.length; i += 5) { const part = ids.slice(i, i + 5), got = await Promise.all(part.map(lbOne)); part.forEach((id, k) => { out[id] = got[k]; }); }
  return { ratings: out };
}

/* MDBList: passes a person's request on with their own key, and keeps only the Letterboxd rating of each film.
   score is out of 100 everywhere; value is out of 10 in a batch like this one */
async function mdb(request) {
  const fail = (status, error, from) => { throw Object.assign(new Error(error), { status, from }); };
  if (request.method !== "POST") fail(405, "Use POST");
  const q = await request.json().catch(() => null) || {}, key = typeof q.key === "string" ? q.key.trim() : "";
  const ids = [...new Set((Array.isArray(q.ids) ? q.ids : []).map(String).filter(x => /^\d+$/.test(x)))].slice(0, 50);
  if (!key || !ids.length) fail(400, "Key or films missing");
  const r = await fetch("https://api.mdblist.com/tmdb/movie/?apikey=" + encodeURIComponent(key), { method: "POST", headers: { "Content-Type": "application/json", "Accept": "application/json", "User-Agent": "Cinecopia/1.0 (+https://cinecopia.github.io)" }, body: JSON.stringify({ ids: ids.map(Number) }) })
    .catch(() => fail(502, "MDBList can't be reached"));
  const j = await r.json().catch(() => null);
  if (!r.ok) fail(r.status, "MDBList says: " + String((j && (j.error || j.detail)) || "no reason given").slice(0, 160), "mdblist");
  if (!Array.isArray(j)) fail(502, "MDBList's answer isn't a list of films");
  const out = {}; ids.forEach(id => { out[id] = { r: null }; }); let known = 0;
  j.forEach(x => {
    if (!x || typeof x !== "object") return;
    const id = String(x.tmdbid || x.tmdb_id || (x.ids && x.ids.tmdb) || x.id || ""); if (!out[id]) return; known++;
    const l = Array.isArray(x.ratings) && x.ratings.find(y => y && y.source === "letterboxd"), v = l ? (l.score > 0 ? l.score / 20 : l.value > 0 ? l.value / 2 : 0) : 0;
    if (v) out[id] = { r: Math.round(v * 100) / 100, n: +l.votes || 0 };
  });
  if (j.length && !known) fail(502, "MDBList's answer has no film IDs Cinecopia knows (fields: " + Object.keys(j[0] || {}).slice(0, 12).join(" ") + ")");
  return { ratings: out };
}

/* Rotten Tomatoes: its search page lists films with their year and Tomatometer, so the film is matched by title and year */
const rtNorm = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ").replace(/^(the|a|an) /, "").replace(/[^a-z0-9]+/g, "");
async function rt(url) {
  const t = String(url.searchParams.get("t") || "").slice(0, 120), y = +(url.searchParams.get("y") || 0);
  if (!t) return { err: "nomatch" };
  try {
    const r = await fetch("https://www.rottentomatoes.com/search?search=" + encodeURIComponent(t), { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "Accept": "text/html" }, cf: { cacheEverything: true, cacheTtl: 86400 } });
    if (!r.ok) return { err: r.status };
    const x = await r.text(), sec = (x.match(/<search-page-result[^>]*type="movie"[\s\S]*?<\/search-page-result>/i) || [x])[0];
    const rows = (sec.match(/<search-page-media-row[\s\S]*?<\/search-page-media-row>/gi) || []).map(row => {
      const a = (row.match(/<search-page-media-row([^>]*)>/i) || [])[1] || "", at = n => (a.match(new RegExp(n + '="([^"]*)"', "i")) || [])[1] || "";
      const link = row.match(/<a[^>]*href="(https:\/\/www\.rottentomatoes\.com\/m\/[^"]+)"[^>]*slot="title"[^>]*>([\s\S]*?)<\/a>/i) || row.match(/<a[^>]*href="(https:\/\/www\.rottentomatoes\.com\/m\/[^"]+)"[^>]*>\s*([^<]{2,})<\/a>/i);
      return { y: +(at("release-year") || at("releaseyear")) || 0, v: at("tomatometer-score") || at("tomatometerscore"), url: link ? link[1] : "", name: link ? text(link[2]) : "" };
    }).filter(m => m.url);
    if (!rows.length) return /search-page/i.test(x) ? { err: "nomatch" } : { err: "page" };
    const want = rtNorm(t);
    const hit = rows.find(m => rtNorm(m.name) === want && (!y || !m.y || Math.abs(m.y - y) <= 1)) || rows.find(m => y && m.y === y && rtNorm(m.name).indexOf(want) >= 0);
    if (!hit) return { err: "nomatch" };
    return { v: /^\d+$/.test(hit.v) ? +hit.v : null, url: hit.url };
  } catch (e) { return { err: "fetch" }; }
}

/* IMDb: ratings from the GraphQL service IMDb's own site uses; each title page's rating data as a fallback */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
async function imdbPage(id) {
  try {
    const r = await fetch("https://www.imdb.com/title/" + id + "/", { headers: { "User-Agent": UA, "Accept": "text/html", "Accept-Language": "en-US" }, cf: { cacheEverything: true, cacheTtl: 86400 } });
    if (!r.ok) return { err: r.status };
    const x = await r.text(), m = x.match(/"aggregateRating"\s*:\s*\{[^}]*\}/);
    if (!m) return /imdb/i.test(x) && /"@type"\s*:\s*"(Movie|TVSeries)"/.test(x) ? { v: null } : { err: "page" };
    const v = m[0].match(/"ratingValue"\s*:\s*"?([\d.]+)/), n = m[0].match(/"ratingCount"\s*:\s*"?(\d+)/);
    return { v: v ? +v[1] : null, n: n ? +n[1] : 0 };
  } catch (e) { return { err: "fetch" }; }
}
async function imdb(url) {
  const ids = (url.searchParams.get("ids") || "").split(",").filter(x => /^tt\d{5,10}$/.test(x)).slice(0, 25), out = {};
  if (!ids.length) return { ratings: out };
  try {
    const query = "query{titles(ids:[" + ids.map(i => JSON.stringify(i)).join(",") + "]){id ratingsSummary{aggregateRating voteCount}}}";
    const r = await fetch("https://caching.graphql.imdb.com/", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": UA, "x-imdb-client-name": "imdb-web-next" }, body: JSON.stringify({ query }) });
    if (r.ok) {
      const j = await r.json(), list = (j.data && j.data.titles) || [];
      if (list.length) { list.forEach(t => { if (t && t.id) { const s = t.ratingsSummary || {}; out[t.id] = { v: s.aggregateRating || null, n: s.voteCount || 0 }; } }); ids.forEach(i => { if (!out[i]) out[i] = { v: null }; }); return { ratings: out }; }
    }
  } catch (e) {}
  for (let i = 0; i < ids.length; i += 5) { const part = ids.slice(i, i + 5), got = await Promise.all(part.map(imdbPage)); part.forEach((id, k) => { out[id] = got[k]; }); }
  return { ratings: out };
}

/* Self-update: fetch this file from Cinecopia's GitHub site and, when it's newer, deploy it over itself through the Cloudflare API.
   Only ever installs code from CODE_URL. Secrets and settings are kept. */
let lastUpd = 0;
const verNum = v => String(v || "0").split(".").map(Number);
const newer = (a, b) => { const x = verNum(a), y = verNum(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function selfUpdate(env) {
  if (!env.CF_TOKEN || !env.CF_ACCOUNT) return { updated: false, version: WORKER_VERSION, reason: "not set up" };
  if (Date.now() - lastUpd < 60000) return { updated: false, version: WORKER_VERSION, reason: "checked just now" };
  lastUpd = Date.now();
  const r = await fetch(CODE_URL + "?t=" + Date.now(), { cf: { cacheTtl: 0 } });
  if (!r.ok) return { updated: false, version: WORKER_VERSION, reason: "couldn't fetch the new code" };
  const code = await r.text(), m = code.match(/const WORKER_VERSION = "([\d.]+)"/);
  if (!m || !newer(m[1], WORKER_VERSION)) return { updated: false, version: WORKER_VERSION, latest: m ? m[1] : "" };
  if (!/export default/.test(code) || !/async function handle/.test(code)) return { updated: false, version: WORKER_VERSION, reason: "the new code looks wrong" };
  const name = env.SCRIPT_NAME || "cinecopia-news", form = new FormData();
  form.append("metadata", new Blob([JSON.stringify({ main_module: "worker.js", compatibility_date: "2024-09-23", keep_bindings: ["secret_text", "plain_text", "kv_namespace", "json"] })], { type: "application/json" }));
  form.append("worker.js", new Blob([code], { type: "application/javascript+module" }), "worker.js");
  const up = await fetch("https://api.cloudflare.com/client/v4/accounts/" + env.CF_ACCOUNT + "/workers/scripts/" + name, { method: "PUT", headers: { Authorization: "Bearer " + env.CF_TOKEN }, body: form });
  const j = await up.json().catch(() => ({}));
  if (!j.success) return { updated: false, version: WORKER_VERSION, reason: "Cloudflare refused: " + ((j.errors || [])[0] || {}).message };
  return { updated: true, from: WORKER_VERSION, to: m[1] };
}

async function handle(url, env, request) {
  const p = url.pathname.replace(/\/+$/, "");
  if (p === "/news") return news();
  if (p === "/lb") return lb(url);
  if (p === "/mdb") return mdb(request);
  if (p === "/rt") return rt(url);
  if (p === "/imdb") return imdb(url);
  if (p === "/version") return { version: WORKER_VERSION, selfUpdate: !!(env.CF_TOKEN && env.CF_ACCOUNT) };
  if (p === "/selfupdate") return selfUpdate(env);
  if (p === "" || p === "/") return { ok: true, service: "cinecopia-news", version: WORKER_VERSION };
  throw Object.assign(new Error("Unknown route"), { status: 404 });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), origin = request.headers.get("Origin") || "";
    const allow = ORIGINS.includes(origin) ? origin : ORIGINS[0];
    const cors = { "Access-Control-Allow-Origin": allow, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Vary": "Origin" };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (origin && !ORIGINS.includes(origin)) return new Response(JSON.stringify({ error: "Not allowed" }), { status: 403, headers: { ...cors, "Content-Type": "application/json" } });
    try {
      const body = await handle(url, env, request);
      const p = url.pathname.replace(/\/+$/, ""), age = p === "/news" ? 900 : p === "/lb" || p === "/rt" || p === "/imdb" ? 43200 : 0; /* news goes stale fast */
      return new Response(JSON.stringify(body), { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": age ? "public, max-age=" + age : "no-store" } });
    } catch (e) {
      return new Response(JSON.stringify({ error: e.message || "Failed", from: e.from }), { status: e.status || 502, headers: { ...cors, "Content-Type": "application/json" } });
    }
  }
};
