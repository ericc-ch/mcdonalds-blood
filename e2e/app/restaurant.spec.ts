import { type Page } from "@playwright/test";
import { expect, expectNoReload, markDocument, test, withoutWebGL } from "./helpers";

const kiosk = (page: Page) => page.locator(".kiosk");
const goal = (page: Page) => page.locator(".diner__goal");
const prompt = (page: Page) => page.locator(".diner__use");
const screen = (page: Page) => page.locator(".kiosk__screen");

const openRoom = async (page: Page) => {
  // The processor draws the room here, and it would find that too slow. So every frame says it took 90 ms, however
  // long it really takes. That also makes the game run at the same speed everywhere.
  await page.addInitScript(() => {
    const request = window.requestAnimationFrame.bind(window);
    let time = 0;
    let frame = 0;
    window.requestAnimationFrame = (run) =>
      request((now) => {
        if (now !== frame) time += 90;
        frame = now;
        run(time);
      });
  });
  await page.goto("/kiosk");
  await expect(kiosk(page)).toHaveAttribute("data-room", "", { timeout: 20_000 });
};

const expectAtKiosk = async (page: Page) => {
  await expect(kiosk(page)).not.toHaveAttribute("data-away", { timeout: 20_000 });
  await expect(screen(page)).toHaveCSS("opacity", "1");
  await expect(screen(page)).toHaveCSS("transform", "none");
  await expect(goal(page)).toBeHidden();
};

test("without WebGL2 the kiosk stays a drawing", async ({ page }) => {
  await withoutWebGL(page);
  const files: string[] = [];
  page.on("request", (r) => void files.push(r.url()));
  await page.goto("/kiosk", { waitUntil: "networkidle" });
  expect(files.filter((url) => url.includes("diner"))).toEqual([]);
  await expect(page.getByText("ORDER HERE")).toBeVisible();
  await expect(page.locator("[data-diner]").first()).toBeHidden();
});

test("on a slow machine it stays a drawing too", async ({ page }) => {
  test.slow();
  await page.addInitScript(() => {
    const draw = WebGL2RenderingContext.prototype.drawArrays;
    WebGL2RenderingContext.prototype.drawArrays = function (...args) {
      Object.assign(window, { lastDraw: performance.now() });
      return draw.apply(this, args);
    };
  });
  await page.goto("/kiosk");
  const idle = () => page.evaluate(() => performance.now() - ((window as unknown as { lastDraw?: number }).lastDraw ?? Infinity));
  await expect.poll(idle, { message: "it tries a few frames, then stops", timeout: 60_000 }).toBeGreaterThan(4000);
  await expect(kiosk(page)).not.toHaveAttribute("data-room");
  await expect(page.locator("[data-diner]").first()).toBeHidden();
});

test.describe("3D restaurant", () => {
  // Few pixels, because the processor draws them.
  test.use({ viewport: { width: 480, height: 520 }, deviceScaleFactor: 0.25 });
  test.slow();

  test("eating in turns the order into a number, and the kiosk takes another", async ({ page }) => {
    await openRoom(page);
    await page.getByRole("button", { name: "Add Big Mech" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Yes, washer me up" }).click();
    await expect(page.locator("#kiosk-cart-count")).toHaveText("2");
    await page.getByRole("button", { name: "Eat in" }).click();
    await expect(goal(page)).toHaveText("Wait for number 42", { timeout: 20_000 });
    await expect(page.locator(".diner__number")).toHaveText("42");
    await expect(page.locator(".diner__tray use"), "the Big Mech and the washers").toHaveCount(2);
    await expect(screen(page)).toHaveCSS("opacity", "0");
    await expect(page.locator(".kiosk__case")).toHaveAttribute("inert", "");
    await expect(goal(page)).toHaveText("Number 42 is ready at the counter", { timeout: 50_000 });

    await page.evaluate(() => document.exitPointerLock());
    await page.getByRole("button", { name: "Back to the kiosk" }).click();
    await expectAtKiosk(page);
    // The page's own screen works again, and the parts are still in the real cart.
    await page.getByRole("link", { name: "Review & pay" }).click();
    await expect(page).toHaveURL("/cart");
    await expect(page.getByRole("link", { name: "90592A102" }).first()).toBeVisible();
  });

  test("W steps away from the kiosk and walks back up to it", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openRoom(page);
    const hint = page.getByRole("button", { name: "to walk around" });
    await expect(hint).toHaveText("WASDto walk around");
    // Held down all the way, as people do.
    await page.keyboard.down("w");
    await expect(goal(page)).toHaveText("Order something at a kiosk", { timeout: 20_000 });
    await expect(hint).toBeHidden();
    await expect(prompt(page)).toHaveText("EUse the kiosk", { timeout: 20_000 });
    await page.keyboard.up("w");
    await page.keyboard.press("e");
    await expectAtKiosk(page);
  });

  test("going back to work leaves no trace", async ({ page }) => {
    await openRoom(page);
    await markDocument(page);
    await page.getByRole("button", { name: "Look around" }).click();
    await expect(goal(page)).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => document.exitPointerLock());
    await page.locator(".diner__hud").getByRole("button", { name: "Back to work" }).click();
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Industrial Hardware & Engineering Supply");
    await expect(page.locator(".topbar")).toBeVisible();
    await expect(page.locator("html")).toHaveCSS("overflow-y", "scroll"); // as on every page of the shop
    await expectNoReload(page);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 360, height: 560 }, deviceScaleFactor: 0.25, hasTouch: true, isMobile: true });

    test("the left thumb walks and a tap uses", async ({ page }) => {
      await openRoom(page);
      await page.getByRole("button", { name: "Look around" }).tap();
      await expect(goal(page)).toBeVisible({ timeout: 20_000 });
      const cdp = await page.context().newCDPSession(page);
      const touch = (type: string, y?: number) =>
        cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: y === undefined ? [] : [{ x: 90, y }] });
      await touch("touchStart", 420);
      await touch("touchMove", 380);
      await touch("touchMove", 340);
      await expect(prompt(page)).toHaveText("Use the kiosk", { timeout: 20_000 });
      await touch("touchEnd");
      await expect(page.getByText("Left thumb walks, right thumb looks")).toBeVisible();
      await prompt(page).tap();
      await expectAtKiosk(page);
    });
  });
});
