// Tester A (Part A of the manual testing guide), run with Playwright in Microsoft Edge.
// Every test is named after its checklist id; fixtures.ts saves one screenshot per test into ../../../Tester-A.
// Local only: frontend/tester-a/ is listed in .git/info/exclude, never committed.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  outputDir: "./.results",
  timeout: 300_000,
  expect: { timeout: 15_000 },
  workers: 2,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: "./.results/report.json" }]],
  use: {
    baseURL: "http://localhost:3001",
    channel: "msedge",
    viewport: { width: 1440, height: 900 },
    actionTimeout: 45_000,
    navigationTimeout: 60_000,
    locale: "en-US",
    // headed so the user can watch the run; a short slowMo makes each step visible
    headless: process.env.HEADLESS === "1",
    launchOptions: { slowMo: process.env.HEADLESS === "1" ? 0 : 120 },
  },
});
