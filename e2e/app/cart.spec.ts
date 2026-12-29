import type { Page } from "@playwright/test";
import { addToCart, cartCount, cents, expect, expectNoReload, hold, markDocument, OTHER_PART, PART, SCREWS, test, withoutWebGL } from "./helpers";

const line = (page: Page, part: string) => page.locator("tbody tr").filter({ has: page.getByRole("link", { name: part, exact: true }) });
const summary = async (page: Page) => {
  const values = await page.locator(".summary-list dd").allInnerTexts();
  const [subtotal, shipping, tax, total] = values.map((v) => (v === "FREE" ? 0 : cents(v)));
  return { subtotal: subtotal!, shipping: shipping!, tax: tax!, total: total! };
};

test("adding from the parts table and product page updates the count in place", async ({ page }) => {
  await page.goto(SCREWS);
  await markDocument(page);
  await page.getByLabel(`Quantity for ${PART}`).fill("2");
  await page.locator(".spec-row").filter({ hasText: PART }).getByRole("button", { name: "Add" }).click();
  await expect(cartCount(page)).toHaveText("2");
  await page.getByRole("link", { name: PART, exact: true }).click();
  await page.getByRole("button", { name: "Add to Order" }).click();
  await expect(cartCount(page)).toHaveText("3");
  await expectNoReload(page);

  // Cached pages arrive without a count and fill it in.
  await page.goto("/");
  await expect(cartCount(page)).toHaveText("3");
});

for (const [where, url] of [
  ["parts table", SCREWS],
  ["product page", `/p/${PART}`],
  ["kiosk", "/kiosk"],
] as const) {
  test(`adding from the ${where} moves nothing`, async ({ page }) => {
    if (where === "kiosk") await withoutWebGL(page);
    await page.goto(url);
    const form = page.locator("form[data-cart-add]").first();
    const button = form.getByRole("button");
    const added = form.locator(".add-label__added");
    const text = await button.innerText();
    await button.scrollIntoViewIfNeeded();
    await page.evaluate(() => Promise.all([document.fonts.ready, ...document.getAnimations().map((a) => a.finished)]));
    // Every cell, form and button on the page, so that a wider column or a taller row shows up too.
    const places = () =>
      page.locator("#app-main").evaluate((main) =>
        [...main.querySelectorAll(":is(td, form, button):not(dialog *)")].map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return [x, y, width, height].join(" ");
        }),
      );
    const before = await places();

    await button.click();
    await expect(added).toBeVisible();
    expect(await places()).toEqual(before);
    // A second pack while the first is still being confirmed. The kiosk's offer may already be in front of the button.
    await button.dispatchEvent("click");
    await expect(cartCount(page)).toHaveText("2");
    await expect(added).toBeHidden();
    expect(await button.innerText()).toBe(text);
    expect(await places()).toEqual(before);
  });
}

test("quantities can be changed, removed and cleared", async ({ page }) => {
  await addToCart(page, PART, 1);
  await addToCart(page, OTHER_PART, 1);
  await page.goto("/cart");
  const quantity = page.getByLabel(`Update quantity for ${PART}`);
  await quantity.fill("7");
  await line(page, PART).getByRole("button", { name: "Update" }).click();
  await expect(quantity).toHaveValue("7");
  await expect(cartCount(page)).toHaveText("8");

  await line(page, OTHER_PART).getByRole("button", { name: "Remove" }).click();
  await expect(line(page, OTHER_PART)).toHaveCount(0);
  await expect(cartCount(page)).toHaveText("7");

  await page.getByRole("button", { name: "Clear Order" }).click();
  await expect(page.getByRole("heading", { name: "Your order is empty" })).toBeVisible();
  await expect(cartCount(page)).toHaveText("0");
});

test("a slow session answer does not reset the cart count", async ({ page }) => {
  const release = await hold(page, /\/api\/session/);
  await addToCart(page, PART, 3);
  const late = page.waitForResponse(/\/api\/session/);
  release();
  await (await late).finished();
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
  await expect(cartCount(page)).toHaveText("3");
});

test("volume discounts, shipping and tax add up", async ({ page }) => {
  await page.goto(`/p/${PART}`);
  const list = cents(await page.locator(".buy-price").innerText());
  for (const [packs, percent] of [[4, 100], [5, 92], [9, 92], [10, 85]] as const) {
    await page.goto("/cart");
    if (packs === 4) await addToCart(page, PART, 4);
    await page.goto("/cart");
    await page.getByLabel(`Update quantity for ${PART}`).fill(String(packs));
    await line(page, PART).getByRole("button", { name: "Update" }).click();
    await expect(page.locator(".summary-list dt").first()).toHaveText(`Subtotal (${packs} packs)`);

    const unit = Math.round((list * percent) / 100);
    const subtotal = unit * packs;
    const shipping = subtotal >= 150_00 ? 0 : 9_95;
    const tax = Math.round((subtotal * 7) / 100);
    expect(await summary(page), `${packs} packs`).toEqual({ subtotal, shipping, tax, total: subtotal + shipping + tax });
  }
});

test("a pasted parts list goes into the cart, and unknown parts are named", async ({ page }) => {
  await page.goto("/quick-order");
  await page.locator("#bom-textarea").fill(`${PART}, 5\n${OTHER_PART.toLowerCase()}\t2\nNOPE-1, 3\n\n91251A104;4\n91251A105, abc`);
  await page.getByRole("button", { name: "Add All to Order" }).click();
  await expect(page.locator(".alert-box")).toContainText("Added 3 line item(s)");
  await expect(page.locator(".alert-box")).toContainText("NOPE-1 × 3, 91251A105 × abc");
  await expect(cartCount(page)).toHaveText("11");
  await page.getByRole("link", { name: /Review Order/ }).click();
  await expect(page.getByLabel(`Update quantity for ${PART}`)).toHaveValue("5");
  await expect(page.getByLabel(`Update quantity for ${OTHER_PART}`)).toHaveValue("2");
});

test("quick order takes single lines and has a working sample", async ({ page }) => {
  await page.goto("/quick-order");
  await page.locator('[name="p1"]').fill(PART);
  await page.locator('[name="q1"]').fill("3");
  await page.locator('[name="p6"]').fill(OTHER_PART);
  await page.getByRole("button", { name: "Add Lines to Order" }).click();
  await expect(page.locator(".alert-box--ok")).toContainText("Added 2 line item(s)");
  await expect(cartCount(page)).toHaveText("4");

  await page.getByRole("button", { name: "Load Sample 5-Part BOM" }).click();
  await page.getByRole("button", { name: "Add All to Order" }).click();
  await expect(page.locator(".alert-box--ok")).toContainText("Added 5 line item(s)");
  await expect(cartCount(page)).toHaveText("16");
});
