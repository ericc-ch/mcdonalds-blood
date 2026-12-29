import type { Page } from "@playwright/test";
import { cartCount, expect, follow, hold, PART, SCREWS, test } from "./helpers";

/** The pages fetched in the background or by a click, in order. */
const watchPages = (page: Page) => {
  const pages: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.searchParams.has("partial")) pages.push(url.pathname);
  });
  return pages;
};
const isList = (path: string) => /^\/c\/[^/]+\/[^/]+$/.test(path);
const partsOnScreen = (page: Page) =>
  page.locator(".part-link").evaluateAll((all) =>
    all.filter((a) => a.getBoundingClientRect().bottom > 0 && a.getBoundingClientRect().top < innerHeight).map((a) => a.getAttribute("href")!),
  );
/** Longer than the page waits before it starts, for checking that nothing starts. */
const QUIET = 600;

test("the home page preloads the whole catalog once, what is on screen first", async ({ page }) => {
  const pages = watchPages(page);
  await page.goto("/");
  const onScreen = await page.locator('#app-main a[href^="/c/"]').evaluateAll((all) =>
    all.filter((a) => a.getBoundingClientRect().top < innerHeight).map((a) => a.getAttribute("href")!),
  );
  await expect.poll(() => new Set(pages.filter((p) => p.startsWith("/c/"))).size).toBe(60);
  expect(new Set(pages).size, "nothing twice").toBe(pages.length);
  expect(pages.filter(isList)).toHaveLength(48);
  const lastOnScreen = Math.max(...onScreen.map((p) => pages.indexOf(p)));
  expect(lastOnScreen).toBeLessThan(new Set(onScreen).size + 6); // and a few links to parts and searches

  // A click needs nothing more, also long after the 30 seconds that private pages are kept.
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 10 * 60_000;
  });
  const before = pages.length;
  await follow(page, page.locator(`#app-main a[href="${SCREWS}"]`).first());
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Socket Head Screws");
  expect(pages.slice(before)).not.toContain(SCREWS);
});

test("a product list preloads the parts on screen, and more once scrolling stops", async ({ page }) => {
  const pages = watchPages(page);
  await page.goto(SCREWS);
  const first = await partsOnScreen(page);
  expect(first.length).toBeGreaterThan(3);
  await expect.poll(() => first.filter((p) => !pages.includes(p))).toEqual([]);
  expect(pages.filter((p) => p.startsWith("/p/"))).toHaveLength(first.length);

  await page.evaluate(() => window.scrollTo(0, 1200));
  const next = await partsOnScreen(page);
  await expect.poll(() => next.filter((p) => !pages.includes(p))).toEqual([]);
  expect(pages.length).toBeLessThan(60); // there are 60 on the page
});

test("a click does not wait for the pages that load in the background", async ({ page }) => {
  const pages = watchPages(page);
  const release = await hold(page, /\/p\/.*partial/);
  await page.goto(SCREWS);
  const parts = () => pages.filter((p) => p.startsWith("/p/"));
  await expect.poll(parts).toHaveLength(4); // as many as may load at once
  const clicked = await hold(page, /\/quick-order\?partial/);
  await page.getByRole("link", { name: "Quick Order", exact: true }).click();
  await expect.poll(() => pages).toContain("/quick-order");
  release();
  await page.waitForTimeout(QUIET);
  expect(parts(), "nothing starts while the click waits").toHaveLength(4);
  clicked();
  await expect(page).toHaveURL("/quick-order");
});

test("the page the mouse is heading for loads before the mouse gets there", async ({ page }) => {
  const pages = watchPages(page);
  await page.goto("/quick-order");
  const target = (await page.getByRole("link", { name: "Orders", exact: true }).boundingBox())!;
  const x = target.x + target.width / 2;
  const y = target.y + target.height / 2;
  const over = await page.evaluateHandle(() => {
    const seen = { orders: false };
    document.addEventListener("pointerover", (e) => { if ((e.target as Element).closest('a[href="/orders"]')) seen.orders = true; });
    return seen;
  });
  // Up towards the link at a steady 0.4 px/ms, and stop short of it. Again if a busy machine made the mouse stutter.
  await expect(async () => {
    const start = performance.now();
    for (let away = 200; away > 40; away = 200 - (performance.now() - start) * 0.4) {
      await page.mouse.move(x, y + Math.max(away, 40));
      await page.waitForTimeout(8);
    }
    expect(pages).toContain("/orders");
  }).toPass();
  expect(await over.evaluate((seen) => seen.orders)).toBe(false);
});

test("the cart is never kept", async ({ page }) => {
  await page.goto(`/p/${PART}`);
  await page.locator("#header-cart-link").hover();
  await page.getByRole("button", { name: "Add to Order" }).click();
  await expect(cartCount(page)).toHaveText("1");
  await follow(page, page.locator("#header-cart-link"));
  await expect(page.getByLabel(`Update quantity for ${PART}`)).toHaveValue("1");
});

test("nothing is preloaded when the visitor saves data", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true, effectiveType: "4g" } }));
  const pages = watchPages(page);
  await page.goto("/");
  await page.waitForTimeout(QUIET);
  await page.locator('#app-main a[href^="/c/"]').first().hover();
  expect(pages).toEqual([]);
});
