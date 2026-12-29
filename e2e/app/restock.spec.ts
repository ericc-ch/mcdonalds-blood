import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, PART, proxyHeaders, test } from "./helpers";

// Uses its own server, because the test has to edit the database while the server is stopped.
const PORT = 3101;
const DB = "target/e2e-restock.sqlite";
const url = (path: string) => `http://localhost:${PORT}${path}`;

let server: ChildProcess;
async function start() {
  server = spawn("./target/mcdonnell-server", { env: { ...process.env, PORT: String(PORT), CATALOG_DB: DB }, stdio: "ignore" });
  await expect.poll(() => fetch(url("/api/health")).then((r) => r.ok, () => false), { timeout: 25_000 }).toBe(true);
}
async function stop() {
  server.kill();
  await once(server, "exit");
}

test("ordered stock comes back the next day", async ({ request }) => {
  for (const suffix of ["", "-wal", "-shm"]) rmSync(DB + suffix, { force: true });
  await start();
  try {
    const stock = async () => (await (await request.get(url(`/api/stock/${PART}`))).json()).total_packs;
    const full = await stock();
    const headers = { ...proxyHeaders(), "Content-Type": "application/x-www-form-urlencoded" };
    await request.post(url("/cart/add"), { headers, data: `part=${PART}&qty=5` });
    await request.post(url("/checkout"), { headers, data: "customer_name=Test&address=1+Test+St,+Chicago,+IL+60601" });
    expect(await stock()).toBe(full - 5);

    await stop();
    const db = new DatabaseSync(DB);
    db.exec("UPDATE daily_sales SET day = day - 1");
    db.close();
    await start();
    expect(await stock()).toBe(full);
  } finally {
    await stop();
  }
});
