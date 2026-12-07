import { expect, test, type Page } from "@playwright/test";

// Tests run serially against one fresh database: the first account becomes admin.
test.describe.configure({ mode: "serial" });

const USER = "e2e-admin";
const PASS = "e2e-password-12345";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Username").fill(USER);
  await page.getByLabel("Password").fill(PASS);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /Dashboard|لوحة التحكم/ })).toBeVisible();
}

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("unauthenticated visitors are sent to login", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Create the administrator account" })).toBeVisible();
});

test("first-run setup creates the admin and signs in", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Username").fill(USER);
  await page.getByLabel("Password").fill("short");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/login$/); // blocked by validation
  await page.getByLabel("Password").fill(PASS);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
});

test("dashboard shows real zero state and marks unimplemented metrics as unavailable", async ({ page }) => {
  await login(page);
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await expect(page.getByText("No projects yet.")).toBeVisible();
  await expect(page.getByText("Not available yet")).toHaveCount(4);
  await expect(page.getByText("Test execution is not implemented yet")).toBeVisible();
  await expect(page.getByText("No test runs yet.")).toBeVisible();
});

test("project lifecycle: create, search, edit, delete", async ({ page }) => {
  await login(page);
  await page.goto("/projects/new");
  await page.getByLabel("Project name").fill("Shop Demo");
  await page.getByLabel("Description").fill("My shop");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { name: "Shop Demo" })).toBeVisible();
  await expect(page.getByText("Not analyzed yet. Project analysis is planned for Phase 2.")).toBeVisible();

  // duplicate name is rejected with a clear message
  await page.goto("/projects/new");
  await page.getByLabel("Project name").fill("Shop Demo");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByText("A project with this name already exists.")).toBeVisible();

  await page.goto("/projects");
  await expect(page.getByText("1 total")).toBeVisible();
  await page.getByRole("searchbox").fill("nomatch");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByText("No projects match.")).toBeVisible();
  await page.getByRole("searchbox").fill("shop");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("link", { name: /Shop Demo/ }).click();

  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Project name").fill("Shop Renamed");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Shop Renamed" })).toBeVisible();

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByText("No projects match.")).toBeVisible();
});

test("unimplemented features are labelled, not faked", async ({ page }) => {
  await login(page);
  await page.goto("/coming/test-runs");
  await expect(page.getByRole("heading", { name: "Not implemented yet" })).toBeVisible();
  await expect(page.getByText("planned for Phase 3")).toBeVisible();
});

test("Arabic switches to RTL and back to LTR", async ({ page }) => {
  await login(page);
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await page.getByRole("button", { name: "Language" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await expect(page.getByRole("heading", { name: "لوحة التحكم" })).toBeVisible();
  await expect(page.getByText("غير متاح بعد").first()).toBeVisible();
  await page.getByRole("button", { name: "اللغة" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
});

test("dark theme toggles", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "Theme" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByRole("button", { name: "Theme" }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
});

for (const [name, size] of [["small phone", { width: 320, height: 640 }], ["phone", { width: 390, height: 844 }], ["tablet", { width: 768, height: 1024 }]] as const) {
  for (const lang of ["en", "ar"] as const) {
    test(`responsive: no horizontal overflow on ${name} (${lang})`, async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: size });
      await ctx.addCookies([{ name: "tp_lang", value: lang, url: "http://127.0.0.1:3100" }]);
      const page = await ctx.newPage();
      await page.goto("/login");
      await noHorizontalOverflow(page);
      await page.locator("input").first().fill(USER);
      await page.locator('input[type="password"]').fill(PASS);
      await page.locator("form button").click();
      await page.waitForURL("/");
      for (const path of ["/", "/projects", "/projects/new", "/settings", "/coming/defects"]) {
        await page.goto(path);
        await page.waitForSelector("main h1");
        await noHorizontalOverflow(page);
      }
      if (size.width < 768) { // mobile menu is reachable and holds the preferences
        await page.goto("/");
        await page.locator("header button[aria-controls=mobile-menu]").click();
        await expect(page.locator("#mobile-menu").getByRole("link").first()).toBeVisible();
        await expect(page.locator("#mobile-menu").getByRole("button").first()).toBeVisible();
      }
      await ctx.close();
    });
  }
}

test("logout ends the session", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/projects");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});
