import { type Page } from "@playwright/test";
import { cartCount, cents, expect, expectNoReload, markDocument, test, withoutWebGL } from "./helpers";

const logo = (page: Page) => page.locator(".brand");
// The 3D restaurant around it has its own tests, in restaurant.spec.ts.
test.beforeEach(({ page }) => withoutWebGL(page));

/** It waits 5 seconds before it forgets. */
const COOLING = 15_000;
const glitch = (page: Page) => page.locator(".brand__glitch");

const settled = (page: Page) => page.waitForFunction(() => !document.documentElement.dataset.camera);

test("one click on the logo goes home, and the name slips for a moment", async ({ page }) => {
  await page.goto("/cart");
  await markDocument(page);
  await logo(page).click();
  await expect(page).toHaveURL("/");
  await expect(logo(page)).toHaveAccessibleName("McDougal");
  await expect(logo(page)).toHaveAccessibleName("McDonnell", { timeout: COOLING });
  await expectNoReload(page);
});

test("the logo cools off one guess at a time", async ({ page }) => {
  await page.goto("/");
  // Each name only shows for a moment, so write them down as they come.
  await logo(page).evaluate((brand) => {
    const names: string[] = [];
    Object.assign(window, { names });
    new MutationObserver(() => names.push(brand.getAttribute("aria-label")!)).observe(brand, { attributeFilter: ["aria-label"] });
  });
  for (let i = 0; i < 3; i++) await logo(page).click();
  const names = () => page.evaluate(() => (window as unknown as { names: string[] }).names);
  await expect.poll(names, { timeout: COOLING }).toEqual(["McDougal", "McPickle", "McHungry", "McPickle", "McDougal", "McDonnell"]);
  await expect(page).toHaveURL("/");
});

test("the logo comments on the guesses, and stops when it cools off", async ({ page }) => {
  await page.goto("/");
  const remark = page.getByRole("banner").getByRole("status");
  await logo(page).click();
  await expect(remark).toHaveText("");
  for (const text of ["Not quite…", "Warmer…", "So close…"]) {
    await logo(page).click();
    await expect(remark).toHaveText(text);
  }
  await expect(remark).toHaveText("", { timeout: COOLING });
});

test("the logo slips up by itself, once per visit", async ({ page }) => {
  await page.goto("/");
  await expect(glitch(page)).toBeVisible();
  await expect(logo(page)).toHaveAccessibleName("McDonnell");
  await expect(glitch(page)).toHaveCount(0);
  await page.goto("/cart");
  await page.waitForTimeout(4000);
  await expect(glitch(page)).toHaveCount(0);
});

test("the logo keeps still for people who want less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.waitForTimeout(4000);
  await expect(glitch(page)).toHaveCount(0);
  await logo(page).click();
  await expect(logo(page)).toHaveText("McDougal");
  await expect(glitch(page)).toHaveCount(0);
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`enough clicks lead to the kiosk and back (motion: ${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await page.goto("/");
    await markDocument(page);
    for (let i = 0; i < 5; i++) await logo(page).click();
    await expect(page).toHaveURL("/kiosk");
    await settled(page);
    await expect(page.getByText("ORDER HERE")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Discover our Menu" })).toBeVisible();
    await expect(page.locator(".topbar")).toBeHidden();

    await page.goBack();
    await expect(page).toHaveURL("/");
    await settled(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Industrial Hardware & Engineering Supply");
    await expect(logo(page)).toHaveAccessibleName("McDonnell");
    await expect(logo(page)).toBeVisible();
    await expectNoReload(page);

    // And it works a second time.
    for (let i = 0; i < 5; i++) await logo(page).click();
    await expect(page).toHaveURL("/kiosk");
    await settled(page);
    await page.getByRole("link", { name: "Back to work" }).click();
    await expect(page).toHaveURL("/");
  });
}

test("the menu sells real parts at their catalog price, and offers washers once", async ({ page }) => {
  await page.goto("/kiosk");
  const items = page.locator(".kiosk-item");
  await expect(items).toHaveCount(10);
  const menu = await items.evaluateAll((els) =>
    els.map((el) => ({
      name: el.querySelector("h3")!.textContent!,
      blurb: el.querySelector("p")!.textContent!,
      price: el.querySelector("strong")!.textContent!,
      part: el.querySelector<HTMLInputElement>('input[name="part"]')!.value,
    })),
  );

  const offer = page.getByRole("dialog", { name: "Want washers with that?" });
  for (const [i, { name }] of menu.entries()) {
    await page.getByRole("button", { name: `Add ${name}`, exact: true }).click();
    if (i === 0) await offer.getByRole("button", { name: "Yes, washer me up" }).click();
    await expect(offer).toBeHidden();
    await expect(page.locator("#kiosk-cart-count")).toHaveText(String(i + 2));
  }

  await page.getByRole("link", { name: "Review & pay" }).click();
  await expect(page).toHaveURL("/cart");
  await settled(page);
  await expect(cartCount(page)).toHaveText("11");
  for (const { part } of menu) await expect(page.getByRole("link", { name: part }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "92141A101" }).first()).toBeVisible();

  // The descriptions make claims about the parts.
  for (const { name, blurb, price, part } of menu) {
    const html = await (await page.request.get(`/p/${part}`)).text();
    expect(html, `${name}: price`).toContain(price);
    expect(cents(price)).toBeGreaterThan(0);
    const pieces = blurb.match(/^(\d+) pieces/)?.[1];
    if (pieces) expect(html.replace(/<[^>]*>/g, ""), `${name}: pack`).toMatch(new RegExp(`pack of ${pieces}\\b`, "i"));
  }
  const pounder = menu.find((item) => item.name === "Quarter-20 Pounder")!;
  expect(await (await page.request.get(`/p/${pounder.part}`)).text()).toContain("1/4&quot;-20");
});

test("the sidebar scrolls to a section", async ({ page }) => {
  await page.goto("/kiosk");
  const sides = page.getByRole("heading", { name: "Sides" });
  await expect(sides).not.toBeInViewport();
  await page.getByRole("navigation", { name: "Menu sections" }).getByRole("button", { name: "Sides" }).click();
  await expect(sides).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY), "only the screen scrolls").toBe(0);
});

test("the kiosk loads its own files only when it is opened", async ({ page, request }) => {
  const files: string[] = [];
  page.on("request", (r) => void (/kiosk\.(css|svg)/.test(r.url()) && files.push(r.url())));
  await page.goto("/", { waitUntil: "networkidle" });
  expect(files).toEqual([]);
  await page.goto("/kiosk", { waitUntil: "networkidle" });
  expect(files.length).toBeGreaterThanOrEqual(2);
  for (const url of files) expect((await request.get(url)).headers()["cache-control"], url).toContain("immutable");
});

test("the add buttons are one line tall and fit their cards on a phone", async ({ page }) => {
  await page.goto("/kiosk");
  for (const width of [320, 360, 411]) {
    await page.setViewportSize({ width, height: 800 });
    const line = (await page.getByRole("link", { name: "Review & pay" }).boundingBox())!.height;
    const buttons = await page.locator(".kiosk-item form button").evaluateAll((all) =>
      all.map((button) => {
        const card = button.closest(".kiosk-item")!.getBoundingClientRect();
        const { height, right } = button.getBoundingClientRect();
        return { height, room: card.right - right };
      }),
    );
    expect(buttons.length).toBeGreaterThan(5);
    for (const { height, room } of buttons) {
      expect(height, `at ${width}`).toBeCloseTo(line, 0);
      expect(room, `at ${width}`).toBeGreaterThanOrEqual(8);
    }
  }
});
