import type { Page } from "@playwright/test";
import { expect, expectNoReload, follow, markDocument, type Row, rows, SCREWS, test, total } from "./helpers";

const group = (page: Page, title: string) =>
  page.locator(".facet-group").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

/** Picks the nth usable option of a filter group and returns its name and advertised count. */
async function pick(page: Page, title: string, nth = 1) {
  const option = group(page, title).locator("a.facet-item").nth(nth);
  const name = await option.locator(".facet-item__label").innerText();
  const count = Number((await option.locator(".facet-item__count").innerText()).replaceAll(",", ""));
  await follow(page, option);
  return { name, count };
}

const columns: Record<string, keyof Row> = { Material: "material", "Thread Size": "size", "Finish / Treatment": "finish" };

test("each filter shows as many parts as it promises, and only matching ones", async ({ page }) => {
  await page.goto(SCREWS);
  const titles = await page.locator(".facet-group__title").allInnerTexts();
  expect(titles.length).toBeGreaterThanOrEqual(6);
  for (const title of titles.map((t) => t.trim())) {
    await page.goto(SCREWS);
    const everything = await total(page);
    const { name, count } = await pick(page, title, 0);
    expect(count, title).toBeLessThan(everything);
    expect(await total(page), title).toBe(count);
    const column = Object.entries(columns).find(([t]) => t.toLowerCase() === title.toLowerCase())?.[1];
    if (column) for (const row of await rows(page)) expect(row[column]).toBe(name);
  }
});

test("the filters of a page account for every part", async ({ page }) => {
  await page.goto(SCREWS);
  const everything = await total(page);
  for (const title of ["System of Measurement", "Material", "Thread Size", "Head Style", "Finish / Treatment"]) {
    const counts = await group(page, title).locator(".facet-item__count").allInnerTexts();
    expect(counts.reduce((sum, count) => sum + Number(count.replaceAll(",", "")), 0), title).toBe(everything);
  }
});

test("filters combine, and come off one at a time or all at once", async ({ page }) => {
  await page.goto(SCREWS);
  const everything = await total(page);
  await markDocument(page);
  const material = await pick(page, "Material");
  const finish = await pick(page, "Finish / Treatment", 0);
  expect(await total(page)).toBe(finish.count);
  expect(finish.count).toBeLessThan(material.count);
  for (const row of await rows(page)) {
    expect(row.material).toBe(material.name);
    expect(row.finish).toBe(finish.name);
  }

  await follow(page, page.getByRole("link", { name: `Finish: ${finish.name} ×` }));
  expect(await total(page)).toBe(material.count);
  await follow(page, page.getByRole("link", { name: "Clear all" }));
  expect(await total(page)).toBe(everything);

  await page.goBack();
  await expect(page.locator(".active-filter-btn")).toHaveCount(1);
  expect(await total(page)).toBe(material.count);
  await expectNoReload(page);
});

/** Turns "#4-40", "1/4"-20", "M6 x 1.0", "1-1/2"" and "16 mm" into millimetres. */
function millimetres(label: string): number {
  const gauge = label.match(/^#(\d+)/);
  if (gauge) return (0.06 + 0.013 * Number(gauge[1])) * 25.4;
  const metric = label.match(/^M?([\d.]+)(?: x| mm)/);
  if (metric) return Number(metric[1]);
  const inch = label.match(/^(?:(\d+)-)?(\d+)(?:\/(\d+))?"/);
  if (!inch) throw new Error(`cannot read the size "${label}"`);
  return (Number(inch[1] ?? 0) + Number(inch[2]) / Number(inch[3] ?? 1)) * 25.4;
}

const sorts: [string, (row: Row) => number][] = [
  ["Price ↑", (row) => row.price],
  ["Price ↓", (row) => -row.price],
  ["Size ↑", (row) => millimetres(row.size)],
  ["Length ↑", (row) => millimetres(row.length)],
];
for (const [label, key] of sorts) {
  test(`sorting by ${label} orders the parts across pages`, async ({ page }) => {
    await page.goto(SCREWS);
    await follow(page, page.getByRole("link", { name: label }));
    await expect(page.locator(".sort-btn.is-active")).toHaveText(label);
    const first = await rows(page);
    await follow(page, page.getByRole("link", { name: "Next →" }));
    const keys = [...first, ...(await rows(page))].map(key);
    expect(keys).toHaveLength(120);
    for (let i = 1; i < keys.length; i++) expect(keys[i]! + 0.05).toBeGreaterThanOrEqual(keys[i - 1]!);
  });
}

test("pages follow each other without repeating parts", async ({ page }) => {
  await page.goto(SCREWS);
  const first = (await rows(page)).map((row) => row.part);
  await follow(page, page.getByRole("link", { name: "Next →" }));
  await expect(page.locator(".page-info")).toHaveText(/^Page 2 of /);
  const second = (await rows(page)).map((row) => row.part);
  expect(new Set([...first, ...second]).size).toBe(120);
  await follow(page, page.getByRole("link", { name: "← Previous" }));
  expect((await rows(page)).map((row) => row.part)).toEqual(first);
});

test("a page past the end shows the last page", async ({ page }) => {
  await page.goto(`${SCREWS}?page=16000`);
  const [, current, last] = (await page.locator(".page-info").innerText()).match(/Page (\d+) of (\d+)/)!;
  expect(current).toBe(last);
  const past = await rows(page);
  await page.goto(`${SCREWS}?page=${last}`);
  expect(past).toEqual(await rows(page));
  await expect(page.getByRole("link", { name: "Next →" })).toHaveCount(0);
});

test("the database gives the same results as the in-memory index", async ({ page }) => {
  for (const query of [
    "",
    "page=3",
    "mat=Brass",
    "sys=Metric&page=2",
    "stock=1&fin=Plain",
    "size=%234-40&sort=price_desc",
    "sort=price_asc&page=2",
    "mat=Nope",
    "page=16000",
  ]) {
    await page.goto(`${SCREWS}?${query}`);
    const memory = [await total(page), await rows(page)];
    await page.goto(`${SCREWS}?${query}&mode=db`);
    await expect(page.locator(".unit-notice")).toContainText("Live bsqlite SQL query");
    expect([await total(page), await rows(page)], query).toEqual(memory);
  }
});
