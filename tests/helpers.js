// Shared set-up: every request that leaves localhost is answered here, so the checks never reach
// TMDB, the news worker, Firebase or any real account. All films and people below are made up.
const base = require("playwright/test");

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

const FILM = {
  id: 101, title: "The Paper Lantern", original_title: "The Paper Lantern", original_language: "en",
  release_date: "2020-03-06", poster_path: "/lantern.jpg", backdrop_path: "/lantern-wide.jpg",
  overview: "A lamp maker follows a light across the bay.", tagline: "Follow the light.", runtime: 112,
  vote_average: 7.4, vote_count: 900, popularity: 50, genre_ids: [18], genres: [{ id: 18, name: "Drama" }],
};
const OTHER = { ...FILM, id: 102, title: "Harbour Nine", original_title: "Harbour Nine", release_date: "2021-09-10", poster_path: "/harbour.jpg" };
// A series of four: two out, one with a date far ahead, one only rumoured (no date). TMDB doesn't send them in order.
const SERIES = { id: 301, name: "The Paper Lantern Collection" };
const PARTS = [
  { ...FILM, id: 104, title: "Lantern Four", release_date: "", poster_path: null },
  { ...FILM, id: 105, title: "Lantern Three", release_date: "2099-05-01", poster_path: "/three.jpg" },
  { ...FILM, id: 103, title: "Lantern Two", release_date: "2022-04-01", poster_path: "/two.jpg" },
  FILM,
];

function details(film) {
  return {
    ...film, belongs_to_collection: film.id === OTHER.id ? null : SERIES, imdb_id: "", external_ids: { imdb_id: "" }, status: "Released", production_countries: [{ iso_3166_1: "US", name: "United States" }],
    credits: {
      cast: [{ id: 201, name: "Ada Example", character: "Mina", order: 0, profile_path: null }],
      crew: [{ id: 202, name: "Bo Sample", job: "Director", department: "Directing", profile_path: null }],
    },
    keywords: { keywords: [] }, videos: { results: [] }, images: { backdrops: [], posters: [], logos: [] },
    recommendations: { results: [OTHER] }, similar: { results: [] }, "watch/providers": { results: {} },
    release_dates: { results: [{ iso_3166_1: "US", release_dates: [{ type: 3, release_date: film.release_date + "T00:00:00.000Z", certification: "PG", note: "" }] }] },
  };
}

function tmdb(path) {
  const list = { page: 1, total_pages: 1, total_results: 2, results: [FILM, OTHER] };
  let m;
  if (path === "/search/movie" || path === "/discover/movie" || path === "/trending/movie/week") return list;
  if ((m = path.match(/^\/movie\/(\d+)$/))) return details([OTHER, ...PARTS].find(f => f.id === +m[1]) || FILM);
  if (path === `/collection/${SERIES.id}`) return { ...SERIES, parts: PARTS };
  if (/^\/movie\/\d+\/recommendations$/.test(path)) return { ...list, results: [OTHER] };
  if (/^\/movie\/\d+\/release_dates$/.test(path)) return details(FILM).release_dates;
  if (/^\/movie\/\d+\/external_ids$/.test(path)) return { imdb_id: "" };
  if (/^\/movie\/\d+\/images$/.test(path)) return { posters: [], backdrops: [], logos: [] };
  if (/^\/movie\/\d+\/videos$/.test(path)) return { results: [] };
  if (path === "/search/person") return { results: [{ id: 202, name: "Bo Sample", known_for_department: "Directing" }] };
  if (/^\/person\/\d+\/movie_credits$/.test(path)) return { cast: [], crew: [] };
  return null;
}

const WORKER = {
  "/news": { results: [{ title: "Harbour Nine gets a sequel", url: "https://example.com/news", source: "Variety", date: "2026-01-02T10:00:00Z", image: "" }] },
  "/lb": { ratings: {} },
  "/mdb": { ratings: {} },
  "/rt": { err: "nomatch" },
  "/imdb": { ratings: {} },
};

// Returns the mocked answer, or null when nothing covers this address (which fails the check).
function answer(url) {
  const json = body => ({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  if (url.hostname === "api.themoviedb.org") { const b = tmdb(url.pathname.replace(/^\/3/, "")); return b && json(b); }
  if (url.hostname.startsWith("cinecopia-news.")) { const b = WORKER[url.pathname]; return b ? json(b) : null; }
  if (url.hostname === "api.mdblist.com" && url.pathname === "/user") return json({ username: "sample" });
  if (url.hostname === "image.tmdb.org") return { status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: PIXEL };
  // no Firebase at all: an empty script leaves the app in its signed-out, on-this-device mode
  if (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) return { status: 200, contentType: "text/javascript", body: "" };
  if (url.hostname === "fonts.googleapis.com") return { status: 200, contentType: "text/css", body: "" };
  if (url.hostname === "query.wikidata.org") return json({ results: { bindings: [] } });
  return null;
}

// `page` with the network mocked. After each check it fails on any page error, console error or unmocked request.
const test = base.test.extend({
  page: async ({ page, context }, use) => {
    const problems = [];
    page.on("pageerror", e => problems.push("page error: " + (e.stack || e.message)));
    page.on("console", m => { if (m.type() === "error") problems.push(`console error: ${m.text()} (${m.location().url})`); });
    await context.route(u => u.hostname !== "localhost", route => {
      const url = new URL(route.request().url());
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
      const a = answer(url);
      if (a) return route.fulfill(a);
      problems.push(`request with no mock: ${url.origin}${url.pathname}`); // no query string: it can hold a key
      return route.abort();
    });
    await use(page);
    base.expect(problems, "page errors, console errors or unmocked requests").toEqual([]);
  },
});

// Opens the app with these films already in this device's diary, and the first-visit welcome already seen.
async function openApp(page, films = []) {
  await page.addInitScript(list => {
    if (localStorage.getItem("fs-welcomed")) return; // a reload keeps what the check has saved since
    localStorage.setItem("fs-welcomed", "1");
    localStorage.setItem("fs-films", JSON.stringify(list));
    if (!localStorage.getItem("fs-hol")) localStorage.setItem("fs-hol", "0"); // no holiday show over the other checks, whatever day they run
  }, films);
  await page.goto("/index.html");
  await base.expect(page.locator("nav.tabs")).toBeVisible();
}

// A saved film, in the shape the app stores.
function savedFilm(over = {}) {
  return {
    id: "t1", system: "scale", depth: "full", title: "The Paper Lantern (2020)", watched: "2026-03-05",
    marks: Array(20).fill(0.5), total: 10, stars: 5, emo: 4, emoL: { n: "Got me", p: 4, fx: 0.5, m: "strong" }, feel: "awe",
    note: "", gut: null, liked: false, poster: { path: "/lantern.jpg", tmdbId: 101 }, rewatchOf: null, rewatch: false,
    with: null, where: null, createdAt: 1772700000000, updatedAt: 1772700000000, ...over,
  };
}

module.exports = { answer, test, expect: base.expect, openApp, savedFilm };
