import type { Page } from "@playwright/test";

/** Collects script errors and failed requests on a page. `allowed` lists the statuses a test expects. */
export function watchForFailures(page: Page, allowed: number[] = []): string[] {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(`script error: ${error.message}`));
  page.on("console", (message) => {
    // The browser also logs failed requests here, which the response check below covers.
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
      failures.push(`console error: ${message.text()}`);
    }
  });
  page.on("response", (response) => {
    if (response.status() >= 400 && !allowed.includes(response.status())) {
      failures.push(`${response.status()} ${response.url()}`);
    }
  });
  return failures;
}
