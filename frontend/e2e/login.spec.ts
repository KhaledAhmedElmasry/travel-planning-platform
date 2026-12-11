// P-02 Log in against the real backend with the demo user (npm run seed:demo).
// The password is read from backend/.env (DEMO_PASSWORD), never written in the repo.
// Only the success path runs here: wrong passwords would count towards the demo user's lockout (ACC-05).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { loginAsDemo } from "./support/login";

function demoPassword(): string {
  const env = readFileSync(join(__dirname, "..", "..", "backend", ".env"), "utf8");
  const line = env.split(/\r?\n/).find((l) => l.startsWith("DEMO_PASSWORD="));
  if (!line) throw new Error("DEMO_PASSWORD missing in backend/.env (run npm run seed:demo)");
  return line.slice("DEMO_PASSWORD=".length).trim();
}

// source: Excel ACC-04 - log in with email and password and land on the role's home page (user -> /home, team leader 23 Nov);
// Excel ACC-19 - tokens only in httpOnly cookies
test("the demo user logs in and lands on /home with httpOnly session cookies", async ({ page, context }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("demo.user@yallaway.local");
  await page.getByLabel("Password", { exact: false }).first().fill(demoPassword());
  await page.getByRole("button", { name: "Log in" }).click();

  // /home is Dynamic SSR with 6 backend calls (~2 s on Atlas); the 5 s default was flaky.
  await expect(page).toHaveURL(/\/home$/,{ timeout: 15_000 });
  const access = (await context.cookies()).find((c) => c.name === "access_token");
  expect(access?.httpOnly).toBe(true);
});

/** Fills the login form that is already open and submits it. */
async function submitLoginForm(page: Page) {
  await page.getByLabel("Email").fill("demo.user@yallaway.local");
  await page.getByLabel("Password", { exact: false }).first().fill(demoPassword());
  await page.getByRole("button", { name: "Log in" }).click();
}

// source: Requirements UPDATED.xlsx Mandatory ACC-19 "shall not store authentication tokens or user credentials in
// localStorage, sessionStorage or any other JavaScript-accessible storage ... the frontend shall obtain the current
// user from an /auth/me endpoint".
test("after login no token or password is in localStorage, sessionStorage or document.cookie", async ({ page, context }) => {
  await page.goto("/login");
  await submitLoginForm(page);
  await expect(page).toHaveURL(/\/home$/, { timeout: 15_000 });

  const cookies = await context.cookies();
  const secrets = [...cookies.filter((c) => ["access_token", "refresh_token"].includes(c.name)).map((c) => c.value), demoPassword()];
  expect(secrets.length, "access_token, refresh_token and the password").toBe(3);
  const stored = await page.evaluate(() => ({
    local: Object.entries(localStorage),
    session: Object.entries(sessionStorage),
    cookie: document.cookie,
  }));
  for (const [key, value] of [...stored.local, ...stored.session]) {
    expect(key, "a storage key that looks like a token").not.toMatch(/token|jwt|auth|password/i);
    for (const secret of secrets) expect(value, `storage value of "${key}"`).not.toContain(secret);
  }
  expect(stored.cookie).not.toContain("access_token");
  expect(stored.cookie).not.toContain("refresh_token");
});

// source: same ACC-19 sentence: the frontend obtains the current user from /auth/me. A public (cached) page
// cannot know the user on the server, so its header must ask GET /api/auth/me in the browser.
test("a public page's header asks GET /api/auth/me and shows the logged-in account", async ({ page }) => {
  await loginAsDemo(page, "demo.user@yallaway.local");
  // A published post page is cached (ISR) and gives its header no user; /blog itself is rendered per visitor.
  const list = await page.request.get("/api/posts?page=1");
  expect(list.ok()).toBe(true);
  const { items } = (await list.json()) as { items: { id: string }[] };
  expect(items.length).toBeGreaterThan(0);
  const me = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/me" && r.request().method() === "GET");

  await page.goto(`/blog/${items[0].id}`);

  expect((await me).status()).toBe(200);
  await expect(page.getByRole("button", { name: /^Account menu for / })).toBeVisible();
});

// source: Requirements UPDATED.xlsx Mandatory ACC-10 "send a guest who attempts a restricted action (book, review,
// post) to login and return them to that action afterwards". /account stands for the restricted page (not in source
// (Q0): which page the test uses).
test("a guest sent to login from a restricted page lands on that page after logging in", async ({ page }) => {
  await page.goto("/account");
  await expect(page).toHaveURL(/\/login\?returnTo=%2Faccount$/);

  await submitLoginForm(page);

  await expect(page).toHaveURL(/\/account$/, { timeout: 15_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
});

// source: ACC-10 sends the user back to a page of this site; an address on another site is not a page of this site
// and the user lands on the role's home page instead (not in source (Q0): open-redirect guard, home /home).
test("a returnTo that points to another site is ignored: the user lands on /home", async ({ page }) => {
  await page.goto("/login?returnTo=%2F%2Fevil.example.com");

  await submitLoginForm(page);

  await expect(page).toHaveURL(/\/home$/, { timeout: 15_000 });
});

// source: Requirements UPDATED.xlsx Mandatory ACC-06 "allow a logged-in user to log out, which clears the
// authentication cookies and revokes the refresh token on the server".
test("Log out in the profile menu clears both cookies and the old refresh token no longer works", async ({ page, context }) => {
  await page.goto("/login");
  await submitLoginForm(page);
  await expect(page).toHaveURL(/\/home$/, { timeout: 15_000 });
  const refresh = (await context.cookies()).find((c) => c.name === "refresh_token");
  expect(refresh, "refresh_token cookie after login").toBeDefined();

  await page.getByRole("button", { name: /^Account menu for / }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();

  await expect(page).toHaveURL(/\/$/, { timeout: 15_000 });
  const names = (await context.cookies()).map((c) => c.name);
  expect(names).not.toContain("access_token");
  expect(names).not.toContain("refresh_token");
  const replay = await page.request.post("/api/auth/refresh", { headers: { cookie: `refresh_token=${refresh!.value}` } });
  expect(replay.status(), "the revoked refresh token").toBe(401);
  await page.goto("/account");
  await expect(page).toHaveURL(/\/login\?returnTo=%2Faccount$/);
});
