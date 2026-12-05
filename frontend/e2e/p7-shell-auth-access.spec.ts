// Phase 7 shell-auth (07-browser/shell-auth.md): sign up, log in, lockout, landing pages, redirects, logout.
// Sources: Requirements UPDATED.xlsx (ACC-xx, GEN-xx), Project description updated, Q31/Q32 (STATE decisions).
// Accounts: every test that changes data creates its own audit.<scenario>.<ts>@example.test account (desktop only).
import { expect, test } from "@playwright/test";
import { demoFlight, freeStay } from "./support/bookings";
import { listPosts } from "./support/blog";
import { demoPassword, loginAsDemo } from "./support/login";
import {
  NEW_PASSWORD,
  SKIP_MOBILE,
  adminEmail,
  adminPassword,
  adminReactivate,
  adminContext,
  adminSuspend,
  auditEmail,
  expectFieldError,
  loginApi,
  registerAccount,
  submitLogin,
} from "./support/p7-shell-auth";

const USER = "demo.user@yallaway.local";

async function fillSignup(page: import("@playwright/test").Page, v: { name: string; email: string; password: string; consent: boolean }) {
  await page.goto("/signup");
  await page.locator('input[name="name"]').fill(v.name);
  await page.locator('input[name="email"]').fill(v.email);
  await page.locator('input[name="password"]').fill(v.password);
  if (v.consent) await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Sign up" }).click();
}

// SA-01. source: Excel GEN-14 (consistent navigation), GEN-15 (every link works); Desc 7.2 pages.
test("SA-01 a guest reaches every header, footer and auth link from the home page without a 404", async ({ page, isMobile }) => {
  const notFound = page.getByRole("heading", { name: "We can’t find that page" });
  const walk = async (scope: () => import("@playwright/test").Locator, name: string, path: string) => {
    await page.goto("/");
    await scope().getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${path}(\\?.*)?$`));
    await expect(page.getByRole("main")).toBeVisible();
    await expect(notFound).toHaveCount(0);
  };
  for (const [name, path] of [["Flights", "/flights"], ["Hotels", "/hotels"], ["Itineraries", "/itineraries"], ["Blog", "/blog"], ["Terms & Privacy", "/terms"]]) {
    await walk(() => page.getByRole("contentinfo"), name, path);
  }
  if (!isMobile) {
    for (const [name, path] of [["Flights", "/flights"], ["Hotels", "/hotels"], ["Itineraries", "/itineraries"], ["Blog", "/blog"]]) {
      await walk(() => page.getByRole("navigation", { name: "Main" }), name, path);
    }
    await walk(() => page.getByRole("banner"), "Log in", "/login");
  }
  await walk(() => page.getByRole("banner"), "Sign up", "/signup");
  // The wordmark leads back to the guest home.
  await page.goto("/terms");
  await page.getByRole("banner").getByRole("link").first().click();
  await expect(page).toHaveURL(/\/$/);
});

// SA-03. source: Excel ACC-01 (register with consent; Registered User), GEN-13 (no password in responses).
test("SA-03 signing up with valid data creates a Registered User and logs them in", async ({ page }) => {
  test.skip(test.info().project.name === "mobile", SKIP_MOBILE);
  const email = auditEmail("sa03");
  await fillSignup(page, { name: "Audit Signup", email, password: "Abcdef12", consent: true });

  await expect(page.getByText("Check your email to verify your account")).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/home$/, { timeout: 15_000 });
  const meRes = await page.request.get("/api/auth/me");
  expect(meRes.status()).toBe(200);
  const me = (await meRes.json()) as Record<string, unknown>;
  expect(me.role).toBe("user");
  expect(me.email).toBe(email);
  // GEN-13: never the password or its hash in a response. (users.passwordHash / consent timestamp are not readable
  // through a documented GET: not in source (Q0) how to read them; the backend unit tests cover the hash.)
  expect(me).not.toHaveProperty("password");
  expect(me).not.toHaveProperty("passwordHash");
});

// SA-04. source: Excel ACC-01 (name required, valid email, password 8+ with letter and digit), GEN-02 (inline errors).
const INVALID = [
  { id: "empty name", v: { name: "", email: "", password: "Abcdef12" }, field: "name" },
  { id: "bad email", v: { name: "Audit Bad", email: "not-an-email", password: "Abcdef12" }, field: "email" },
  { id: "7 chars", v: { name: "Audit Bad", email: "", password: "Abcde12" }, field: "password" },
  { id: "digits only", v: { name: "Audit Bad", email: "", password: "12345678" }, field: "password" },
  { id: "letters only", v: { name: "Audit Bad", email: "", password: "abcdefgh" }, field: "password" },
];
test("SA-04 each invalid sign-up shows an inline error and creates no account; exactly 8 letters+digits is accepted", async ({ page, request }) => {
  test.skip(test.info().project.name === "mobile", SKIP_MOBILE);
  for (const c of INVALID) {
    const email = c.field === "email" ? c.v.email : auditEmail("sa04");
    await fillSignup(page, { ...c.v, email, consent: true });
    await expectFieldError(page, c.field);
    await expect(page).toHaveURL(/\/signup$/);
    if (c.field !== "email" && c.field !== "name") {
      // the API refused it and no account exists (login with those exact credentials fails)
      expect(await loginApi(request, email, c.v.password), c.id).toBe(401);
    }
    const direct = await request.post("/api/auth/register", { data: { name: c.v.name || "", email: email, password: c.v.password, acceptTerms: true } });
    expect(direct.status(), `${c.id}: POST /api/auth/register`).toBe(400);
  }
  const ok = auditEmail("sa04ok");
  await fillSignup(page, { name: "Audit Boundary", email: ok, password: "Abcdef12", consent: true });
  await expect(page).toHaveURL(/\/home$/, { timeout: 15_000 });
});

// SA-05. source: Excel ACC-01 scenario 3 (already registered email, any case) -> inline error, 409, no second account.
test("SA-05 a registered email in another letter case is refused under the email field (409)", async ({ page, request }) => {
  test.skip(test.info().project.name === "mobile", SKIP_MOBILE);
  const acc = await registerAccount(request, "sa05");
  await fillSignup(page, { name: "Audit Twin", email: acc.email.toUpperCase(), password: "Abcdef12", consent: true });
  await expectFieldError(page, "email");
  await expect(page).toHaveURL(/\/signup$/);
  const res = await request.post("/api/auth/register", { data: { name: "Audit Twin", email: acc.email.toUpperCase(), password: "Abcdef12", acceptTerms: true } });
  expect(res.status()).toBe(409);
});

// SA-06. source: Excel ACC-01 scenario 8 "mandatory consent".
test("SA-06 without the consent tick sign-up shows an inline error at the consent and the form keeps its values; the API refuses too", async ({ page, request }) => {
  test.skip(test.info().project.name === "mobile", SKIP_MOBILE);
  const email = auditEmail("sa06");
  await fillSignup(page, { name: "Audit Consent", email, password: "Abcdef12", consent: false });
  await expect(page.locator("#field-acceptTerms-error")).toContainText(/\S/);
  await expect(page.locator('input[name="email"]')).toHaveValue(email);
  await expect(page).toHaveURL(/\/signup$/);
  for (const acceptTerms of [false, undefined, "true"]) {
    const res = await request.post("/api/auth/register", { data: { name: "Audit Consent", email, password: "Abcdef12", acceptTerms } });
    expect(res.status(), `acceptTerms=${String(acceptTerms)}`).toBe(400);
  }
  expect(await loginApi(request, email, "Abcdef12")).toBe(401);
});

// SA-08 + SA-09. source: Excel ACC-02 + Q32 (unverified user reminded, booking not blocked); decision 2026-12-03 resend
// (409 when verified, 429 within 60 s: codes/cooldown "Q0" in email-verification.service.ts).
test("SA-08 an unverified user sees the verification reminder on app pages and can still use the app", async ({ page }) => {
  test.skip(test.info().project.name === "mobile", SKIP_MOBILE);
  await fillSignup(page, { name: "Audit Unverified", email: auditEmail("sa08"), password: "Abcdef12", consent: true });
  await expect(page).toHaveURL(/\/home$/, { timeout: 15_000 });
  const reminder = page.getByText(/Please verify your email address: open the link we sent to/);
  await expect(reminder).toBeVisible();
  expect(((await (await page.request.get("/api/auth/me")).json()) as { emailVerified: boolean }).emailVerified).toBe(false);
  await page.goto("/flights");
  await expect(reminder).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); // the app still works (block is OFF)
});

test("SA-09 Resend link: the first answer is a success, a second one at once is rate limited (429)", async ({ page }) => {
  test.skip(test.info().project.name === "mobile", SKIP_MOBILE);
  test.setTimeout(120_000);
  await fillSignup(page, { name: "Audit Resend", email: auditEmail("sa09"), password: "Abcdef12", consent: true });
  await expect(page).toHaveURL(/\/home$/, { timeout: 15_000 });
  // Registration itself sent a link, and one link per 60 s is allowed (Q0 cooldown): wait it out so the first click can succeed.
  await page.waitForTimeout(61_000);
  const resend = page.waitForResponse((r) => r.url().endsWith("/api/auth/resend-verification"));
  await page.getByRole("button", { name: "Resend link" }).click();
  expect((await resend).status()).toBe(200);
  await expect(page.getByText(/link/i).filter({ hasText: /sent|new/i }).first()).toBeVisible();
  const again = page.waitForResponse((r) => r.url().endsWith("/api/auth/resend-verification"));
  await page.getByRole("button", { name: "Resend link" }).click();
  expect((await again).status()).toBe(429);
});

// SA-12. source: Excel ACC-04 scenarios 5+6 (wrong password and unknown email: the same generic message), Q31.
// A malformed email: the code answers like a wrong login (401); the source does not say 400 vs generic (Q-p7-sa-1).
test("SA-12 wrong password and unknown email show the same generic message (401 both); a malformed email is refused too", async ({ page, request }) => {
  test.skip(test.info().project.name === "mobile", SKIP_MOBILE);
  const acc = await registerAccount(request, "sa12");
  const alert = page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)"));
  await page.goto("/login");
  await submitLogin(page, acc.email, "Wrong2026z");
  await expect(alert).toContainText(/invalid email or password/i);
  const wrong = (await alert.innerText()).trim();
  await page.goto("/login");
  await submitLogin(page, auditEmail("nobody"), "Wrong2026z");
  await expect(alert).toContainText(/invalid email or password/i);
  expect((await alert.innerText()).trim()).toBe(wrong);
  await page.goto("/login");
  await submitLogin(page, "not-an-email", "Wrong2026z");
  await expect(alert).toBeVisible(); // not in source (Q-p7-sa-1): message text and status of a malformed email
  await expect(page).toHaveURL(/\/login$/);
  const a = await request.post("/api/auth/login", { data: { email: acc.email, password: "Wrong2026z" } });
  const b = await request.post("/api/auth/login", { data: { email: auditEmail("nobody"), password: "Wrong2026z" } });
  expect(a.status()).toBe(401);
  expect(b.status()).toBe(401);
  expect(((await a.json()) as { message: string }).message).toBe(((await b.json()) as { message: string }).message);
  expect((await page.request.get("/api/auth/me")).status()).toBe(401);
});

// SA-13. source: Excel ACC-04 "land on their role's home page" (decision 23 Nov: U /home, AD /admin, AM /airline,
// HM /hotel); ACC-19 httpOnly cookies.
const ROLES = [
  { who: "user", path: "/home", role: "user" },
  { who: "airline moderator", path: "/airline", role: "airline_moderator", email: "demo.airline@yallaway.local" },
  { who: "hotel moderator", path: "/hotel", role: "hotel_moderator", email: "demo.hotel.cairo@yallaway.local" },
  { who: "admin", path: "/admin", role: "admin" },
];
for (const r of ROLES) {
  test(`SA-13 the ${r.who} logs in and lands on ${r.path} with httpOnly cookies`, async ({ page }) => {
    const email = r.who === "user" ? USER : r.who === "admin" ? adminEmail() : r.email!;
    await page.goto("/login");
    await submitLogin(page, email, r.who === "admin" ? adminPassword() : demoPassword());
    await expect(page).toHaveURL(new RegExp(`${r.path}$`), { timeout: 20_000 });
    expect(((await (await page.request.get("/api/auth/me")).json()) as { role: string }).role).toBe(r.role);
    expect(await page.evaluate(() => document.cookie)).not.toMatch(/token/);
    const cookies = (await page.context().cookies()).filter((c) => ["access_token", "refresh_token"].includes(c.name));
    expect(cookies.map((c) => c.name).sort()).toEqual(["access_token", "refresh_token"]);
    for (const c of cookies) expect(c.httpOnly, c.name).toBe(true);
  });
}

// SA-14. source: Excel ACC-05 "After 5 consecutive failed login attempts, the system shall lock the account for 15
// minutes and show a lockout message". Status and message text not in source (Q0); the 15 minutes are in the message.
test("SA-14 the 5th wrong password locks the account (message on screen), the right password is then refused; 4 failures do not lock", async ({ page, request }) => {
  test.skip(test.info().project.name === "mobile", SKIP_MOBILE);
  const locked = await registerAccount(request, "sa14a");
  for (let i = 0; i < 4; i++) expect(await loginApi(request, locked.email, "Wrong2026z"), `failure ${i + 1}`).toBe(401);
  await page.goto("/login");
  await submitLogin(page, locked.email, "Wrong2026z"); // the 5th
  await expect(page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)"))).toContainText(/lock/i);
  await expect(page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)"))).toContainText(/15 minutes/);
  await page.goto("/login");
  await submitLogin(page, locked.email, locked.password);
  await expect(page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)"))).toContainText(/lock/i);
  await expect(page).toHaveURL(/\/login$/);
  const refused = await request.post("/api/auth/login", { data: { email: locked.email, password: locked.password } });
  expect(refused.ok()).toBe(false);
  expect(((await refused.json()) as { message: string }).message).toMatch(/lock/i);
  expect((await page.request.get("/api/auth/me")).status()).toBe(401);

  // Second account: 4 failures, then the right password works.
  const fine = await registerAccount(request, "sa14b");
  for (let i = 0; i < 4; i++) expect(await loginApi(request, fine.email, "Wrong2026z")).toBe(401);
  await page.goto("/login");
  await submitLogin(page, fine.email, fine.password);
  await expect(page).toHaveURL(/\/home$/, { timeout: 20_000 });
});

// SA-15. source: Excel ACC-05 "A successful login resets the counter" (scenario 5: fail x2, success, fail x4 -> not locked).
test("SA-15 a successful login resets the counter: 4 wrong, correct, 4 wrong, correct is never locked", async ({ page, request }) => {
  test.skip(test.info().project.name === "mobile", SKIP_MOBILE);
  const acc = await registerAccount(request, "sa15");
  for (let i = 0; i < 4; i++) expect(await loginApi(request, acc.email, "Wrong2026z")).toBe(401);
  expect(await loginApi(request, acc.email, acc.password)).toBe(200);
  for (let i = 0; i < 4; i++) expect(await loginApi(request, acc.email, "Wrong2026z"), `after reset ${i + 1}`).toBe(401);
  await page.goto("/login");
  await submitLogin(page, acc.email, acc.password);
  await expect(page).toHaveURL(/\/home$/, { timeout: 20_000 });
});

// SA-16. source: Excel ACC-04 scenario 7 (suspended + correct credentials -> "account suspended", no login), ACC-16.
test("SA-16 a suspended account sees the suspended message, not the generic one", async ({ page, request, browser, baseURL }) => {
  test.skip(test.info().project.name === "mobile", SKIP_MOBILE);
  const acc = await registerAccount(request, "sa16");
  const admin = await adminContext(browser, baseURL);
  try {
    await adminSuspend(admin, acc.id);
    await page.goto("/login");
    await submitLogin(page, acc.email, acc.password);
    await expect(page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)"))).toContainText(/suspended/i);
    await expect(page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)"))).not.toContainText(/invalid email or password/i);
    const res = await request.post("/api/auth/login", { data: { email: acc.email, password: acc.password } });
    expect(res.ok()).toBe(false); // status not in source (Q0)
    expect(((await res.json()) as { message: string }).message).toMatch(/suspended/i);
    expect((await page.request.get("/api/auth/me")).status()).toBe(401);
  } finally {
    await adminReactivate(admin, acc.id);
    await admin.close();
  }
});

// SA-17. source: Excel ACC-12 "deactivated user cannot log in".
test("SA-17 a deactivated account is refused at login with a clear message", async ({ page, request }) => {
  test.skip(test.info().project.name === "mobile", SKIP_MOBILE);
  const acc = await registerAccount(request, "sa17");
  expect(await loginApi(request, acc.email, acc.password)).toBe(200);
  expect((await request.delete("/api/users/me")).status()).toBe(204);
  await page.goto("/login");
  await submitLogin(page, acc.email, acc.password);
  await expect(page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)"))).toContainText(/deactivated/i);
  const res = await page.request.post("/api/auth/login", { data: { email: acc.email, password: acc.password } });
  expect(res.ok()).toBe(false);
  expect((await page.request.get("/api/auth/me")).status()).toBe(401);
});

// SA-18. source: Excel ACC-10 "send a guest who attempts a restricted action (book, review, post) to login and return
// them to that action afterwards".
test("SA-18 a guest who clicks Book on a flight cabin logs in and returns to that booking page", async ({ page }) => {
  const flight = await demoFlight(page.request);
  await page.goto(`/flights/${flight.id}`);
  const book = page.getByRole("link", { name: /^Book / }).first();
  const target = (await book.getAttribute("href"))!;
  await book.click();
  await expect(page).toHaveURL(/\/login\?returnTo=/, { timeout: 15_000 });
  await submitLogin(page, USER, demoPassword());
  await expect(page).toHaveURL((u) => u.pathname + u.search === target, { timeout: 20_000 });
  await expect(page).not.toHaveURL(/\/home$/);
});

// SA-19. source: Excel ACC-10 (book -> login -> return), HTL-16.
test("SA-19 a guest who books selected rooms logs in and returns to the hotel booking page with the rooms kept", async ({ page }) => {
  const { hotelId, checkIn, checkOut, rooms } = await freeStay(page.request, "Demo Hotel Cairo", "cairo");
  await page.goto(`/hotels/${hotelId}?checkIn=${checkIn}&checkOut=${checkOut}`);
  await page.getByLabel(`Room ${rooms[0].roomNumber} · ${rooms[0].type}`).click();
  await page.getByRole("button", { name: "Book selected rooms" }).click();
  await expect(page).toHaveURL(/\/login\?returnTo=/, { timeout: 15_000 });
  await submitLogin(page, USER, demoPassword());
  await expect(page).toHaveURL(`/hotels/${hotelId}/book?checkIn=${checkIn}&checkOut=${checkOut}&roomIds=${rooms[0].id}`, { timeout: 20_000 });
  await expect(page.getByRole("group", { name: `Room ${rooms[0].roomNumber}` })).toBeVisible();
});

// SA-20. source: Excel ACC-10 + BLG-02 "Liking, commenting and reporting require login"; BLG-01 write a post.
// F-fe-blog-4: a guest's Report goes to login without the form, so no reason text is lost.
test("SA-20 a guest who likes, comments, reports or writes is sent to login and returns to the same page; no like is created", async ({ page }) => {
  const [summary] = (await listPosts(page.request)).items;
  const before = ((await (await page.request.get(`/api/posts/${summary.id}`)).json()) as { likeCount: number }).likeCount;
  const post = `/blog/${summary.id}`;
  const back = (path: string) => expect(page).toHaveURL((u) => u.pathname === path && !u.pathname.startsWith("/login"), { timeout: 20_000 });
  const viaLogin = async (open: () => Promise<void>) => {
    await page.goto(post);
    await open();
    await expect(page).toHaveURL(/\/login\?returnTo=/, { timeout: 15_000 });
    await submitLogin(page, USER, demoPassword());
    await back(post);
    await page.context().clearCookies();
  };
  await viaLogin(() => page.getByRole("button", { name: /^Like this post/ }).click());
  await viaLogin(() => page.getByRole("link", { name: "Log in to comment" }).click());
  await viaLogin(() => page.getByRole("button", { name: "Report", exact: true }).click());
  // Write a post: the guest opens the page directly and comes back to it.
  await page.goto("/my/posts/new");
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fmy%2Fposts%2Fnew$/);
  await submitLogin(page, USER, demoPassword());
  await back("/my/posts/new");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // logging in is not liking: the count is the one from before
  const after = ((await (await page.request.get(`/api/posts/${summary.id}`)).json()) as { likeCount: number }).likeCount;
  expect(after).toBe(before);
});

// SA-21. source: Excel ACC-06 "log out ... clears the authentication cookies and revokes the refresh token on the server".
for (const who of ["user", "airline_moderator", "hotel_moderator", "admin"] as const) {
  test(`SA-21 ${who}: Log out returns to the guest home, protected pages ask for login, the old refresh token is revoked`, async ({ page, context }) => {
    const email = { user: USER, airline_moderator: "demo.airline@yallaway.local", hotel_moderator: "demo.hotel.cairo@yallaway.local", admin: "" }[who];
    await page.goto("/login");
    await submitLogin(page, who === "admin" ? adminEmail() : email, who === "admin" ? adminPassword() : demoPassword());
    await expect(page).toHaveURL(/\/(home|airline|hotel|admin)$/, { timeout: 20_000 });
    const refresh = (await context.cookies()).find((c) => c.name === "refresh_token")!;
    await page.getByRole("button", { name: /^Account menu for / }).click();
    await page.getByRole("menuitem", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/$/, { timeout: 15_000 });
    expect((await context.cookies()).map((c) => c.name)).not.toContain("access_token");
    expect((await page.request.post("/api/auth/refresh", { headers: { cookie: `refresh_token=${refresh.value}` } })).status()).toBe(401);
    expect((await page.request.get("/api/auth/me")).status()).toBe(401);
    await page.goto("/account");
    await expect(page).toHaveURL(/\/login\?returnTo=%2Faccount$/);
  });
}

// SA-22. source: Excel ACC-06 "A session with no authenticated request for 30 minutes shall expire and require a new login."
// The 30 minutes cannot be waited out or faked (the server decides, Q-p7-sa-3 open): this proves the state AFTER expiry
// by ending the session on the server (logout) and keeping the old cookies; the 30-minute value is BLOCKED.
test("SA-22 a session that has ended on the server sends the next page to login and /api/auth/me answers 401", async ({ page, context }) => {
  test.skip(test.info().project.name === "mobile", SKIP_MOBILE);
  const acc = await registerAccount(page.request, "sa22");
  expect(await loginApi(page.request, acc.email, acc.password)).toBe(200);
  const saved = await context.cookies();
  expect((await page.request.post("/api/auth/logout")).status()).toBe(204);
  await context.addCookies(saved); // the browser still holds the old cookies of the ended session
  expect((await page.request.get("/api/auth/me")).status()).toBe(401);
  await page.goto("/account");
  await expect(page).toHaveURL(/\/login\?returnTo=%2Faccount$/, { timeout: 15_000 });
});

// SA-45. source: Excel ACC-06 / ACC-19 (access token short, session continues while the refresh token lives).
test("SA-45 with an expired access cookie but a valid refresh cookie /resume-session resumes and returns to the page", async ({ page, context }) => {
  test.skip(test.info().project.name === "mobile", SKIP_MOBILE);
  const acc = await registerAccount(page.request, "sa45");
  expect(await loginApi(page.request, acc.email, acc.password)).toBe(200);
  await context.clearCookies({ name: "access_token" });
  const refreshed = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/refresh");
  await page.goto("/account");
  expect((await refreshed).ok()).toBe(true);
  await expect(page).toHaveURL(/\/account$/, { timeout: 15_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
  expect((await page.request.get("/api/auth/me")).status()).toBe(200);
});

// SA-44 + SA-47. source: Excel ACC-11 "unauthorised ... resources are rejected with 403/404", GEN-13 (the server checks);
// the page for a wrong role is /forbidden (decision of the kit, no data in the page).
test("SA-44 / SA-47 a Registered User on /admin, /airline and /hotel gets /forbidden without data; the admin API answers 403", async ({ page }) => {
  await loginAsDemo(page, USER);
  for (const path of ["/admin", "/airline", "/hotel", "/admin/accounts"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/forbidden$/);
    await expect(page.getByRole("heading", { level: 1, name: "This page isn’t for your account" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to my home page" })).toHaveAttribute("href", "/home");
  }
  for (const api of ["/api/admin/accounts", "/api/admin/bookings", "/api/admin/analytics"]) {
    expect((await page.request.get(api)).status(), api).toBe(403);
  }
});

// SA-46. source: Excel ACC-18 "no admin self registration" / ACC-01 (registration creates Registered Users only).
test("SA-46 registering with role admin in the body creates a Registered User", async ({ request }) => {
  test.skip(test.info().project.name === "mobile", SKIP_MOBILE);
  const email = auditEmail("sa46");
  const res = await request.post("/api/auth/register", { data: { name: "Audit Role", email, password: NEW_PASSWORD, acceptTerms: true, role: "admin" } });
  expect([201, 400]).toContain(res.status()); // created as Registered User or rejected: both are allowed by the source
  if (res.status() === 201) {
    expect(((await res.json()) as { role: string }).role).toBe("user");
    expect(await loginApi(request, email, NEW_PASSWORD)).toBe(200);
    expect(((await (await request.get("/api/auth/me")).json()) as { role: string }).role).toBe("user");
  } else {
    expect(await loginApi(request, email, NEW_PASSWORD)).toBe(401);
  }
});
