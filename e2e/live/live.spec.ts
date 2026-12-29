import { expect, test } from "@playwright/test";
import { watchForFailures } from "../failures";

const PART = "/p/91251A102";
const SCREWS = "/c/fasteners/socket-head-screws";

test("pages load completely from the server, not the cache", async ({ page, baseURL }) => {
  const failures = watchForFailures(page);
  // A new parameter on every request makes Cloudflare ask the server, so this sees the version just deployed.
  const stamp = Date.now();
  await page.route(`${baseURL}/**`, (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("fresh", String(stamp));
    return route.continue({ url: url.href });
  });

  await page.goto("/");
  await expect(page.locator(".photo-card, .cat-rail__link").first()).toBeVisible();

  await page.goto(SCREWS);
  await page.locator(".facet-item", { hasText: "Brass" }).click();
  await expect(page).toHaveURL(`${SCREWS}?mat=Brass`);
  await expect(page.locator(".active-filter-btn")).toHaveText("Material: Brass ×");

  await page.goto(PART);
  await expect(page.locator(".wh-row")).toHaveCount(5);
  const viewer = page.waitForResponse(/cad3d\.wasm/);
  await page.getByRole("tab", { name: "3D Interactive" }).click();
  await expect(page.locator("canvas")).toBeVisible();
  const { responseBodySize } = await (await viewer).request().sizes();
  expect(responseBodySize, "the Docker build once made the viewer 115 KB instead of 85").toBeLessThan(100_000);

  await page.goto("/cart");
  await expect(page.getByRole("heading", { name: "Your order is empty" })).toBeVisible();
  const font = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  expect(font, "the stylesheet applies").toContain("Helvetica Neue");
  expect(failures).toEqual([]);
});

test("Cloudflare caches shared pages and never visitor pages", async ({ request }) => {
  const cache = async (path: string) => (await request.get(path)).headers()["cf-cache-status"];
  await expect.poll(() => cache(PART)).toBe("HIT");
  for (const path of ["/cart", "/orders", "/login", "/api/session"]) expect(await cache(path), path).not.toBe("HIT");
});

test("Cloudflare keeps the current scripts for good and no page from before the deploy", async ({ request }) => {
  const script = async (path: string) => (await (await request.get(path)).text()).match(/"(\/nav\.js\?v=[0-9a-f]+)"/)![1]!;
  const current = await script(`/?fresh=${Date.now()}`);
  for (const path of ["/", "/c/fasteners", SCREWS, PART]) expect(await script(path), path).toBe(current);

  const headers = async () => (await request.get(current)).headers();
  await expect.poll(async () => (await headers())["cf-cache-status"]).toBe("HIT");
  expect((await headers())["cache-control"]).toContain("immutable");
});

test("the server only answers through Cloudflare", async ({ request }) => {
  expect((await request.get("https://mcdonnell.fly.dev/")).status()).toBe(403);
});

test("link previews are images", async ({ page, request }) => {
  await page.goto(PART);
  const image = await page.locator('meta[property="og:image"]').getAttribute("content");
  const response = await request.get(image!);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("image/png");
});
