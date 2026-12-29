import { randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { actAsVisitor, addToCart, cartCount, cents, expect, OTHER_PART, PART, test } from "./helpers";

const PASSWORD = "correct horse battery";
const newEmail = () => `${randomUUID()}@example.com`;

async function register(page: Page, email: string, name = "Ada Test") {
  await page.goto("/register");
  await page.getByLabel("Full Name").fill(name);
  await page.getByLabel(/^Company/).fill("Test Shop");
  await page.getByLabel("Work Email").fill(email);
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.getByRole("button", { name: "Create Account" }).click();
}

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Work Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign In" }).click();
}

async function otherVisitor(browser: Browser) {
  const context = await browser.newContext();
  await actAsVisitor(context);
  return context.newPage();
}

test("sign up, sign out and sign in again", async ({ page }) => {
  const email = newEmail();
  await register(page, email);
  await expect(page).toHaveURL("/account");
  await expect(page.locator(".page-lead")).toHaveText(`${email} · Test Shop`);

  // Cached pages arrive without a name and fill it in.
  await page.goto("/");
  await expect(page.locator("#header-auth-slot")).toHaveText("Ada Test");

  await page.goto("/account");
  await page.getByRole("button", { name: "Sign Out" }).click();
  await expect(page.locator("#header-auth-slot")).toHaveText("Sign In");
  await page.goto("/account");
  await expect(page).toHaveURL("/login");

  await signIn(page, email);
  await expect(page).toHaveURL("/account");
  await page.goto("/login");
  await expect(page).toHaveURL("/account");
});

test("a guest cart joins the account", async ({ page }) => {
  const email = newEmail();
  await addToCart(page, PART, 2);
  await register(page, email);
  await expect(cartCount(page)).toHaveText("2");
  await page.getByRole("button", { name: "Sign Out" }).click();
  await expect(cartCount(page)).toHaveText("0");

  await addToCart(page, PART, 3);
  await addToCart(page, OTHER_PART, 1);
  await signIn(page, email);
  await expect(cartCount(page)).toHaveText("6");
  await page.goto("/cart");
  await expect(page.getByLabel(`Update quantity for ${PART}`)).toHaveValue("5");
  await expect(page.getByLabel(`Update quantity for ${OTHER_PART}`)).toHaveValue("1");
});

test.describe("rejected attempts", () => {
  test.use({ allowedStatuses: [400, 401] });

  test("explain themselves and keep what was typed", async ({ page, browser }) => {
    const email = newEmail();
    await register(await otherVisitor(browser), email);

    await signIn(page, email, "wrong password");
    await expect(page.locator(".alert-box")).toHaveText("Invalid email or password.");
    await expect(page.getByLabel("Work Email")).toHaveValue(email);
    await expect(page.locator("#header-auth-slot")).toHaveText("Sign In");

    await register(page, email, "Someone Else");
    await expect(page.locator(".alert-box")).toBeVisible();
    await expect(page.getByLabel("Full Name")).toHaveValue("Someone Else");
    await expect(page.locator("#header-auth-slot")).toHaveText("Sign In");
  });
});

test.describe("orders", () => {
  test.use({ allowedStatuses: [404] });

  test("checkout saves the order, and only its owner can see it", async ({ page, browser }) => {
    await register(page, newEmail());
    await addToCart(page, PART, 5);
    await addToCart(page, OTHER_PART, 1);
    await page.goto("/cart");
    const [subtotal, , tax, total] = (await page.locator(".summary-list dd").allInnerTexts()).map((t) => (t === "FREE" ? 0 : cents(t)));
    await page.getByLabel(/^PO Number/).fill("PO-77");
    await page.getByLabel(/^Attention/).fill("<b>Ada</b> & Co");
    await page.getByLabel("Shipping Address").fill("1 Test St, Beverly Hills, CA 90210");
    await page.getByLabel("Shipping Method").selectOption("Next-Day Air AM");
    await page.getByLabel(/^Billing Terms/).selectOption("Corporate Card ending 4242");
    await page.getByRole("button", { name: /^Place Demo Order/ }).click();

    await expect(page).toHaveURL(/\/orders\/MC-\d+$/);
    const url = page.url();
    const code = url.split("/").pop()!;
    const receipt = page.locator(".receipt-card");
    const today = new Date().toISOString().slice(0, 10);
    for (const text of [`Placed ${today}`, "PO #: PO-77", "<b>Ada</b> & Co", "90210", "Next-Day Air AM", "Corporate Card ending 4242", PART, OTHER_PART]) {
      await expect(receipt).toContainText(text);
    }
    const totals = await receipt.locator(".receipt-totals > div").allInnerTexts();
    expect([totals[0], totals[2], totals[3]].map((t) => cents(t!))).toEqual([subtotal, tax, total]);
    await expect(cartCount(page)).toHaveText("0");

    await page.goto("/orders");
    const row = page.locator("tbody tr").filter({ hasText: code });
    await expect(row).toContainText("PO-77");
    await expect(row).toContainText(today);
    expect(cents(await row.locator(".price-cell").innerText())).toBe(total);
    await page.goto("/account");
    await expect(page.getByText("1 completed order(s)")).toBeVisible();

    const stranger = await otherVisitor(browser);
    expect((await stranger.goto(url))!.status()).toBe(404);
    await stranger.goto("/orders");
    await expect(stranger.getByRole("heading", { name: "No orders placed yet" })).toBeVisible();
  });

  test("a guest's orders move into a new account", async ({ page }) => {
    await addToCart(page, PART, 1);
    await page.goto("/cart");
    await page.getByLabel(/^Attention/).fill("Guest");
    await page.getByLabel("Shipping Address").fill("1 Test St, Chicago, IL 60601");
    await page.getByRole("button", { name: /^Place Demo Order/ }).click();
    await expect(page).toHaveURL(/\/orders\/MC-/);
    const code = page.url().split("/").pop()!;
    await register(page, newEmail());
    await page.goto("/orders");
    await expect(page.getByRole("link", { name: code })).toBeVisible();
  });
});
