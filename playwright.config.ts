import { defineConfig, devices } from "@playwright/test";

// Tests every feature against a local server with a fresh database. Run `sh scripts/build.sh` first.
const PORT = 3100;

export default defineConfig({
  testDir: "e2e/app",
  outputDir: "target/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    channel: "chromium", // the full browser, not the cut-down headless one
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    // Software rendering, so the 3D viewer also works without a graphics card.
    launchOptions: {
      args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
      // On a Wayland desktop, Chromium asks the software renderer for Wayland support, which it does not have.
      env: { ...process.env, WAYLAND_DISPLAY: undefined },
    },
  },
  webServer: {
    // The server fills an empty database when it starts.
    command: "rm -f target/e2e.sqlite* && exec ./target/mcdonnell-server",
    env: { PORT: String(PORT), CATALOG_DB: "target/e2e.sqlite" },
    url: `http://localhost:${PORT}/api/health`,
    timeout: 60_000,
    reuseExistingServer: false,
  },
});
