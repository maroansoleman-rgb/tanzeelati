import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "testpilot-e2e-"));
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined; // unset => Playwright's own browser (npx playwright install chromium)

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: "http://127.0.0.1:3100", launchOptions: { executablePath, args: ["--no-sandbox"] }, trace: "off" },
  webServer: [
    {
      // Fresh temporary database on every run; production-like password auth.
      command: "npx tsx apps/api/src/main.ts",
      url: "http://127.0.0.1:4000/api/health",
      env: { TESTPILOT_DATA_DIR: dataDir, TESTPILOT_AUTH_MODE: "password", TESTPILOT_API_PORT: "4000" },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: "npm run build -w @testpilot/dashboard && npx next start apps/dashboard -p 3100 -H 127.0.0.1",
      url: "http://127.0.0.1:3100/login",
      env: { TESTPILOT_API_URL: "http://127.0.0.1:4000" },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
