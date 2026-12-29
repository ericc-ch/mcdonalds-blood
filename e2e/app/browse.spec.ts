import { cartCount, expect, expectNoReload, follow, markDocument, PART, SCREWS, test } from "./helpers";

test("clicking through the catalog swaps pages without a reload", async ({ page }) => {
  await page.goto("/");
  await markDocument(page);
  await follow(page, page.locator('#app-main a[href="/c/fasteners"]').first());
  await expect(page).toHaveURL("/c/fasteners");
  await expect(page).toHaveTitle(/^Fastening & Joining/);

  await follow(page, page.locator(`#app-main a[href="${SCREWS}"]`).first());
  await expect(page).toHaveURL(SCREWS);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Socket Head Screws");

  await follow(page, page.getByRole("link", { name: PART, exact: true }));
  await expect(page).toHaveURL(`/p/${PART}`);
  await expect(page).toHaveTitle(new RegExp(`^${PART}`));

  await follow(page, page.getByRole("link", { name: "Quick Order", exact: true }));
  await expect(page.locator(".topnav__link.is-active")).toHaveText("Quick Order");
  await expectNoReload(page);
});

test("back and forward restore the page and the scroll position", async ({ page }) => {
  await page.goto(SCREWS);
  const link = page.locator(".part-link").nth(40);
  await link.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(300);
  const part = await link.innerText();

  await follow(page, link);
  await expect(page).toHaveURL(`/p/${part}`);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Socket Head Screws");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(before);

  await page.goForward();
  await expect(page.locator(".pdp-part-no")).toContainText(part);
});

test("every category and subcategory lists products", async ({ request }) => {
  const links = (html: string, pattern: RegExp) => [...new Set([...html.matchAll(pattern)].map((m) => m[1]!))];
  const categories = links(await (await request.get("/")).text(), /href="(\/c\/[^"/]+)"/g);
  expect(categories).toHaveLength(12);
  let subcategories = 0;
  for (const category of categories) {
    const subs = links(await (await request.get(category)).text(), new RegExp(`href="(${category}/[^"]+)"`, "g"));
    for (const sub of subs) {
      const html = await (await request.get(sub)).text();
      expect(html.match(/class="spec-row"/g), sub).toHaveLength(60);
    }
    subcategories += subs.length;
  }
  expect(subcategories).toBe(48);
});

test("every link on every kind of page works", async ({ page, request }) => {
  await page.goto(`/p/${PART}`);
  await page.getByRole("button", { name: "Add to Order" }).click();
  await expect(cartCount(page)).toHaveText("1");

  const found = new Map<string, string>();
  const kinds = [
    "/",
    "/c/fasteners",
    SCREWS,
    `${SCREWS}?mat=Brass&page=2&sort=price_asc`,
    "/s?q=m6",
    "/s?q=m6&cat=fasteners",
    `/p/${PART}`,
    "/cart",
    "/quick-order",
    "/orders",
    "/login",
    "/register",
  ];
  for (const kind of kinds) {
    await page.goto(kind);
    const hrefs = await page.locator("a[href]").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
    for (const href of hrefs) if (href.startsWith(new URL(page.url()).origin)) found.set(href, kind);
  }
  expect(found.size).toBeGreaterThan(300);

  const broken: string[] = [];
  for (const [href, kind] of found) {
    const response = await request.get(href);
    if (!response.ok()) broken.push(`${response.status()} ${href} (on ${kind})`);
  }
  expect(broken).toEqual([]);
});

test.describe("an unknown address", () => {
  test.use({ allowedStatuses: [404] });
  test("shows a page with a way back", async ({ page }) => {
    const response = await page.goto("/c/nope/nothing");
    expect(response!.status()).toBe(404);
    await expect(page.getByRole("link", { name: "McDonnell", exact: true })).toBeVisible();
    await page.getByLabel(/^Search catalog/).fill(PART);
    await page.getByRole("button", { name: "Find" }).click();
    await expect(page.getByText("Exact Part Number Match")).toBeVisible();
  });
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("search, filters and the cart still work", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel(/^Search catalog/).fill("socket head");
    await page.getByRole("button", { name: "Find" }).click();
    await expect(page.locator(".spec-row")).toHaveCount(60);
    await page.goto(SCREWS);
    await page.locator(".facet-item", { hasText: "Brass" }).click();
    await expect(page).toHaveURL(`${SCREWS}?mat=Brass`);
    await page.getByRole("button", { name: "Add", exact: true }).first().click();
    await expect(page).toHaveURL("/cart");
    await expect(cartCount(page)).toHaveText("1");
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("pages fit the screen", async ({ page }) => {
    for (const path of ["/", "/c/fasteners", SCREWS, `/p/${PART}`, "/quick-order", "/cart", "/login"]) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
    }
  });
});
