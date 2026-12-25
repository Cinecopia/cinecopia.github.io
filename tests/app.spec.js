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
