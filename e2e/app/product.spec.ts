import type { Page } from "@playwright/test";
import { cents, expect, follow, hold, OTHER_PART, PART, rows, SCREWS, test, total } from "./helpers";

test("the product page agrees with the parts table", async ({ page }) => {
  await page.goto(`/s?q=${PART}`);
  const [row] = await rows(page);
  await page.goto(`/p/${PART}`);
  expect(cents(await page.locator(".buy-price").innerText())).toBe(row!.price);
  const sheet = page.locator(".kv-table");
  for (const value of [PART, row!.size, row!.length, row!.material, row!.finish, row!.spec]) await expect(sheet).toContainText(value);
});

test("volume prices are 8% and 15% off", async ({ page }) => {
  await page.goto(`/p/${PART}`);
  const price = cents(await page.locator(".buy-price").innerText());
  const tiers = (await page.locator(".vol-table .num-col").allInnerTexts()).map(cents);
  expect(tiers).toEqual([price, Math.round((price * 92) / 100), Math.round((price * 85) / 100)]);
});

test("a ZIP code picks the nearest warehouse and is remembered", async ({ page }) => {
  await page.goto(`/p/${PART}`);
  await expect(page.locator(".wh-row")).toHaveCount(5);
  await page.getByLabel("Destination US ZIP code").fill("90210");
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.locator(".wh-row--nearest")).toContainText("Santa Fe Springs, CA");
  await expect(page.locator("#wh-eta-line")).toContainText("Same-Day Courier");

  await page.goto(`/p/${OTHER_PART}`);
  await expect(page.getByLabel("Destination US ZIP code")).toHaveValue("90210");
  await expect(page.locator("#wh-eta-line")).toContainText("Santa Fe Springs, CA");
});

test("a slow first stock answer does not undo a ZIP code", async ({ page }) => {
  const release = await hold(page, /\/api\/stock\/\w+$/);
  await page.goto(`/p/${PART}`);
  const zip = page.getByLabel("Destination US ZIP code");
  await zip.fill("90210");
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.locator(".wh-row--nearest")).toContainText("Santa Fe Springs, CA");
  const late = page.waitForResponse(/\/api\/stock\/\w+$/);
  release();
  await (await late).finished();
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
  await expect(page.locator(".wh-row--nearest")).toContainText("Santa Fe Springs, CA");
  await expect(zip).toHaveValue("90210");
});

test("the drawing, related parts and shortcuts work", async ({ page }) => {
  await page.goto(`/p/${PART}`);
  const drawing = page.locator("#cad-2d-view");
  await expect(drawing).toBeVisible();
  const width = () => page.evaluate(() => (document.querySelector("img#cad-2d-view, #cad-2d-view img") as HTMLImageElement).naturalWidth);
  await expect.poll(width).toBeGreaterThan(0);

  await follow(page, page.getByRole("link", { name: /^Compare all #6-32/ }));
  for (const row of await rows(page)) expect(row.size).toBe("#6-32");
  expect(await total(page)).toBeGreaterThan(60);

  await page.goto(`/p/${PART}`);
  await follow(page, page.getByRole("link", { name: "Open in Bulk Quick Order" }));
  await expect(page.locator("#bom-textarea")).toHaveValue(`${PART}, 1`);

  await page.goto(`/p/${PART}`);
  for (const text of await page.locator(".related-card__name").allInnerTexts()) expect(text).toContain("#6-32");
  const related = page.locator(".related-card").first();
  const part = await related.locator(".part-link").innerText();
  await follow(page, related);
  await expect(page).toHaveURL(`/p/${part}`);
});

test("CAD files of every kind of part are complete", async ({ request }) => {
  const home = await (await request.get("/")).text();
  const categories = [...new Set([...home.matchAll(/href="(\/c\/[^"/]+)"/g)].map((m) => m[1]!))];
  let checked = 0;
  for (const category of categories) {
    const hub = await (await request.get(category)).text();
    for (const sub of new Set([...hub.matchAll(new RegExp(`href="(${category}/[^"]+)"`, "g"))].map((m) => m[1]!))) {
      const part = (await (await request.get(sub)).text()).match(/href="\/p\/([^"]+)"/)![1]!;

      const stl = await (await request.get(`/cad/${part}.stl`)).text();
      const vertices = [...stl.matchAll(/vertex (\S+) (\S+) (\S+)/g)].map((m) => m.slice(1, 4).map(Number));
      expect(stl, part).toMatch(/^solid [\s\S]*endsolid/);
      expect(vertices.length / 3, part).toBe(stl.match(/facet normal/g)!.length);
      expect(vertices.flat().every(Number.isFinite), part).toBe(true);
      for (const axis of [0, 1, 2]) {
        const values = vertices.map((v) => v[axis]!);
        expect(Math.max(...values) - Math.min(...values), `${part} has a size on axis ${axis}`).toBeGreaterThan(0);
      }

      const dxf = (await (await request.get(`/cad/${part}.dxf`)).text()).trim().split(/\r?\n/).map((line) => line.trim());
      expect(dxf.length % 2, `${part}.dxf is pairs of code and value`).toBe(0);
      expect(dxf.slice(-2), part).toEqual(["0", "EOF"]);
      expect(dxf, part).toContain("ENTITIES");

      const svg = await (await request.get(`/cad/${part}.svg`)).text();
      expect(svg, part).toMatch(/^(<\?xml[^>]*>\s*)?<svg[\s\S]*<\/svg>\s*$/);
      checked++;
    }
  }
  expect(checked).toBe(48);
});

test("a download gets the part's file name", async ({ page }) => {
  await page.goto(`/p/${PART}`);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "3D Model (.STL)" }).click()]);
  expect(download.suggestedFilename()).toBe(`${PART}.stl`);
});

test.describe("3D viewer", () => {
  const open = async (page: Page) => {
    await page.goto(`/p/${PART}`);
    await page.getByRole("tab", { name: "3D Interactive" }).click();
    await expect(page.locator("canvas")).toBeVisible();
    await expect.poll(() => shades(page), "the part is drawn").toBeGreaterThan(5);
  };
  /** How many different colours are on the canvas: one means it is empty. */
  const shades = async (page: Page) => {
    const png = (await page.locator("canvas").screenshot()).toString("base64");
    return page.evaluate(async (data) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      context.drawImage(image, 0, 0);
      return new Set(new Uint32Array(context.getImageData(0, 0, image.width, image.height).data.buffer)).size;
    }, png);
  };

  test("draws the part, and dragging, views and zoom change it", async ({ page }) => {
    await open(page);
    const canvas = page.locator("canvas");
    let last = await canvas.screenshot();
    const expectChange = async (what: string) => {
      await expect.poll(async () => (await canvas.screenshot()).equals(last), what).toBe(false);
      last = await canvas.screenshot();
    };
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 40, { steps: 6 });
    await page.mouse.up();
    await expectChange("dragging");
    for (const name of ["Side", "End", "Angled", "Zoom in", "Zoom out"]) {
      await page.getByRole("button", { name, exact: true }).click();
      await expectChange(name);
    }
  });

  test("is drawn before the click when the pointer rests on its tab", async ({ page }) => {
    await page.goto(`/p/${PART}`);
    await page.getByRole("tab", { name: "3D Interactive" }).hover();
    await expect(page.locator("#cad-3d-slot [data-ready]")).toBeAttached();
    await expect(page.locator("canvas")).toBeHidden();
    await page.getByRole("tab", { name: "3D Interactive" }).click();
    await expect(page.locator("canvas")).toBeVisible({ timeout: 100 });
    expect(await shades(page)).toBeGreaterThan(5);
  });

  test("has the model before anyone asks for it", async ({ page }) => {
    const model = page.waitForResponse(/\/cad\/\w+\.stl$/);
    await page.goto(`/p/${PART}`);
    expect((await model).ok()).toBe(true);
  });

  test("keeps the drawing until the part is drawn, and moves nothing", async ({ page }) => {
    const release = await hold(page, /\.(wasm|stl)$/);
    await page.goto(`/p/${PART}`);
    const box = page.locator(".cad-box");
    const before = await box.boundingBox();
    await page.getByRole("tab", { name: "3D Interactive" }).click();
    const drawing = page.locator("#cad-2d-view");
    await expect(drawing).toBeVisible();
    expect(await box.boundingBox()).toEqual(before);
    release();
    await expect(page.locator("canvas")).toBeVisible();
    await expect(drawing).toBeHidden();
    expect(await box.boundingBox()).toEqual(before);
  });

  test.describe("when the model is missing", () => {
    test.use({ allowedStatuses: [404] });
    test("says so", async ({ page }) => {
      await page.route(/\.stl$/, (route) => route.fulfill({ status: 404 }));
      await page.goto(`/p/${PART}`);
      await page.getByRole("tab", { name: "3D Interactive" }).click();
      await expect(page.getByText("The 3D model could not be loaded.")).toBeVisible();
    });
  });

  test("closes, reopens, and survives leaving the page", async ({ page }) => {
    await open(page);
    await page.getByRole("tab", { name: "2D Drawing" }).click();
    await expect(page.locator("canvas")).toBeHidden();
    await expect(page.locator("#cad-2d-view")).toBeVisible();
    await page.getByRole("tab", { name: "3D Interactive" }).click();
    await expect.poll(() => shades(page)).toBeGreaterThan(5);
    await follow(page, page.locator(".breadcrumbs").getByRole("link", { name: "Socket Head Screws" }));
    await expect(page).toHaveURL(SCREWS);
    await expect(page.locator("canvas")).toHaveCount(0);
  });
});
