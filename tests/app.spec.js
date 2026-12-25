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
async function pick(page) {
  await page.locator("#title").fill("The Paper Lantern");
  await page.locator("#suggest").getByRole("option", { name: "The Paper Lantern" }).click();
}

test("a guess shows before rating, then how close it was, and Taste keeps the record", async ({ page }) => {
  await withDetails(page);
  await openApp(page, LIKED);
  await expect(page.locator("#guessRow")).toBeHidden();
  await pick(page);
  await expect(page.locator("#guessRow")).toContainText("Cinecopia's guess for you");
  await expect(page.locator("#guessRow")).toContainText("Bo Sample");
  const guess = parseFloat(await page.locator("#guessRow .gsv").innerText());
  expect(guess).toBeGreaterThanOrEqual(4); // a drama by the director this diary likes best
  await rate(page, PARTLY, "Invested"); // 2.5 stars
  await page.locator("#save").click();
  await expect(page.locator(".printov .guess")).toContainText(`Cinecopia guessed ${guess}★, you gave it 2.5★`);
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
  await pick(page);
  await expect(page.locator("#poster img")).toBeVisible();
  await expect(page.locator("#guessRow")).toBeHidden();
});

test("with too few rated films it says how many are missing instead of guessing", async ({ page }) => {
  await withDetails(page);
  await openApp(page, LIKED.slice(0, 3));
  await pick(page);
  await expect(page.locator("#guessRow")).toContainText("Rate 2 more films");
  await rate(page, PARTLY, "Invested");
  await page.locator("#save").click();
  await expect(page.locator(".printov .ticket")).toBeVisible();
  await expect(page.locator(".printov .guess")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("fs-guesses"))).toBeNull();
});

/* ---------- Film sheet ---------- */
for (const [name, use] of [
  ["phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
  ["computer", { viewport: { width: 1280, height: 900 } }],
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
