// Cinecopia news relay: a tiny Cloudflare Worker that reads film sites' RSS feeds for Cinecopia's Discover tab.
// Browsers can't read these feeds directly (no CORS), so this does it. No keys needed. Only cinecopia.github.io may use it.
//
// Set up once: Cloudflare -> Workers -> Create -> name it "cinecopia-news" -> paste this file -> Deploy.
// For self-updating (optional, then you never paste code again):
//   CF_TOKEN    Secret: a Cloudflare API token made from the "Edit Cloudflare Workers" template (the Hitbox one works too)
//   CF_ACCOUNT  Text: your Cloudflare account ID
// Every change to this file must bump WORKER_VERSION (and NEWS_WANT in index.html).
const WORKER_VERSION = "2026.12.20.1";
const CODE_URL = "https://cinecopia.github.io/worker/cinecopia-news-worker.js";
//
// Routes (all GET):
//   /news        film headlines from Variety, Deadline, IndieWire, The Hollywood Reporter, /Film and Collider, newest first
//   /lb?ids=603,27205   Letterboxd average ratings (out of 5) for up to 20 TMDB ids
//   /rt?t=The%20Matrix&y=1999   Rotten Tomatoes critics' score (Tomatometer %) for one film, found through RT's search
//   /imdb?ids=tt0133093,tt1375666   IMDb ratings (out of 10) and vote counts for up to 25 IMDb ids
//   /lbpop       Letterboxd's "Popular this week" (a rolling 7 days): up to 20 films with their TMDB ids, most popular first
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

/* Letterboxd's popular-this-week list. The list page gives film slugs in order; each film's page names its TMDB id.
   Only slugs and the TMDB id are read, so small redesigns of the list page don't break it. */
const LB_UA = { "User-Agent": "Mozilla/5.0 (compatible; Cinecopia/1.0; +https://cinecopia.github.io)" };
function lbSlugs(x) {
  const out = [], seen = new Set(), re = /data-(?:film|item|target)-slug="([a-z0-9-]+)"|data-(?:target|film|item)-link="\/film\/([a-z0-9-]+)\/"|href="\/film\/([a-z0-9-]+)\/"/g;
  let m; while ((m = re.exec(x))) { const s = m[1] || m[2] || m[3]; if (s && !seen.has(s)) { seen.add(s); out.push(s); } }
  return out;
}
async function lbFilm(slug) {
  try {
    const r = await fetch("https://letterboxd.com/film/" + slug + "/", { headers: LB_UA, cf: { cacheEverything: true, cacheTtl: 7 * 86400 } });
    if (!r.ok) return null;
    const x = await r.text();
    const id = (x.match(/data-tmdb-id="(\d+)"/) || x.match(/themoviedb\.org\/movie\/(\d+)/) || [])[1];
    const t = (x.match(/<meta property="og:title" content="([^"]+)"/) || [])[1];
    return id ? { slug, tmdb: +id, name: t ? ent(t) : "" } : null;
  } catch (e) { return null; }
}
async function lbPop() {
  let slugs = [];
  for (const u of ["https://letterboxd.com/films/ajax/popular/this/week/", "https://letterboxd.com/films/popular/this/week/"]) {
    try { const r = await fetch(u, { headers: LB_UA, cf: { cacheEverything: true, cacheTtl: 6 * 3600 } }); if (r.ok) slugs = lbSlugs(await r.text()); } catch (e) {}
    if (slugs.length >= 8) break;
  }
  slugs = slugs.slice(0, 20);
  if (!slugs.length) throw Object.assign(new Error("Couldn't read Letterboxd's list"), { status: 502 });
  const films = [];
  for (let i = 0; i < slugs.length; i += 5) films.push(...await Promise.all(slugs.slice(i, i + 5).map(lbFilm)));
  return { films: films.filter(Boolean) };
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

async function handle(url, env) {
  const p = url.pathname.replace(/\/+$/, "");
  if (p === "/news") return news();
  if (p === "/lb") return lb(url);
  if (p === "/rt") return rt(url);
  if (p === "/imdb") return imdb(url);
  if (p === "/lbpop") return lbPop();
  if (p === "/version") return { version: WORKER_VERSION, selfUpdate: !!(env.CF_TOKEN && env.CF_ACCOUNT) };
  if (p === "/selfupdate") return selfUpdate(env);
  if (p === "" || p === "/") return { ok: true, service: "cinecopia-news", version: WORKER_VERSION };
  throw Object.assign(new Error("Unknown route"), { status: 404 });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), origin = request.headers.get("Origin") || "";
    const allow = ORIGINS.includes(origin) ? origin : ORIGINS[0];
    const cors = { "Access-Control-Allow-Origin": allow, "Access-Control-Allow-Methods": "GET, OPTIONS", "Vary": "Origin" };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (origin && !ORIGINS.includes(origin)) return new Response(JSON.stringify({ error: "Not allowed" }), { status: 403, headers: { ...cors, "Content-Type": "application/json" } });
    try {
      const body = await handle(url, env);
      const p = url.pathname.replace(/\/+$/, ""), age = p === "/news" ? 900 : p === "/lb" || p === "/rt" || p === "/imdb" ? 43200 : p === "/lbpop" ? 21600 : 0; /* news goes stale fast */
      return new Response(JSON.stringify(body), { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=" + age } });
    } catch (e) {
      return new Response(JSON.stringify({ error: e.message || "Failed" }), { status: e.status || 502, headers: { ...cors, "Content-Type": "application/json" } });
    }
  }
};
