import { randomUUID } from "node:crypto";
import { type BrowserContext, test as base, expect, type Locator, type Page } from "@playwright/test";
import { watchForFailures } from "../failures";

/**
 * What Cloudflare and Fly add to every request. The live site once answered 431 to browsers only, because
 * these plus the browser's own headers were too many.
 */
export function proxyHeaders(): Record<string, string> {
  const ip = `test-${randomUUID()}`; // its own address, so tests do not share the login limit
  return {
    "CDN-Loop": "cloudflare; loops=1",
    "CF-Connecting-IP": ip,
    "CF-IPCountry": "US",
    "CF-Ray": "8f0000000000abcd-IAD",
    "CF-Visitor": '{"scheme":"https"}',
    "Fly-Client-IP": "203.0.113.7",
    "Fly-Forwarded-Port": "443",
    "Fly-Forwarded-Proto": "https",
    "Fly-Forwarded-SSL": "on",
    "Fly-Region": "iad",
    "Fly-Request-Id": "01TEST-iad",
    "Fly-Traceparent": "00-00000000000000000000000000000001-0000000000000001-00",
    "Fly-Tracestate": "",
    Via: "2 fly.io",
    "X-Forwarded-For": "203.0.113.7, 203.0.113.8",
    "X-Forwarded-Port": "443",
    "X-Forwarded-Proto": "https",
    "X-Forwarded-SSL": "on",
    "X-Origin-Key": "unused-locally",
    "X-Request-Start": "t=1798500000000000",
  };
}

/** Makes a browser context look like a visitor who comes through Cloudflare. */
export async function actAsVisitor(context: BrowserContext) {
  const extra = proxyHeaders();
  await context.route("http://localhost:*/**", (route) =>
    route.continue({ headers: { ...route.request().headers(), ...extra } }),
  );
  // The tests do not depend on Google. Fallback fonts are fine.
  await context.route("https://fonts.googleapis.com/**", (route) => route.fulfill({ contentType: "text/css", body: "" }));
}

type Options = { allowedStatuses: number[] };

/** Every test fails if its page has a script error or a failed request. */
export const test = base.extend<Options & { noFailures: void }>({
  allowedStatuses: [[], { option: true }],
  context: async ({ context }, use) => {
    await actAsVisitor(context);
    await use(context);
  },
  noFailures: [
    async ({ page, allowedStatuses }, use) => {
      const failures = watchForFailures(page, allowedStatuses);
      await use();
      expect(failures, "script errors and failed requests").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export const SCREWS = "/c/fasteners/socket-head-screws";
/** In stock at several warehouses, and $27.98 a pack. */
export const PART = "91251A102";
export const OTHER_PART = "91251A103";

export const cents = (text: string) => {
  const match = text.match(/\$([\d,]+)\.(\d\d)/);
  if (!match) throw new Error(`no price in "${text}"`);
  return Number(match[1]!.replaceAll(",", "")) * 100 + Number(match[2]);
};

export type Row = { part: string; size: string; length: string; material: string; spec: string; finish: string; price: number };

/** The rows of the parts table on a category or search page. */
export async function rows(page: Page): Promise<Row[]> {
  const cells = await page.locator(".spec-row").evaluateAll((trs) =>
    trs.map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent!.trim())),
  );
  return cells.map((c) => ({
    part: c[0]!.replace(/2-day$/, ""),
    size: c[1]!,
    length: c[2]!,
    material: c[3]!,
    spec: c[4]!,
    finish: c[5]!,
    price: cents(c[8]!),
  }));
}

/** The number in "Showing 1–60 of 4,165 SKUs". */
export async function total(page: Page): Promise<number> {
  const text = await page.locator(".match-summary").innerText();
  return Number(text.match(/of ([\d,]+) SKUs/)![1]!.replaceAll(",", ""));
}

/** Clicks a link that swaps the page content, and waits for the new content. */
export async function follow(page: Page, link: Locator) {
  const old = await page.locator("#app-main").elementHandle();
  await link.click();
  await page.waitForFunction((el) => !el!.isConnected, old);
}

/** Holds back requests to `url` until the returned function is called. */
export async function hold(page: Page, url: RegExp): Promise<() => void> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(url, async (route) => {
    await released;
    await route.fallback();
  });
  return release;
}

/** Marks the document, so `expectNoReload` can tell a content swap from a page load. */
export const markDocument = (page: Page) => page.evaluate(() => void ((window as any).marked = true));
export const expectNoReload = async (page: Page) =>
  expect(await page.evaluate(() => (window as any).marked), "page did not reload").toBe(true);

export const cartCount = (page: Page) => page.locator("#header-cart-count");

export async function addToCart(page: Page, part: string, packs: number) {
  await page.goto(`/p/${part}`);
  await page.getByLabel("Packs").fill(String(packs));
  await page.getByRole("button", { name: "Add to Order" }).click();
  await expect(page.getByRole("button", { name: "Added ✓" })).toBeVisible();
}

/** Without WebGL2 the kiosk stays the drawing that every visitor starts with. */
export const withoutWebGL = (page: Page) =>
  page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext as (type: string, options?: object) => RenderingContext | null;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, options?: object) {
      return type === "webgl2" ? null : getContext.call(this, type, options);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
