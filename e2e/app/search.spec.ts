import { expect, expectNoReload, follow, hold, markDocument, PART, rows, test, total } from "./helpers";
import type { Page } from "@playwright/test";

const box = (page: Page) => page.getByLabel(/^Search catalog/);
const suggestions = (page: Page) => page.locator("#search-suggest .suggest-item");

test("a part number leads to its product", async ({ page }) => {
  await page.goto("/");
  await markDocument(page);
  await box(page).fill(PART.toLowerCase());
  await page.getByRole("button", { name: "Find" }).click();
  await expect(page.locator(".exact-match-bar")).toContainText(PART);
  expect(await total(page)).toBe(1);
  await follow(page, page.getByRole("link", { name: "View Spec Sheet" }));
  await expect(page).toHaveURL(`/p/${PART}`);
  await expectNoReload(page);
});

test("a metric size matches only that size", async ({ page }) => {
  await page.goto("/s?q=m6+bolt");
  await expect(page.locator(".unit-notice")).toContainText("M6");
  const found = await rows(page);
  expect(found).toHaveLength(60);
  for (const row of found) expect(row.size).toMatch(/^M6 /);
});

for (const [query, size, length] of [
  ["6mm", /^M6 |^6 mm/, "6 mm"], // not 1/4", 16 mm
  ["6 mm", /^M6 |^6 mm/, "6 mm"],
  ["m2", /^M2 /, null], // not M20
  ['1/4"', /^1\/4"/, '1/4"'], // not 1-1/4"
  ['2"', /^2"/, '2"'], // not 1/2", 12 mm
] as const) {
  test(`"${query}" finds only that size`, async ({ page }) => {
    for (const sort of ["", "&sort=price_asc", "&sort=price_desc"]) {
      await page.goto(`/s?q=${encodeURIComponent(query)}${sort}`);
      const found = await rows(page);
      expect(found).toHaveLength(60);
      expect(found.filter((row) => !size.test(row.size) && row.length !== length)).toEqual([]);
    }
  });
}

test("each number in a search keeps its own size", async ({ page }) => {
  await page.goto(`/s?q=${encodeURIComponent('1/4" 3/4"')}`);
  const found = await rows(page);
  expect(found).toHaveLength(60);
  for (const row of found) {
    expect(`${row.size} | ${row.length}`).toContain('1/4"');
    expect(`${row.size} | ${row.length}`).toContain('3/4"');
  }
});

test("a search offers every matching material", async ({ page }) => {
  await page.goto(`/s?q=${encodeURIComponent("1/4")}`);
  const counts = await page.locator('.facet-item[href*="mat="] .facet-item__count').allInnerTexts();
  const sum = counts.reduce((n, count) => n + Number(count.replaceAll(",", "")), 0);
  expect(sum).toBe(await total(page));
});

test("an inch size and a material both apply", async ({ page }) => {
  await page.goto(`/s?q=${encodeURIComponent("1/4-20 stainless")}`);
  const found = await rows(page);
  expect(found).toHaveLength(60);
  for (const row of found) {
    expect(`${row.size} | ${row.length}`).toContain('1/4"');
    expect(row.material).toContain("Stainless");
  }
});

test("search results narrow by category", async ({ page }) => {
  await page.goto("/s?q=m6");
  const option = page.locator('.facet-item[href*="cat="]').first();
  const count = Number((await option.locator(".facet-item__count").innerText()).replaceAll(",", ""));
  await follow(page, option);
  await expect(page).toHaveURL(/q=m6&cat=/);
  expect(await total(page)).toBe(count);
  await expect(box(page)).toHaveValue("m6");
});

test("no matches offers a way out", async ({ page }) => {
  await page.goto("/s?q=zzzzqq");
  await expect(page.getByRole("heading", { name: "No matching parts found" })).toBeVisible();
  await follow(page, page.getByRole("link", { name: "Reset Filters" }));
  await expect(page.locator(".spec-row")).toHaveCount(60);
});

test("suggestions appear while typing and work with the keyboard", async ({ page }) => {
  await page.goto("/");
  await markDocument(page);
  await box(page).pressSequentially("91251A10");
  await expect(suggestions(page).first()).toContainText("91251A10");
  // toBeVisible ignores clipping, and the search box once clipped the whole menu.
  await expect(suggestions(page).last()).toBeInViewport({ ratio: 1 });
  await box(page).press("ArrowDown");
  await box(page).press("ArrowDown");
  await expect(suggestions(page).nth(1)).toHaveClass(/is-focused/);
  await box(page).press("ArrowUp");
  await expect(suggestions(page).nth(0)).toHaveClass(/is-focused/);
  const target = await suggestions(page).first().getAttribute("href");
  await box(page).press("Enter");
  await expect(page).toHaveURL(target!);
  await expect(suggestions(page)).toHaveCount(0);
  await expectNoReload(page);
});

test("suggestions can be clicked and dismissed", async ({ page }) => {
  await page.goto("/");
  await box(page).pressSequentially("m6 bo");
  await expect(suggestions(page).first()).toBeVisible();
  await box(page).press("Escape");
  await expect(suggestions(page)).toHaveCount(0);

  await box(page).fill("m6 bolt");
  await expect(suggestions(page).first()).toBeVisible();
  await page.locator("h1, h2").first().click();
  await expect(suggestions(page)).toHaveCount(0);

  await box(page).fill("m6 screw");
  await expect(suggestions(page).first()).toBeVisible();
  const target = await suggestions(page).first().getAttribute("href");
  await suggestions(page).first().click();
  await expect(page).toHaveURL(target!);
});

for (const [how, close] of [
  ["searching", (page: Page) => box(page).press("Enter")],
  ["Escape", (page: Page) => box(page).press("Escape")],
  ["a click elsewhere", (page: Page) => page.locator(".site-footer").click({ position: { x: 5, y: 5 } })],
  ["picking one", (page: Page) => suggestions(page).first().click()],
] as const) {
  test(`suggestions that arrive after ${how} do not open`, async ({ page }) => {
    await page.goto("/");
    await box(page).fill("608");
    await expect(suggestions(page).first()).toBeVisible();

    const release = await hold(page, /\/api\/suggest\?q=608\+?(%20)?bearing/);
    const asked = page.waitForRequest(/bearing/);
    const answered = page.waitForResponse(/api\/suggest.*bearing/);
    await box(page).fill("608 bearing");
    await asked;
    await close(page);
    release();
    await (await answered).finished();
    await page.waitForTimeout(100); // Nothing happens, so there is nothing to wait for.
    await expect(page.locator("#search-suggest")).toBeHidden();
  });
}

test("searching before the suggestions are asked for leaves them closed", async ({ page }) => {
  await page.goto("/");
  await box(page).fill("608 bearing");
  await box(page).press("Enter");
  await expect(page).toHaveURL(/\/s\?q=608/);
  await page.waitForTimeout(300);
  await expect(page.locator("#search-suggest")).toBeHidden();
});
