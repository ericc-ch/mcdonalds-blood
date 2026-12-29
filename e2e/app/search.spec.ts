import { expect, expectNoReload, follow, markDocument, PART, rows, test, total } from "./helpers";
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
  for (const row of found) expect(`${row.size} | ${row.length}`).toMatch(/\bM6\b|(^|\s)6 mm/);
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
