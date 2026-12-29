import { addToCart, cartCount, cents, expect, expectNoReload, follow, hold, markDocument, PART, rows, SCREWS, test } from "./helpers";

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

for (const url of ["/", "/c/fasteners", SCREWS, "/s?q=608+bearing"]) {
  test(`the sidebar of ${url} is as tall as the page, and its content stays in view`, async ({ page }) => {
    await page.goto(url);
    const measure = () =>
      page.evaluate(() => {
        const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        return { shell: box(".catalog-shell"), rail: box(".cat-rail, .facet-rail"), content: box(".rail-scroll") };
      });
    for (const end of ["top", "bottom"]) {
      if (end === "bottom") await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const { shell, rail, content } = await measure();
      expect(rail.top, end).toBe(shell.top);
      expect(rail.bottom, end).toBe(shell.bottom);
      expect(content.bottom, end).toBeGreaterThan(200);
    }
  });
}

test("the filters stay scrolled where they were when one is picked", async ({ page }) => {
  await page.goto(SCREWS);
  const rail = page.locator(".rail-scroll");
  await rail.evaluate((el) => el.scrollTo(0, 100));
  await follow(page, page.locator('.facet-item[href*="mat="]').first());
  expect(await rail.evaluate((el) => el.scrollTop)).toBe(100);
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

test("the last link clicked wins, even when an earlier page is slower", async ({ page }) => {
  const release = await hold(page, /\/c\/fasteners/); // first, because the page preloads its links
  await page.goto("/");
  await markDocument(page);
  const slow = page.waitForResponse(/\/c\/fasteners/);
  await page.locator('#app-main a[href="/c/fasteners"]').first().click();
  await follow(page, page.getByRole("link", { name: "Quick Order", exact: true }));
  release();
  await (await slow).finished();
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
  await expect(page).toHaveURL("/quick-order");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Bulk Quick Order/);
  await expectNoReload(page);
});

test("browsers keep scripts and styles for good, but only under their current address", async ({ page, request }) => {
  const code = new Set<string>();
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (/\.(js|css|wasm)$/.test(url.pathname)) code.add(url.pathname + url.search);
  });
  await page.goto(`/p/${PART}`);
  await page.getByRole("tab", { name: "3D Interactive" }).click();
  await expect(page.locator("canvas")).toBeVisible();

  const version = await page.locator("#app-main").getAttribute("data-version");
  const files = ["/cad3d.wasm", "/js/blood-dom.min.js", "/js/blood-gpu.min.js", "/nav.js"];
  expect([...code].sort()).toEqual(files.map((file) => `${file}?v=${version}`));
  const cacheControl = async (path: string) => (await request.get(path)).headers()["cache-control"];
  for (const file of files) {
    expect(await cacheControl(`${file}?v=${version}`), file).toBe("public, max-age=31536000, immutable");
    expect(await cacheControl(`${file}?v=0123456789ab`), `${file}, old address`).toBe("no-cache");
    expect(await cacheControl(file), `${file}, no version`).toBe("no-cache");
  }
  // Pages built ahead of time and pages rendered on request agree.
  for (const path of ["/", "/c/fasteners", SCREWS, "/cart", "/nope"]) {
    expect(await (await request.get(path)).text(), path).toContain(`/nav.js?v=${version}"`);
  }
});

test("a tab from before a deploy loads the next page completely", async ({ page }) => {
  await page.route(/\/quick-order\?partial=1/, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/data-version="[^"]*"/, 'data-version="newer"');
    await route.fulfill({ response, body });
  });
  await page.goto("/");
  await markDocument(page);
  await page.getByRole("link", { name: "Quick Order", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Bulk Quick Order/);
  await expect(page).toHaveURL("/quick-order");
  expect(await page.evaluate(() => (window as any).marked), "the page was loaded again").toBeUndefined();
  await page.goBack();
  await expect(page).toHaveURL("/");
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

test("a starting price is the lowest price", async ({ page }) => {
  for (const category of ["fasteners", "raw-materials"]) {
    await page.goto(`/c/${category}`);
    const card = page.locator(`#app-main a[href^="/c/${category}/"]`).filter({ hasText: "From $" }).first();
    const from = cents((await card.innerText()).match(/From (\S+)/)![1]!);
    await page.goto(`${await card.getAttribute("href")}?sort=price_asc`);
    expect((await rows(page))[0]!.price, category).toBe(from);
  }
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
    const expectToFit = async () =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth), page.url()).toBeLessThanOrEqual(390);
    await addToCart(page, "91251A110", 1000); // sells out, so not a part that other tests rely on
    for (const path of ["/", "/c/fasteners", SCREWS, "/s?q=m6", `/p/${PART}`, "/quick-order", "/login", "/register", "/cart"]) {
      await page.goto(path);
      await expectToFit();
    }
    await expect(page.getByRole("button", { name: "Remove" })).toBeInViewport({ ratio: 1 });
    await page.getByLabel(/^Attention/).fill("Ada Lovelace");
    await page.getByLabel("Shipping Address").fill("1 Test St, Beverly Hills, CA 90210");
    await page.getByRole("button", { name: /^Place Demo Order/ }).click();
    await expect(page).toHaveURL(/\/orders\/MC-/);
    await expectToFit();
    await page.goto("/orders");
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expectToFit();
  });

  test("search, menu and cart are in reach", async ({ page }) => {
    await page.goto(SCREWS);
    await expect(page.locator(".spec-row").first()).toBeInViewport();
    // A trial click fails if something else covers the element.
    for (const name of ["Catalog", "Quick Order", "Orders", "Sign In", /^Order \d+$/])
      await page.locator(".topbar").getByRole("link", { name, exact: true }).click({ trial: true });
    await page.getByLabel(/^Search catalog/).pressSequentially("ball bear");
    await expect(page.locator("#search-suggest .suggest-item").first()).toBeInViewport({ ratio: 1 });
  });

  test("filters unfold, and stay open until they are folded again", async ({ page }) => {
    await page.goto(SCREWS);
    const show = page.getByLabel("Show filters");
    const brass = page.locator(".facet-item", { hasText: "Brass" });
    await expect(brass).toBeHidden();
    await show.check();

    await follow(page, brass);
    await expect(page).toHaveURL(`${SCREWS}?mat=Brass`);
    await expect(brass).toBeVisible();
    await follow(page, page.locator(".sort-btn:not(.is-active)").first());
    await expect(brass).toBeVisible();
    await follow(page, page.getByRole("link", { name: "Clear all" }));
    await expect(brass).toBeVisible();

    // A look at a part and back, to the same place
    const part = page.locator(".part-link").nth(20);
    await part.scrollIntoViewIfNeeded();
    const y = await page.evaluate(() => window.scrollY);
    await follow(page, part);
    await page.goBack();
    await expect(brass).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);

    // Another list starts folded, and so does this one once its filters were folded.
    await show.uncheck();
    await follow(page, page.locator(".page-btn").last());
    await expect(brass).toBeHidden();
    await show.check();
    await follow(page, page.locator(".breadcrumbs a").last());
    await follow(page, page.locator(".hub-sub-card").nth(1));
    await expect(show).not.toBeChecked();
  });
});

test("the GitHub button is next to the order button at every width, and covers nothing", async ({ page }) => {
  await page.goto("/");
  const github = page.locator(".topbar").getByRole("link", { name: "GitHub", exact: true });
  await expect(github).toHaveAttribute("href", "https://github.com/ericc-ch/mcdonalds-blood");
  for (const width of [360, 820, 1100, 1101, 1440]) {
    await page.setViewportSize({ width, height: 700 });
    const box = (await github.boundingBox())!;
    const order = (await page.locator("#header-cart-link").boundingBox())!;
    const account = (await page.locator("#header-auth-slot").boundingBox())!;
    expect(Math.abs(box.y - order.y), `same row at ${width}`).toBeLessThan(4);
    expect(box.x + box.width, `left of the order button at ${width}`).toBeLessThan(order.x);
    const sameRow = account.y < box.y + box.height;
    if (sameRow) expect(account.x + account.width, `right of the menu at ${width}`).toBeLessThan(box.x);
  }
});
