import { defineConfig, devices } from "@playwright/test";

// Checks the public site after a deploy. Only reads pages: no carts, accounts or orders.
export default defineConfig({
  testDir: "e2e/live",
  outputDir: "target/e2e-live",
  retries: 1,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    channel: "chromium", // the full browser, not the cut-down headless one
    baseURL: "https://mcmaster.ericc.ch",
    launchOptions: {
      args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
      env: { ...process.env, WAYLAND_DISPLAY: undefined }, // see playwright.config.ts
    },
  },
});
