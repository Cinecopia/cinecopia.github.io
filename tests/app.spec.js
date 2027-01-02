const { test, expect, openApp, savedFilm } = require("./helpers");

const DIARY = [
  savedFilm(),
  savedFilm({ id: "t2", title: "Harbour Nine (2021)", watched: "2026-03-08", marks: Array(20).fill(0.25), total: 5, stars: 2.5, emo: 3,
    emoL: { n: "Invested", p: 3, fx: 0, m: "mild" }, poster: { path: "/harbour.jpg", tmdbId: 102 } }),
];
const tabs = page => page.locator("nav.tabs");

test.describe("every tab opens without errors", () => {
  for (const [name, films] of [["an empty diary", []], ["films in the diary", DIARY]]) {
    test(`with ${name}`, async ({ page }) => {
      await openApp(page, films);
      for (const v of ["diary", "taste", "discover", "friends", "scale"]) {
        await tabs(page).locator(`[data-view="${v}"]`).click();
        const view = page.locator(v === "scale" ? "#view-rate" : `#view-${v}`);
        await expect(view).toBeVisible();
        await expect(page.locator(".view:visible")).toHaveCount(1);
        await expect(tabs(page).locator(`[data-view="${v}"]`)).toHaveAttribute("aria-selected", "true");
        for (const s of await view.locator(".utabs button:visible").all()) await s.click();
        await page.waitForLoadState("networkidle");
      }
      await page.locator("#tab-settings").click();
      await expect(page.locator("#view-settings")).toBeVisible();
    });
  }
});

/* ---------- Rating ---------- */
// mark = the button in each half's row: 0 Miss, 1 Partly, 2 Hit
async function rate(page, markOf, pull) {
  for (let i = 0; i < 20; i++) await page.locator(`#scale-c${i}-${markOf(i)}`).click();
  await page.locator("#emoSeg").getByRole("radio", { name: pull }).click();
}
const MISS = () => 0, PARTLY = () => 1, HIT = () => 2;
const NEARLY = i => (i < 4 ? 1 : 2); // 9 of 10 points: 4.5 stars from the elements

test.describe("a film gets the right stars", () => {
  const cases = [
    ["all Hit, Got me", HIT, "Got me", "5"],
    ["all Hit, Invested: capped", HIT, "Invested", "4.5"],
    ["all Hit, Untouched", HIT, "Untouched", "4.5"],
    ["4.5 from the elements, Got me", NEARLY, "Got me", "5"],
    ["4.5 from the elements, Invested", NEARLY, "Invested", "4.5"],
    ["4.5 from the elements, Untouched", NEARLY, "Untouched", "4"],
    ["all Partly, Got me", PARTLY, "Got me", "3"],
    ["all Partly, Invested", PARTLY, "Invested", "2.5"],
    ["all Partly, Untouched", PARTLY, "Untouched", "2"],
    ["all Miss, Untouched: never below 0", MISS, "Untouched", "0"],
  ];
  for (const [name, marks, pull, stars] of cases) {
    test(`${name} = ${stars}★`, async ({ page }) => {
      await openApp(page);
      await rate(page, marks, pull);
      await expect(page.locator("#score")).toHaveText(`${stars}/5`);
    });
  }
});

test("a rated film is saved and shows in the diary", async ({ page }) => {
  await openApp(page);
  await page.locator("#title").fill("The Paper Lantern");
  await page.locator("#suggest").getByRole("option", { name: "The Paper Lantern" }).click();
  await expect(page.locator("#title")).toHaveValue("The Paper Lantern (2020)");
  await page.locator("#watched").fill("2026-03-05");
  await rate(page, HIT, "Invested");
  await page.locator("#save").click();
  await page.locator(".printov").getByRole("button", { name: "Done" }).click();

  const check = async () => {
    await expect(page.locator("#view-diary")).toBeVisible();
    const entry = page.locator("#list .entry");
    await expect(entry).toHaveCount(1);
    await expect(entry.locator("h3")).toContainText("The Paper Lantern");
    await expect(entry.getByLabel("Rated 4.5 out of 5")).toBeVisible();
  };
  await check();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("fs-films")));
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ title: "The Paper Lantern (2020)", watched: "2026-03-05", depth: "full", total: 10, stars: 4.5, emo: 3, poster: { path: "/lantern.jpg", tmdbId: 101 } });

  await page.reload(); // still there next time
  await tabs(page).locator('[data-view="diary"]').click();
  await check();
});

/* ---------- Guess your stars ---------- */
// six rated films by Bo Sample, all in this device's film details, and none of them The Paper Lantern (101)
const LIKED = Array.from({ length: 6 }, (_, i) => savedFilm({ id: "g" + i, title: `Made Up ${i} (201${i})`, stars: i < 4 ? 4.5 : 1.5, emo: null, emoL: null, poster: { path: `/m${i}.jpg`, tmdbId: 300 + i } }));
async function withDetails(page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("fs-tmdb-meta")) return;
    const byId = {};
    for (let i = 0; i < 6; i++) byId[300 + i] = { ver: 6, v: 6.8, vc: 900, g: [i < 4 ? "Drama" : "Horror"], y: "201" + i, d: [i < 4 ? "Bo Sample" : "Cy Other"], a: [], ca: [], k: [], c: [], mu: [], dp: [], ol: "en", o: {}, oc: false, i: "", t: "", r: 100, p: `/m${i}.jpg` };
    localStorage.setItem("fs-tmdb-meta", JSON.stringify({ byId, byTitle: {}, fx: 4 }));
  });
}
async function pickLantern(page) {
  await page.locator("#title").fill("The Paper Lantern");
  await page.locator("#suggest").getByRole("option", { name: "The Paper Lantern" }).click();
}

test("the guess stays hidden until saving, then shows how close it was, and Taste keeps the record", async ({ page }) => {
  await withDetails(page);
  await openApp(page, LIKED);
  await pickLantern(page);
  await rate(page, PARTLY, "Invested"); // 2.5 stars
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#view-rate")).not.toContainText(/guess/i);
  await page.locator("#save").click();
  await expect(page.locator(".printov .guess")).toContainText("you gave it 2.5★");
  await expect(page.locator(".printov .guess")).toContainText("Bo Sample");
  const guess = parseFloat((await page.locator(".printov .guess").innerText()).match(/guessed ([\d.]+)★/)[1]);
  expect(guess).toBeGreaterThanOrEqual(4); // a drama by the director this diary likes best
  await page.locator(".printov").getByRole("button", { name: "Done" }).click();

  const read = () => page.evaluate(() => ({ films: JSON.parse(localStorage.getItem("fs-films")), g: JSON.parse(localStorage.getItem("fs-guesses")) }));
  const { films, g } = await read(), film = films.find(f => f.title.startsWith("The Paper Lantern"));
  expect(g).toEqual({ [film.id]: guess });
  expect(Object.keys(film).filter(k => /guess/i.test(k))).toEqual([]); // the saved film keeps its shape

  await page.reload();
  await tabs(page).locator('[data-view="taste"]').click();
  await expect(page.locator("#guessLine")).toContainText(`Over 1 film, the guess was ${(guess - 2.5).toFixed(1)}★ off`);
  await expect(page.locator("#guessList .trow")).toHaveCount(1);

  await tabs(page).locator('[data-view="scale"]').click(); // rated now, so nothing left to guess
  await pickLantern(page);
  await expect(page.locator("#poster img")).toBeVisible();
  await rate(page, HIT, "Got me");
  await page.locator("#save").click();
  await expect(page.locator(".printov .ticket")).toBeVisible();
  await expect(page.locator(".printov .guess")).toHaveCount(0);
});

test("with too few rated films there is no guess", async ({ page }) => {
  await withDetails(page);
  await openApp(page, LIKED.slice(0, 3));
  await pickLantern(page);
  await rate(page, PARTLY, "Invested");
  await page.locator("#save").click();
  await expect(page.locator(".printov .ticket")).toBeVisible();
  await expect(page.locator(".printov .guess")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("fs-guesses"))).toBeNull();
});

/* ---------- Spin the wheel ---------- */
const WATCHLIST = [
  { k: "short drama|1975", name: "Short Drama", year: "1975", addedAt: 1, g: ["Drama"], r: 95, ol: "en", v: 8.4 },
  { k: "long drama|1994", name: "Long Drama", year: "1994", addedAt: 2, g: ["Drama"], r: 160, ol: "fr", v: 7.2 },
  { k: "short comedy|1996", name: "Short Comedy", year: "1996", addedAt: 3, g: ["Comedy"], r: 100, ol: "en", v: 5 },
  { k: "mid comedy|2024", name: "Mid Comedy", year: "2024", addedAt: 4, g: ["Comedy"], r: 120, ol: "en", v: 6.4 },
];
async function openWatchlist(page, filters = {}) {
  await page.addInitScript(([list, f]) => {
    if (localStorage.getItem("fs-watchlist")) return;
    const byId = {}; list.forEach((w, i) => { byId[501 + i] = { ver: 5, at: Date.now(), g: w.g, d: [], a: [], k: [], c: [], y: +w.year, r: w.r, ol: w.ol, v: w.v, vc: 500, p: "/lantern.jpg" }; });
    localStorage.setItem("fs-tmdb-meta", JSON.stringify({ byId, byTitle: {} }));
    localStorage.setItem("fs-watchlist", JSON.stringify(list.map((w, i) => ({ k: w.k, name: w.name, year: w.year, addedAt: w.addedAt, poster: { path: "/lantern.jpg", tmdbId: 501 + i } }))));
    localStorage.setItem("fs-wlf", JSON.stringify(f));
  }, [WATCHLIST, filters]);
  await openApp(page);
  await tabs(page).locator('[data-view="discover"]').click();
  await page.locator("#view-discover .utabs").getByRole("button", { name: /Watchlist/ }).or(page.locator("#view-discover .utabs").getByRole("tab", { name: /Watchlist/ })).click();
  await expect(page.locator("#wlSpin")).toBeVisible();
}
const slices = async page => (await page.locator("#whWheel text").allTextContents()).sort();
async function pick(page, key, choice) {
  await page.locator(`#whFilt [data-dkey="wh-${key}"]`).click();
  await page.locator("#dvMenu").getByRole("menuitemradio", { name: choice }).click();
}

test("each watchlist filter narrows the wheel", async ({ page }) => {
  await openWatchlist(page);
  await page.locator("#wlSpin").click();
  await expect(page.locator("#whWheel text")).toHaveCount(4);
  const cases = [
    ["genre", /^Drama/, ["Long Drama", "Short Drama"]],
    ["dec", /^1990s/, ["Long Drama", "Short Comedy"]],
    ["dec", "Before 1980", ["Short Drama"]],
    ["len", "Up to 2h 15m", ["Mid Comedy", "Short Comedy", "Short Drama"]],
    ["len", /^Epic/, ["Long Drama"]],
    ["lang", /^French/, ["Long Drama"]],
    ["lb", "3.5★ and up", ["Long Drama", "Short Drama"]],
  ];
  for (const [key, choice, left] of cases) {
    await pick(page, key, choice);
    expect(await slices(page), `${key}: ${choice}`).toEqual(left);
    await expect(page.locator("#whFilt .wlfn")).toHaveText(`${left.length} of 4`);
    await page.locator("#whFilt .chipclear").click();
    await expect(page.locator("#whWheel text")).toHaveCount(4);
  }
  await pick(page, "out", "Not out yet");
  await expect(page.locator("#whWheel")).toContainText("No films match");
  await expect(page.locator("#whSpin")).toBeDisabled();
});

test("the wheel starts from the watchlist's filters and leaves them alone", async ({ page }) => {
  await openWatchlist(page, { genre: "Drama" });
  await page.locator("#wlSpin").click();
  expect(await slices(page)).toEqual(["Long Drama", "Short Drama"]);
  await pick(page, "len", "Under 1h 45m");
  expect(await slices(page)).toEqual(["Short Drama"]);

  await page.locator('#whFilt [data-dkey="wh-genre"]').click(); // Esc closes the menu first, then the wheel
  await page.keyboard.press("Escape");
  await expect(page.locator("#dvMenu")).toHaveCount(0);
  await expect(page.locator("#wheelOv")).toBeVisible();

  await page.locator("#whSpin").click();
  await expect(page.locator("#whRes")).toContainText("Short Drama (1975)");
  await page.keyboard.press("Escape");
  await expect(page.locator("#wheelOv")).toBeHidden();
  await expect(page.locator("#wlFilt .dvpill.on")).toHaveText(["Drama"]);
  await expect(page.locator("#wlFilt .wlfn")).toHaveText("2 of 4");
});

/* ---------- Backup reminder ---------- */
const DAY = 864e5;
async function openWithBackup(page, { made, films = DIARY } = {}) {
  if (made) await page.addInitScript(t => { if (!localStorage.getItem("fs-backup-at")) localStorage.setItem("fs-backup-at", t); }, String(made));
  await openApp(page, films);
  await page.waitForLoadState("networkidle");
  await tabs(page).locator('[data-view="diary"]').click();
  await expect(page.locator("#diaryCount")).toHaveText(films.length ? String(films.length) : "");
  return page.locator("#backupNudge");
}
test("the backup reminder shows after 30 days and a new backup clears it", async ({ page }) => {
  const nudge = await openWithBackup(page, { made: Date.now() - 31 * DAY });
  await expect(nudge).toContainText("Your last backup file is from");
  const file = page.waitForEvent("download");
  await nudge.getByRole("button", { name: "Download backup" }).click();
  expect((await file).suggestedFilename()).toMatch(/^cinecopia-backup-\d{4}-\d\d-\d\d\.json$/);
  await expect(nudge).toBeHidden();
  await page.reload();
  await page.waitForLoadState("networkidle");
  await tabs(page).locator('[data-view="diary"]').click();
  await expect(page.locator("#list .entry")).not.toHaveCount(0);
  await expect(nudge).toBeHidden();
});
test("Later hides the backup reminder for a week", async ({ page }) => {
  const nudge = await openWithBackup(page, { made: Date.now() - 40 * DAY });
  await nudge.getByRole("button", { name: "Later" }).click();
  await expect(nudge).toBeHidden();
  const paintAfter = days => page.evaluate(ms => { const real = Date.now; Date.now = () => real() + ms; paintBackupNudge(); Date.now = real; }, days * DAY);
  await paintAfter(6);
  await expect(nudge).toBeHidden();
  await paintAfter(8);
  await expect(nudge).toBeVisible();
});
test("with no backup on record, the reminder waits until the diary is 30 days old", async ({ page }) => {
  const nudge = await openWithBackup(page, { films: [savedFilm({ createdAt: Date.now() - 31 * DAY })] });
  await expect(nudge).toContainText("no backup file on record");
});
for (const [name, opts] of [
  ["a recent backup", { made: Date.now() - 29 * DAY }],
  ["a new diary and no backup", { films: [savedFilm({ createdAt: Date.now() - 5 * DAY })] }],
  ["an empty diary", { made: Date.now() - 90 * DAY, films: [] }],
]) {
  test(`no backup reminder with ${name}`, async ({ page }) => { await expect(await openWithBackup(page, opts)).toBeHidden(); });
}
test("the backup reminder follows the account", async ({ page }) => {
  const nudge = await openWithBackup(page, { made: Date.now() - 40 * DAY });
  await expect(nudge).toBeVisible();
  const sent = await page.evaluate(() => {
    const out = [], use = account => { cloud = { settings: { set: async t => { out.push(t); } } }; syncBackupTimes(account); };
    use({}); // the account knows nothing: this device's date goes up
    use({ backupAt: Date.now() - 864e5 }); // backed up yesterday on another device
    cloud = null;
    return out;
  });
  expect(sent).toEqual([{ backupAt: expect.any(Number) }]);
  await expect(nudge).toBeHidden();
});

/* ---------- Film sheet ---------- */
for (const [name, use] of [
  ["phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
  ["computer", { viewport: { width: 1280, height: 900 } }],
  ["narrow computer window", { viewport: { width: 390, height: 844 } }],
]) {
  test.describe(`${name} size`, () => {
    test.use(use);
    test("a film sheet opens, fits the screen and closes", async ({ page }) => {
      await openApp(page, DIARY);
      await tabs(page).locator('[data-view="diary"]').click();
      await page.locator('#list .entry[data-id="t1"] .eposter').click();

      const sheet = page.getByRole("dialog", { name: "Film details" });
      await expect(sheet.getByRole("heading", { name: "The Paper Lantern" })).toBeVisible();
      await expect(sheet).toContainText("A lamp maker follows a light across the bay.");
      await expect(sheet).toContainText("Ada Example");
      await expect(sheet.locator(".tpseries .tprow")).toBeVisible(); // it loads after the rest, and a wide row must not widen the sheet

      const box = await sheet.boundingBox(), { width, height } = use.viewport;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(height);

      await sheet.getByRole("button", { name: "Close" }).click();
      await expect(sheet).toHaveCount(0);
    });
  });
}

/* ---------- Film series ---------- */
test("a film page shows its series in order, with your stars, and adds the rest to the watchlist", async ({ page }) => {
  await openApp(page, DIARY);
  await tabs(page).locator('[data-view="diary"]').click();
  await page.locator('#list .entry[data-id="t1"] .eposter').click();

  const sheet = page.getByRole("dialog", { name: "Film details" }), series = sheet.locator(".tpseries");
  const films = series.locator(".tpfilms button");
  await expect(films.locator("b")).toHaveText(["The Paper Lantern", "Lantern Two", "Lantern Three", "Lantern Four"]);
  await expect(series.locator(".tpserline")).toHaveText("The Paper Lantern · you've seen 1 of 2 · 2 still to come");
  await expect(films.nth(0).locator(".tpseen")).toHaveText("★ 5");
  await expect(films.nth(0)).toBeDisabled();
  await expect(series.locator(".tpseen")).toHaveCount(1);

  // the rumoured film without a date is shown but not added
  await series.getByRole("button", { name: "+ Add the other 2 to your watchlist" }).click();
  await expect(series.locator(".tpseen.wl")).toHaveCount(2);
  await expect(series.locator(".tpserall")).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("fs-watchlist")));
  expect(saved.map(w => [w.name, w.year, w.tmdb])).toEqual([["Lantern Two", "2022", 103], ["Lantern Three", "2099", 105]]);

  // a film in the row opens its own page
  await films.nth(1).click();
  await expect(sheet.locator("h2")).toHaveText("Lantern Two");
  await expect(sheet.getByRole("button", { name: "On your watchlist" })).toBeVisible();
  await expect(series.locator(".ishere b")).toHaveText("Lantern Two");
});

test("adding the rest also updates the open film, and a film outside a series shows none", async ({ page }) => {
  await openApp(page, [DIARY[1]]);
  await tabs(page).locator('[data-view="diary"]').click();
  await page.locator('#list .entry[data-id="t2"] .eposter').click();
  const sheet = page.getByRole("dialog", { name: "Film details" });
  await expect(sheet.locator("h2")).toHaveText("Harbour Nine");
  await expect(sheet.locator(".tpseries")).toHaveCount(0);

  await page.evaluate(() => tpOpen(101, true));
  await expect(sheet.getByRole("button", { name: "+ Watchlist" })).toBeVisible();
  await sheet.getByRole("button", { name: "+ Add the other 3 to your watchlist" }).click();
  await expect(sheet.getByRole("button", { name: "+ Watchlist" })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "On your watchlist" })).toBeVisible();
});

/* ---------- Hall of fame ---------- */
test.describe("Hall of fame", () => {
  test.use({ viewport: { width: 390, height: 700 }, contextOptions: { reducedMotion: "reduce" } });
  const openHof = async (page, favs, info = {}) => {
    await openApp(page, DIARY);
    await page.evaluate(([f, i]) => { localStorage.setItem("fs-favs", JSON.stringify(f)); localStorage.setItem("fs-favinfo", JSON.stringify(i)); }, [favs, info]);
    await page.reload();
    await tabs(page).locator('[data-view="taste"]').click();
    return page.locator("#hofPanel");
  };
  const FAVS = ["the paper lantern|2020", "harbour nine|2021", "lantern two|2022"];
  const INFO = { "lantern two|2022": { t: "Lantern Two (2022)", p: "/two.jpg", id: 103 } };

  // the part of a ticket that shows beside the one before it
  const strip = card => card.evaluate(b => { const r = b.getBoundingClientRect(), y = r.top + r.height / 2; for (let x = r.right; x > r.left; x -= 2) if (b.contains(document.elementFromPoint(x, y))) return { x: x - 4, y }; });

  test("a tap opens the film page, also for a film outside the diary", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 700 });
    const hof = await openHof(page, FAVS, INFO), sheet = page.getByRole("dialog", { name: "Film details" });
    await hof.locator(".htk").first().click();
    await expect(sheet.locator("h2")).toHaveText("The Paper Lantern");
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(sheet).toHaveCount(0);

    const at = await strip(hof.getByRole("button", { name: "Number 3: Lantern Two (2022). Film page" }));
    await page.mouse.click(at.x, at.y);
    await expect(sheet.locator("h2")).toHaveText("Lantern Two");
    await expect(hof.locator("#hofAct")).toBeHidden();
  });

  test("Edit shows a ticket's options and Done goes back to film pages", async ({ page }) => {
    const hof = await openHof(page, FAVS, INFO), sheet = page.getByRole("dialog", { name: "Film details" });
    await hof.getByRole("button", { name: "Edit", exact: true }).click();
    await hof.locator(".htk").nth(1).click();
    await expect(sheet).toHaveCount(0);
    await hof.getByRole("button", { name: "← Move" }).click();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("fs-favs")))).toEqual([FAVS[1], FAVS[0], FAVS[2]]);
    await hof.getByRole("button", { name: "Done" }).click();
    await expect(hof.locator("#hofAct")).toBeHidden();
    await hof.locator(".htk").first().click();
    await expect(sheet.locator("h2")).toHaveText("Harbour Nine");
  });

  const SIX = [...FAVS, "d|2004", "e|2005", "f|2006"];
  // is each ticket on top at its own middle?
  const middles = page => page.evaluate(() => [...document.querySelectorAll(".htk")].map(b => { b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }));

  test("on a phone every film can be tapped in its middle, and only Edit straightens the fans", async ({ page }) => {
    const hof = await openHof(page, SIX, INFO), fan = hof.locator(".hfan");
    expect(await middles(page)).toEqual(Array(6).fill(true));
    await hof.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(fan).toHaveClass(/spread/);
    await hof.getByRole("button", { name: "Done" }).click();
    await expect(fan).toHaveClass(/fanned/);
    await page.setViewportSize({ width: 900, height: 700 }); // a wider window gets the one big fan
    await expect(fan).not.toHaveClass(/two/);
    await expect(hof.locator(".hfanbar button")).toHaveText(["Edit"]);
  });

  for (const width of [580, 1100]) test(`pointing at a film opens the hand around it, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const hof = await openHof(page, SIX, INFO), cards = hof.locator(".htk");
    const order = () => cards.evaluateAll(bs => bs.map(b => getComputedStyle(b).zIndex));
    const before = await order(), box = await hof.boundingBox();
    expect((await middles(page)).filter(Boolean).length).toBeLessThan(6);
    for (const i of [2, 5, 4, 1, 3]) {
      const spot = await strip(cards.nth(i));
      await page.mouse.move(spot.x, spot.y); await page.mouse.move(spot.x - 1, spot.y);
      await expect(cards.nth(i)).toHaveClass(/open/);
      expect((await middles(page))[i]).toBe(true);
      expect(await order()).toEqual(before);
      for (const b of [await cards.first().boundingBox(), await cards.last().boundingBox()]) { expect(b.x).toBeGreaterThanOrEqual(box.x); expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width); }
    }
    await page.mouse.move(2, 2);
    await expect(hof.locator(".htk.open")).toHaveCount(0);
  });

  for (const spread of [false, true]) test(`the sub-tabs stay above the ${spread ? "spread" : "fanned"} posters when scrolling`, async ({ page }) => {
    const hof = await openHof(page, FAVS, INFO);
    if (spread) await hof.getByRole("button", { name: "Edit", exact: true }).click();
    const top = await page.evaluate(() => {
      const bar = document.querySelector("#view-taste .utabs"), card = document.querySelector(".htk");
      window.scrollBy(0, card.getBoundingClientRect().top - bar.getBoundingClientRect().top + 30);
      return new Promise(done => requestAnimationFrame(() => {
        const b = bar.getBoundingClientRect(), c = card.getBoundingClientRect(), y = b.top + b.height / 2;
        const el = document.elementFromPoint(c.left + c.width / 2, y);
        done({ overlap: c.top < y && c.bottom > y, bar: !!el && bar.contains(el) });
      }));
    });
    expect(top).toEqual({ overlap: true, bar: true });
  });
});

/* ---------- Letterboxd ratings ---------- */
test("when Letterboxd refuses, the last known rating stays, other films show TMDB's, and sorting by it still works", async ({ page }) => {
  let asked = 0;
  await page.route(/cinecopia-news\..*\/lb\?/, route => {
    asked++;
    const ids = new URL(route.request().url()).searchParams.get("ids").split(",");
    return route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ratings: Object.fromEntries(ids.map(id => [id, { err: 403 }])) }) });
  });
  // 501 was read 10 days ago, 502 never
  await page.addInitScript(() => localStorage.setItem("fs-dvlb", JSON.stringify({ 501: { r: 4.1, n: 90000, at: Date.now() - 10 * 864e5 } })));
  await openWatchlist(page);
  const rate = id => page.locator(`#view-discover [data-lbr="${id}"]`).first();
  await expect(rate(501)).toContainText("4.1");
  await expect(rate(501)).toHaveClass(/lbok/);
  await expect(rate(502)).toContainText("TMDB");
  expect(asked).toBeGreaterThan(0); // the old rating is still looked up again
  await page.locator("#wlSort").selectOption("lb", { force: true });
  await expect.poll(() => page.evaluate(() => document.getElementById("wlSort").value)).toBe("lb");
  await expect(rate(501)).toContainText("4.1");
});

// the real worker's code, run here with MDBList's side made up (field names and scales as in MDBList's documentation)
async function askWorker(body, mdblist, seen = []) {
  const code = require("fs").readFileSync(require("path").join(__dirname, "../worker/cinecopia-news-worker.js"), "utf8");
  const worker = (await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"))).default, real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { seen.push({ url, ...init }); const [status, answer] = mdblist(init); return new Response(JSON.stringify(answer), { status }); };
  try { const r = await worker.fetch(new Request("https://news.example/mdb", { method: "POST", headers: { Origin: "https://cinecopia.github.io" }, body: JSON.stringify(body) }), {}); return { status: r.status, cache: r.headers.get("cache-control"), body: await r.json() }; }
  finally { globalThis.fetch = real; }
}
test("the worker asks MDBList in JSON and reads the Letterboxd rating of each film", async () => {
  const seen = [], film = (id, l) => ({ id, title: "x", ratings: [{ source: "imdb", value: 8, score: 80 }].concat(l ? { source: "letterboxd", ...l } : []) });
  const ok = await askWorker({ key: "k&1", ids: ["501", "502", "503", "504"] }, () => [200, [film(501, { value: 8.2, score: 82, votes: 1234 }), film(502, { value: 7, score: null }), film(503, { value: null, score: -1 })]], seen);
  expect(ok).toEqual({ status: 200, cache: "no-store", body: { ratings: { 501: { r: 4.1, n: 1234 }, 502: { r: 3.5, n: 0 }, 503: { r: null }, 504: { r: null } } } });
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatchObject({ url: "https://api.mdblist.com/tmdb/movie/?apikey=k%261", method: "POST", body: '{"ids":[501,502,503,504]}' });
  expect(seen[0].headers["Content-Type"]).toBe("application/json");
  expect(await askWorker({ key: "bad", ids: ["1"] }, () => [401, { error: "Invalid API key" }])).toMatchObject({ status: 401, body: { from: "mdblist", error: "MDBList says: Invalid API key" } });
  expect((await askWorker({ key: "k", ids: ["1"] }, () => [200, [{ foo: 1 }]])).body.error).toContain("fields: foo");
  expect((await askWorker({ key: "k", ids: [] }, () => [200, []])).status).toBe(400);
});

test("with an MDBList key the ratings come from MDBList, and the key stays out of the backup", async ({ page }) => {
  const bodies = [];
  await page.route(/cinecopia-news\..*\/mdb$/, route => {
    const req = route.request(), q = JSON.parse(req.postData());
    expect(req.headers()["content-type"]).toContain("text/plain"); // no permission check needed
    expect(q.key).toBe("good-key");
    const all = { 501: { r: 4.1, n: 1234 }, 502: { r: 3.5, n: 0 }, 603: { r: 4.2, n: 9 } };
    if (q.ids.join() !== "603") bodies.push(q.ids); // 603 is the test film when a key is saved
    return route.fulfill({ headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ ratings: Object.fromEntries(q.ids.map(id => [id, all[id] || { r: null }])) }) });
  });
  // a "no rating" saved by the version that misread the answers is asked for again
  await page.addInitScript(() => localStorage.setItem("fs-dvlb", JSON.stringify({ 501: { r: null, n: 0, at: Date.now(), m: 2 } })));
  await openWatchlist(page);
  await page.locator("#tab-settings").click();
  await page.locator("#secMdb summary").click();
  await page.evaluate(() => { const real = window.fetch; window.fetch = async (u, o) => { if (!String(u).includes("mdblist.com/user")) return real(u, o); window.fetch = real; return new Response("{}", { status: 403 }); }; }); // refused, without the browser logging an error
  await page.locator("#mdbKey").fill("bad-key");
  await page.locator("#mdbSave").click();
  await expect(page.locator("#mdbMsg")).toContainText("doesn't know this key");
  expect(await page.evaluate(() => mdbKey())).toBe("");
  await page.locator("#mdbKey").fill(" good-key ");
  await page.locator("#mdbSave").click();
  await expect(page.locator("#mdbMsg")).toContainText("Test: The Matrix has ★ 4.2");
  await expect(page.locator("#sumMdb")).toHaveText("On, with your MDBList key");
  await tabs(page).locator('[data-view="discover"]').click();
  const rate = id => page.locator(`#view-discover [data-lbr="${id}"]`).first();
  await expect(rate(501)).toContainText("4.1");
  await expect(rate(501)).toHaveClass(/lbok/);
  await expect(rate(502)).toContainText("3.5");
  await expect(rate(503)).toContainText("TMDB");
  const ids = bodies.flat();
  expect(ids).toEqual(expect.arrayContaining(["501", "502", "503", "504"]));
  expect(new Set(ids).size).toBe(ids.length); // each film asked for once
  expect(await page.evaluate(() => JSON.stringify(backupData()))).not.toContain("good-key");

  const sent = await page.evaluate(() => {
    const out = []; cloud = { settings: { set: async t => { out.push(t); } } };
    mdbFromAccount({}); // the account has none: this device's key goes up, to the private settings only
    mdbFromAccount({ mdbKey: "from-account" }); const got = mdbKey();
    mdbFromAccount({ mdbKey: null }); const gone = mdbKey(); cloud = null;
    return { out, got, gone };
  });
  expect(sent).toEqual({ out: [{ mdbKey: "good-key" }], got: "from-account", gone: "" });
});

test("saving a key says why when no rating comes back", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => { const real = window.fetch; window.fetch = async (u, o) => String(u).endsWith("/mdb") ? new Response('{"error":"MDBList says: ids must be a list","from":"mdblist"}', { status: 400 }) : real(u, o); });
  await page.locator("#tab-settings").click();
  await page.locator("#secMdb summary").click();
  await page.locator("#mdbKey").fill("good-key");
  await page.locator("#mdbSave").click();
  await expect(page.locator("#mdbMsg")).toContainText("(MDBList says: ids must be a list, 400)");
});

test("a key MDBList stops accepting is not asked with again, and films fall back to TMDB", async ({ page }) => {
  let asked = 0;
  await page.route(/cinecopia-news\..*\/mdb$/, route => { asked++; return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: "{}" }); });
  await page.addInitScript(() => { localStorage.setItem("fs-mdb-key", "old-key"); });
  await openWatchlist(page);
  await expect(page.locator('#view-discover [data-lbr="502"]').first()).toContainText("TMDB");
  await page.evaluate(() => { mdbBad = true; dvLbFail = {}; });
  const before = asked;
  await page.evaluate(() => dvLbEnsure([501, 502, 503]));
  expect(asked).toBe(before);
});

test("the trailers tab says when it was updated and what is new", async ({ page }) => {
  const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const films = [{ id: 601, title: "Old News" }, { id: 602, title: "Fresh Cut" }].map(f => ({ ...f, release_date: day(40), popularity: 9, genre_ids: [18], poster_path: null }));
  const headers = { "access-control-allow-origin": "*" };
  let down = false, open, gate = new Promise(r => { open = r; });
  await page.route(/i\.ytimg\.com/, r => r.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }));
  await page.route(/\/3\/discover\/movie/, async r => { await gate; return r.fulfill({ status: 200, headers, json: { results: films, total_pages: 1 } }); });
  await page.route(/\/3\/movie\/60\d\/release_dates/, r => r.fulfill({ status: 200, headers, json: { results: [{ iso_3166_1: "US", release_dates: [{ type: 3, release_date: day(40) + "T00:00:00.000Z", note: "" }] }] } }));
  // a failed lookup is answered inside the page, so the browser logs no error of its own
  await page.route(/\/3\/movie\/60\d\/videos/, r => { const id = r.request().url().match(/movie\/(\d+)/)[1]; return r.fulfill({ status: 200, headers, contentType: "application/json", body: down ? "not json" : JSON.stringify({ results: [{ site: "YouTube", type: "Trailer", official: true, key: "k" + id, name: "Trailer", published_at: day(-1) + "T10:00:00Z" }] }) }); });
  await page.addInitScript(d => {
    if (localStorage.getItem("fs-dvtr")) return;
    localStorage.setItem("fs-dvtr", JSON.stringify({ v: 1, at: Date.now() - 8 * 36e5, items: [{ id: 601, title: "Old News", date: d, poster: "", pop: 9, g: [], key: "k601", name: "Trailer", type: "Trailer", pub: "2026-01-01" }] }));
  }, day(40));
  await openApp(page);
  await tabs(page).locator('[data-view="discover"]').click();
  await page.locator('[data-dvt="tr"]').click();
  const stat = page.locator("#dvTrStat");
  await expect(stat).toHaveText("Checking for new trailers…");
  open();
  await expect(stat).toHaveText("Updated just now · 1 new");
  await expect(page.locator(".trcard", { has: page.locator(".trnew") })).toContainText("Fresh Cut");
  await expect(page.locator(".trnew")).toHaveCount(1);

  await page.evaluate(() => { dvTrAt = Date.now() - 7 * 36e5; });
  down = true;
  await page.evaluate(() => renderDvTr());
  await expect(stat).toContainText("Couldn't check. Last updated 7h ago");
  await expect(page.locator(".trcard")).toHaveCount(2);
  down = false;
  await page.locator("#dvTrAgain").click();
  await expect(stat).toHaveText("Updated just now · nothing new");
  await expect(page.locator(".trnew")).toHaveCount(0);
});

test("Popular and Out this week show release dates, also for films that are yours", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-06-10T12:00:00Z") });
  const headers = { "access-control-allow-origin": "*" };
  const film = (id, title, release_date) => ({ id, title, release_date, original_language: "en", popularity: 999 - id, genre_ids: [18], poster_path: "/p" + id + ".jpg" });
  const films = [film(701, "Festival First", "2026-02-01"), film(702, "Mine Already", "2026-06-12"), film(703, "Long Ago", "1999-03-31"), film(704, "Saved One", "2026-06-13"), film(705, "Just Watched", "2026-06-14")];
  const real = { 701: "2026-06-11", 702: "2026-06-12", 703: "1999-03-31", 704: "2026-06-13", 705: "2026-06-14" };
  await page.route(/\/3\/(discover\/movie|trending\/movie\/week)/, r => r.fulfill({ status: 200, headers, json: { results: films, total_pages: 1 } }));
  await page.route(/\/3\/movie\/70\d\/release_dates/, r => r.fulfill({ status: 200, headers, json: { results: [{ iso_3166_1: "US", release_dates: [{ type: 3, release_date: real[r.request().url().match(/movie\/(\d+)/)[1]] + "T00:00:00.000Z", note: "" }] }] } }));
  await openApp(page);
  await page.evaluate(() => { const was = dvMine; dvMine = x => x.id === 702 ? { kind: "diary", f: { title: x.name, stars: 3.5, depth: "gut" } } : x.id === 705 ? { kind: "diary", f: { title: x.name, depth: "watched" } } : x.id === 704 ? { kind: "watch", it: { name: x.name } } : was(x); });
  await tabs(page).locator('[data-view="discover"]').click();
  const sub = (row, id) => page.locator(`${row} [data-dvopen="${id}"] small`);
  await expect(sub("#dvPop", 701)).toHaveText(["11 Jun"]);
  await expect(sub("#dvPop", 702)).toHaveText(["12 Jun"]);
  await expect(sub("#dvPop", 703)).toHaveText(["31 Mar 1999"]);
  await expect(sub("#dvPop", 704)).toHaveText(["13 Jun"]);
  await expect(sub("#dvWeek", 702)).toHaveText(["Fri 12 Jun"]);
  await expect(sub("#dvWeek", 704)).toHaveText(["Sat 13 Jun"]);
  for (const row of ["#dvPop", "#dvWeek"]) {
    await expect(page.locator(row + " .seen")).toHaveCount(2);
    await expect(page.locator(row + " .dvstrip")).toHaveCount(2);
    await expect(page.locator(row + ' [data-dvopen="702"] .dvstars')).toHaveAttribute("aria-label", "3.5 out of 5 stars");
    expect(await page.locator(row + ' [data-dvopen="702"] .dvstars svg').evaluateAll(l => l.map(s => s.dataset.f))).toEqual(["1", "1", "1", "0.5", "0"]);
    await expect(page.locator(row + ' [data-dvopen="705"] .dvstrip')).toHaveText("Seen");
    await expect(page.locator(row + " .wish")).toHaveAttribute("data-dvopen", "704");
  }
});

test("opening straight on Discover still marks your films, and films that sync in later", async ({ page }) => {
  await openApp(page, DIARY);
  await tabs(page).locator('[data-view="discover"]').click();
  const marks = row => page.locator(row + " .dvstrip");
  await expect(marks("#dvPop")).toHaveCount(2);
  await page.reload(); // opens on Discover, with Popular this week already on the device
  await expect(marks("#dvPop")).toHaveCount(2);
  await expect(marks("#dvWeek")).toHaveCount(2);
  await page.evaluate(() => { window.mine = films; films = []; refreshAll(); });
  await expect(marks("#dvPop")).toHaveCount(0);
  await page.evaluate(() => { films = window.mine; refreshAll(); });
  await expect(marks("#dvPop")).toHaveCount(2);
  await expect(marks("#dvWeek")).toHaveCount(2);
});

/* ---------- Holiday animations ---------- */
test.describe("New Year's fireworks", () => {
  const show = page => page.locator(".holshow");
  async function openOn(page, time) {
    await page.clock.install({ time: new Date(time) });
    await page.addInitScript(() => { if (!localStorage.getItem("fs-hol")) localStorage.setItem("fs-hol", "1"); });
    await openApp(page, DIARY);
  }
  test("play once on New Year's Day, and a tap closes them", async ({ page }) => {
    await openOn(page, "2027-01-01T10:00:00Z");
    await expect(show(page)).toContainText("Happy New Year2027");
    await expect(show(page)).toContainText("2 films in your 2026 diary");
    await show(page).click();
    await expect(show(page)).toHaveCount(0);
    await tabs(page).locator('[data-view="diary"]').click();
    await expect(page.locator("#view-diary")).toBeVisible();
    await page.reload();
    await page.clock.runFor(3000);
    await expect(show(page)).toHaveCount(0);
  });
  test("count down to midnight", async ({ page }) => {
    await openOn(page, "2026-12-31T23:59:40Z");
    await page.clock.runFor(12000);
    await expect(page.locator(".holcount b")).toHaveText(/^[1-8]$/);
    await page.clock.runFor(9000);
    await expect(show(page)).toContainText("Happy New Year2027");
    await expect(page.locator(".holcount")).toHaveCount(0);
  });
  test("stay away on other days and when switched off, but play from Settings", async ({ page }) => {
    await openOn(page, "2027-01-02T10:00:00Z");
    await page.clock.runFor(3000);
    await expect(show(page)).toHaveCount(0);
    await page.locator("#tab-settings").click();
    await page.locator("#secFx summary").click();
    await page.locator("#holOn").uncheck();
    await page.clock.setSystemTime(new Date("2027-12-31T10:00:00Z"));
    await page.evaluate(() => holCheck());
    await expect(show(page)).toHaveCount(0);
    await page.locator("#holPlay").click();
    await expect(show(page)).toContainText("Goodbye2027");
  });
  test("each holiday falls on the right days, from the evening before", async ({ page }) => {
    await openOn(page, "2027-02-03T10:00:00Z");
    const due = t => page.evaluate(x => holDue(new Date(x)).map(h => h.id + (h.night || "")).join(), t);
    for (const [time, id] of [
      ["2027-01-22T12:00", ""], ["2027-01-22T18:00", "tu"], ["2027-02-14T09:00", "va"], ["2027-02-21T12:00", ""], ["2027-03-23T12:00", "pu"], ["2026-03-03T12:00", "pu"],
      ["2027-04-21T18:00", ""], ["2027-04-21T20:00", "pe"], ["2027-04-28T12:00", "pe"], ["2027-04-28T20:00", ""],
      ["2027-05-12T12:00", "at"], ["2026-04-22T12:00", "at"], ["2025-05-01T12:00", "at"], ["2025-05-03T12:00", ""], ["2024-05-13T12:00", ""], ["2024-05-14T12:00", "at"],
      ["2027-05-25T12:00", "lg"], ["2027-06-11T12:00", "sh"], ["2027-10-03T12:00", "rh"], ["2027-10-11T12:00", ""], ["2027-10-22T12:00", "su"], ["2027-10-31T12:00", "hw"],
      ["2027-12-24T12:00", "xm"], ["2027-12-24T18:00", "ha1,xm"], ["2027-12-25T12:00", "ha1,xm"], ["2027-12-26T18:00", "ha3"], ["2028-01-01T12:00", "ha8"], ["2028-01-01T18:00", ""],
    ]) expect(await due(time), time).toBe(id);
  });
  test("a holiday's drawing plays once a day, and all twelve play from Settings", async ({ page }) => {
    await openOn(page, "2027-12-26T19:00:00Z");
    await expect(show(page)).toContainText("HappyHanukkahNight 3 of 8");
    await show(page).click();
    await expect(show(page)).toHaveCount(0);
    await page.evaluate(() => holCheck());
    await expect(show(page)).toHaveCount(0);
    await page.locator("#tab-settings").click();
    await page.locator("#secFx summary").click();
    await expect(page.locator("#holPick option")).toHaveCount(13);
    for (const id of ["tu", "pu", "pe", "at", "lg", "sh", "rh", "su", "ha", "va", "hw", "xm"]) {
      await page.locator("#holPick").selectOption(id);
      await page.locator("#holPlay").click();
      await expect(show(page).locator("svg > *").first()).toBeAttached();
      expect(await show(page).innerHTML()).not.toMatch(/NaN|undefined/);
      await page.evaluate(() => holStop(true));
    }
  });
});

/* ---------- Rating together ---------- */
test("in the reveal, an element's i opens the whole text at once, with no genre", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await openApp(page, [savedFilm()]);
  await page.evaluate(() => { META.byId[101] = { ...META.byId[101], g: ["Adventure", "Science Fiction"] }; const t = { ...films[0], id: "th1" }; duoReveal(films[0], t, { uid: "u2", name: "Robin" }); });
  const tip = page.locator(".duotip"), info = page.getByRole("button", { name: "What Script judges" });
  const whole = await page.locator("#edesc0 li").allTextContents();
  expect(whole.length).toBeGreaterThan(2);
  await expect(page.locator(".duoi")).toHaveCount(10);
  await info.click();
  await expect(tip.locator("li")).toHaveText(whole);
  await expect(tip.locator(".rrow")).toHaveCount(6);
  await expect(tip.locator(".eintent:visible")).toHaveCount(0);
  await expect(tip.locator("select, button")).toHaveCount(0);
  await expect(tip).toBeInViewport({ ratio: 1 });
  await info.click({ position: { x: 3, y: 3 } });
  await expect(tip).toHaveCount(0);
  await page.getByRole("button", { name: /judges$/ }).last().click();
  await expect(tip).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await expect(page.locator(".duosheet")).toBeVisible();
});
