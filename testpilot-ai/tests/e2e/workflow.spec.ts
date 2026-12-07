import { expect, test, type Page } from "@playwright/test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

test.describe.configure({ mode: "serial" });
// Own account on the same database (dashboard.spec.ts created the admin first; registration is closed afterwards),
// so sign in as that admin.
const USER = "e2e-admin", PASS = "e2e-password-12345";
const dir = mkdtempSync(join(tmpdir(), "tp-e2e-zip-"));
const good = join(dir, "site.zip"), evil = join(dir, "evil.zip"), fake = join(dir, "fake.zip");
// Fixture archives are produced by the same helpers the unit tests use (run through tsx: they are ES modules).
const script = join(dir, "make-zips.mts");
writeFileSync(script, [
  'import { writeFileSync } from "node:fs";',
  `import { zipFixture } from ${JSON.stringify(resolve("tests/helpers/fixtures.ts"))};`,
  `import { buildZip } from ${JSON.stringify(resolve("tests/helpers/zip-builder.ts"))};`,
  `writeFileSync(${JSON.stringify(good)}, zipFixture("demo-static-site"));`,
  `writeFileSync(${JSON.stringify(evil)}, buildZip([{ name: "../evil.txt", data: "x" }]));`,
  `writeFileSync(${JSON.stringify(fake)}, "this is not a zip");`,
].join("\n"));
execFileSync("npx", ["tsx", script], { stdio: "inherit" });

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Username").fill(USER); await page.getByLabel("Password").fill(PASS);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /Dashboard|لوحة التحكم/ })).toBeVisible();
}

test("upload rejects unsafe archives with clear messages", async ({ page }) => {
  await login(page);
  await page.goto("/projects/new");
  await page.getByLabel("Project name").fill("Workflow Demo");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { name: "Workflow Demo" })).toBeVisible();
  await page.getByTestId("zip-input").setInputFiles(fake);
  await page.getByRole("button", { name: "Upload and analyze" }).click();
  await expect(page.getByText("The file is not a valid ZIP archive.")).toBeVisible();
  await page.getByTestId("zip-input").setInputFiles(evil);
  await page.getByRole("button", { name: "Upload and analyze" }).click();
  await expect(page.getByText("unsafe path")).toBeVisible();
  await expect(page.getByText("No source uploaded yet.")).toBeVisible();
});

test("full workflow: upload, plan, approve, run, defects, report", async ({ page }) => {
  test.setTimeout(240_000);
  await login(page);
  await page.goto("/projects");
  await page.getByRole("link", { name: /Workflow Demo/ }).first().click();
  await page.getByTestId("zip-input").setInputFiles(good);
  await page.getByRole("button", { name: "Upload and analyze" }).click();
  await expect(page.getByText(/#1 /)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Static|HTML/i).first()).toBeVisible();

  await page.getByRole("button", { name: "Create test plan" }).click();
  await expect(page.getByRole("heading", { name: "Test plans" })).toBeVisible();
  await page.getByRole("button", { name: "Approve plan" }).click();
  await expect(page.getByRole("heading", { name: "Start a test run" })).toBeVisible();
  await page.getByLabel("security", { exact: true }).check();
  await page.getByRole("button", { name: "Start run" }).click();

  await expect(page).toHaveURL(/\/test-runs\//);
  await expect(page.getByText("Completed", { exact: true }).first()).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("progress")).toContainText(/\d+ of \d+ tests executed/);
  await expect(page.getByText("Test results")).toBeVisible();
  await expect(page.getByText("A successful automated test run does not guarantee")).toBeVisible();

  await page.getByRole("button", { name: "Generate JSON" }).click();
  await expect(page.getByRole("link", { name: /Download JSON/ })).toBeVisible();
  await page.goto("/reports");
  await expect(page.getByRole("link", { name: "Download" }).first()).toBeVisible();
  await page.goto("/");
  await expect(page.getByText("Recent runs")).toBeVisible();
});

test("settings shows the real execution environment", async ({ page }) => {
  await login(page);
  await page.goto("/settings");
  await expect(page.getByTestId("isolation")).toContainText(/Available|Unavailable/);
  await expect(page.getByText("Disabled (default)")).toBeVisible();
});

test("new screens fit a 320px Arabic viewport", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await login(page);
  await page.getByRole("button", { name: /Menu|القائمة/ }).first().click().catch(() => {});
  await page.goto("/settings");
  for (const path of ["/test-runs", "/defects", "/reports", "/test-plans", "/settings"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});
