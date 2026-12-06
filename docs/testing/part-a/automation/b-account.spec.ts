// Section B: Your own account (fast tests; the 15/30-minute ones are in slow.spec.ts, B29 in z-last.spec.ts).
// Runs serially: B01 creates the "Tester A" signup account that the later B tests use.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect, uniq, strongPassword, register, apiLogin, formLogin, linkFromLog, logLines, loginTraveler1, main, dayAt, backendLog, type Account } from "./fixtures";

const STATE = join(__dirname, ".state", "b01.json");
const acc = (): Account => JSON.parse(readFileSync(STATE, "utf8")) as Account;
const save = (a: Account) => writeFileSync(STATE, JSON.stringify(a));

async function fieldError(page: Page, name: string): Promise<string> {
  const input = page.locator(`[name="${name}"]`).first();
  await expect(input, `${name} marked invalid`).toHaveAttribute("aria-invalid", "true");
  const ids = ((await input.getAttribute("aria-describedby")) ?? "").split(" ").filter(Boolean);
  for (const id of ids) {
    const t = (await page.locator(`[id="${id}"]`).innerText().catch(() => "")).trim();
    if (t && !/^\d+ characters or more|^At least/.test(t)) return t;
  }
  return (await page.locator(`[id="${ids[0]}"]`).innerText()).trim();
}
async function fillSignup(page: Page, o: { name?: string; email?: string; password?: string; terms?: boolean }) {
  await page.goto("/signup");
  if (o.name !== undefined) await page.getByRole("textbox", { name: "Name" }).fill(o.name);
  if (o.email !== undefined) await page.getByRole("textbox", { name: "Email" }).fill(o.email);
  if (o.password !== undefined) await page.getByRole("textbox", { name: "Password" }).fill(o.password);
  if (o.terms) await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Sign up" }).click();
}
const loginAlert = (page: Page) => page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)"));
async function logoutViaMenu(page: Page) {
  await page.getByRole("button", { name: /^Account menu for / }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
}

test("A-B01 sign up with a new email, you are logged in", async ({ page, ev }) => {
  const a: Account = { name: "Tester A", email: `tester.a.signup.${uniq()}@yallaway.local`, password: strongPassword() };
  await fillSignup(page, { ...a, terms: true });
  await expect(page.getByRole("button", { name: /^Account menu for / })).toBeVisible({ timeout: 30_000 });
  save(a);
  ev.note(`signed up as ${a.email} (test address, see note on emails); landed on ${new URL(page.url()).pathname}`);
});

test("A-B02 sign up with the same email again gives a clear error", async ({ page, ev }) => {
  await fillSignup(page, { name: "Tester A", email: acc().email, password: strongPassword(), terms: true });
  ev.note(`email field error: "${await fieldError(page, "email")}"`);
});

test("A-B03 invalid email shows a message under the email field", async ({ page, ev }) => {
  await fillSignup(page, { name: "Tester A", email: "abc@", password: strongPassword(), terms: true });
  ev.note(`"${await fieldError(page, "email")}"`);
});

test("A-B04 weak password or empty fields: each field shows its own message", async ({ page, ev }) => {
  await fillSignup(page, {});
  const n = await fieldError(page, "name");
  const e = await fieldError(page, "email");
  const p = await fieldError(page, "password");
  ev.note(`empty form: name "${n}", email "${e}", password "${p}"`);
  await fillSignup(page, { name: "Tester A", email: `x${uniq()}@yallaway.local`, password: "abc", terms: true });
  ev.note(`weak "abc": "${await fieldError(page, "password")}"`);
});

test("A-B05 sign up without the terms checkbox is refused with a message", async ({ page, ev }) => {
  await fillSignup(page, { name: "Tester A", email: `x${uniq()}@yallaway.local`, password: strongPassword(), terms: false });
  await expect(page.locator("#field-acceptTerms-error")).toContainText(/\S/);
  await expect(page).toHaveURL(/\/signup/);
  ev.note(`"${(await page.locator("#field-acceptTerms-error").innerText()).trim()}"`);
});

test("A-B06 password without a digit or shorter than 8 is refused", async ({ page, ev }) => {
  await fillSignup(page, { name: "Tester A", email: `x${uniq()}@yallaway.local`, password: "abcdefgh", terms: true });
  const a = await fieldError(page, "password");
  await expect(page).toHaveURL(/\/signup/);
  await fillSignup(page, { name: "Tester A", email: `x${uniq()}@yallaway.local`, password: "abc12", terms: true });
  const b = await fieldError(page, "password");
  await expect(page).toHaveURL(/\/signup/);
  ev.note(`"abcdefgh": "${a}"; "abc12": "${b}"`);
});

test("A-B07 password without a letter is refused", async ({ page, ev }) => {
  await fillSignup(page, { name: "Tester A", email: `x${uniq()}@yallaway.local`, password: "12345678", terms: true });
  ev.note(`"12345678": "${await fieldError(page, "password")}"`);
  await expect(page).toHaveURL(/\/signup/);
});

test("A-B09 Resend link sends a new verification email", async ({ page, ev }) => {
  test.setTimeout(180_000);
  const a = await register(page.request, "resend"); // still unverified (the B01 account is verified by B08)
  await apiLogin(page.request, a.email, a.password);
  const count = () => backendLog().split(`Verification link for ${a.email}: `).length - 1;
  await page.goto("/home");
  await expect(page.getByText(/Please verify your email address/)).toBeVisible();
  // the backend allows one resend per 60 s (RESEND_COOLDOWN_MS); first see what a click inside the cooldown shows
  const resendBtn = page.getByRole("button", { name: "Resend link" });
  const early = page.waitForResponse((r) => r.url().includes("/api/auth/resend-verification"));
  await resendBtn.click();
  const earlyStatus = (await early).status();
  await page.waitForTimeout(1500);
  const toast = (await page.getByRole("region", { name: /Notifications/ }).innerText().catch(() => "")).trim();
  const banner = (await page.getByText(/Please verify your email address/).locator("xpath=..").innerText()).trim();
  ev.note(`click within 60 s of the last link: API ${earlyStatus}; message shown: "${toast || banner.replace(/\s+/g, " ")}"`);
  // wait out the cooldown, then resend for real
  await page.waitForTimeout(62_000);
  const before = count();
  const res = page.waitForResponse((r) => r.url().includes("/api/auth/resend-verification"));
  await resendBtn.click();
  expect((await res).status(), "resend after cooldown").toBeLessThan(300);
  await expect.poll(count, { timeout: 20_000 }).toBeGreaterThan(before);
  await page.waitForTimeout(800);
  ev.note(`verification links logged for this account: before ${before}, after ${backendLog().split(`Verification link for ${a.email}: `).length - 1}`);
});

test("A-B08 verification link verifies the account and the banner disappears", async ({ page, ev }) => {
  const a = acc();
  await apiLogin(page.request, a.email, a.password);
  await page.goto("/home");
  await expect(page.getByText(/Please verify your email address/)).toBeVisible();
  const link = await linkFromLog("Verification", a.email);
  await page.goto(link);
  await expect(page.getByRole("main")).toContainText(/verified/i);
  await page.goto("/home");
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await expect(page.getByText(/Please verify your email address/)).toHaveCount(0);
  const mailErr = backendLog().split(/\r?\n/).filter((l) => /mail/i.test(l) && /error|fail/i.test(l)).slice(-1)[0];
  ev.note("link taken from the backend's dev log; delivery to a real inbox NOT checked (test address)");
  if (mailErr) ev.note(`backend mail error seen: ${mailErr.slice(0, 160)}`);
});

test("A-B10 log out from the home page: back on the home page as a guest", async ({ page, ev }) => {
  const a = acc();
  await apiLogin(page.request, a.email, a.password);
  await page.goto("/");
  await expect(page.getByRole("button", { name: /^Account menu for / })).toBeVisible();
  await logoutViaMenu(page);
  await expect(page).toHaveURL(/localhost:3001\/$/);
  await expect(page.getByRole("banner").getByRole("link", { name: "Log in" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Account menu for / })).toHaveCount(0);
  // also from /home
  await apiLogin(page.request, a.email, a.password);
  await page.goto("/home");
  await logoutViaMenu(page);
  await expect(page).toHaveURL(/localhost:3001\/$/);
  await expect(page.getByRole("banner").getByRole("link", { name: "Log in" })).toBeVisible();
  ev.note("logout from / and from /home both end on / as a guest");
});

test("A-B11 after logout, /bookings sends you to the login page", async ({ page }) => {
  const a = acc();
  await apiLogin(page.request, a.email, a.password);
  await page.goto("/home");
  await logoutViaMenu(page);
  await expect(page).toHaveURL(/localhost:3001\/$/);
  await page.goto("/bookings");
  await expect(page).toHaveURL(/\/login/);
});

test("A-B12 log in normally lands on /home", async ({ page }) => {
  const a = acc();
  await page.goto("/login");
  await formLogin(page, a.email, a.password);
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
});

let wrongMsg = "";
test("A-B13 wrong password gives a generic error", async ({ page, ev }) => {
  const a = acc();
  await page.goto("/login");
  await formLogin(page, a.email, "WrongPass123");
  await expect(loginAlert(page)).toBeVisible();
  wrongMsg = (await loginAlert(page).innerText()).trim();
  expect(wrongMsg).not.toMatch(/password is (wrong|incorrect)|no account|not found|unknown email/i);
  ev.note(`"${wrongMsg}"`);
});

test("A-B14 unknown email gives the same generic error", async ({ page, ev }) => {
  await page.goto("/login");
  await formLogin(page, `nobody.${uniq()}@yallaway.local`, "WrongPass123");
  await expect(loginAlert(page)).toBeVisible();
  const msg = (await loginAlert(page).innerText()).trim();
  ev.note(`"${msg}"`);
  if (wrongMsg) expect(msg).toBe(wrongMsg);
});

test("A-B15 empty email or password shows a message under the field", async ({ page, ev }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Log in" }).click();
  const e = await fieldError(page, "email");
  const p = await fieldError(page, "password");
  ev.note(`email: "${e}"; password: "${p}"`);
});

test("A-B16 5 wrong passwords lock the account for 15 minutes", async ({ page, ev }) => {
  const a = await register(page.request, "lock");
  await page.goto("/login");
  for (let i = 1; i <= 5; i++) {
    await formLogin(page, a.email, `Wrong${i}pass`);
    await expect(loginAlert(page)).toBeVisible();
  }
  await expect(loginAlert(page)).toContainText(/lock/i);
  await expect(loginAlert(page)).toContainText(/15 minutes/);
  ev.note(`after 5th: "${(await loginAlert(page).innerText()).trim()}"`);
  // right password refused while locked (first half of B17; the 15-minute wait is in slow.spec.ts)
  await formLogin(page, a.email, a.password);
  await expect(loginAlert(page)).toContainText(/lock/i);
  ev.note("right password also refused while locked");
});

test("A-B18 4 wrong passwords then the right one: you get in, counter resets", async ({ page, ev }) => {
  const a = await register(page.request, "count");
  await page.goto("/login");
  for (let i = 1; i <= 4; i++) {
    await formLogin(page, a.email, `Wrong${i}pass`);
    await expect(loginAlert(page)).toBeVisible();
  }
  await formLogin(page, a.email, a.password);
  await expect(page).toHaveURL(/\/home/);
  // counter is zero again: 4 more wrong tries do not lock
  await page.context().clearCookies();
  for (let i = 1; i <= 4; i++) expect((await page.request.post("/api/auth/login", { data: { email: a.email, password: `Bad${i}xx` } })).status()).toBe(401);
  await page.goto("/login");
  await formLogin(page, a.email, a.password);
  await expect(page).toHaveURL(/\/home/);
  ev.note("4 wrong + right = logged in; 4 more wrong + right = logged in again (not locked)");
});

let sentMsg = "";
test("A-B19 forgot password: reset link works once and sets a new password", async ({ page, ev }) => {
  const a = acc();
  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Forgot password" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const n = logLines();
  await page.getByRole("textbox", { name: "Email" }).fill(a.email);
  await expect(page.getByRole("textbox", { name: "Email" })).toHaveValue(a.email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("button", { name: "Send again or use a different email" })).toBeVisible();
  sentMsg = (await page.getByRole("main").innerText()).trim();
  const link = await linkFromLog("Password reset", a.email, n - 1);
  await page.goto(link);
  await expect(page.getByRole("heading", { level: 1, name: /Reset password|Set a new password/ })).toBeVisible();
  const next = strongPassword();
  await page.getByRole("textbox", { name: "New password", exact: true }).fill(next);
  await page.getByRole("textbox", { name: "Confirm new password" }).fill(next);
  const resetRes = page.waitForResponse((r) => r.url().includes("/api/auth/reset-password"));
  await page.getByRole("button", { name: "Reset password" }).click();
  const rs = (await resetRes).status();
  if (rs < 300) save({ ...a, password: next });
  expect(rs, "reset accepted").toBeLessThan(300);
  await expect(page).toHaveURL(/\/login/);
  const toast = (await page.getByRole("region", { name: /Notifications/ }).innerText().catch(() => "")).trim();
  ev.note(`after reset: sent to /login${toast ? `, message "${toast}"` : " (no visible confirmation message)"}`);
  await page.context().clearCookies();
  await page.goto("/login");
  await formLogin(page, a.email, next);
  await expect(page).toHaveURL(/\/home/);
  // second use of the same link
  await page.goto(link);
  const reused = page.getByText(/invalid, expired or already used/);
  const form = page.getByRole("textbox", { name: "New password", exact: true });
  if (await form.isVisible().catch(() => false)) {
    await form.fill(strongPassword() + "x");
    await page.getByRole("textbox", { name: "Confirm new password" }).fill((await form.inputValue()));
    await page.getByRole("button", { name: "Reset password" }).click();
  }
  await expect(reused).toBeVisible();
  ev.note("new password works; second use of the link: 'invalid, expired or already used'. Link from backend dev log (no real inbox).");
});

test("A-B20 reset link for an unknown email shows the same message", async ({ page, ev }) => {
  await page.goto("/forgot-password");
  await page.getByRole("textbox", { name: "Email" }).fill(`nobody.${uniq()}@yallaway.local`);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("button", { name: "Send again or use a different email" })).toBeVisible();
  const msg = (await page.getByRole("main").innerText()).trim();
  const norm = (s: string) => s.replace(/\S+@\S+/g, "<email>");
  if (sentMsg) expect(norm(msg)).toBe(norm(sentMsg));
  ev.note(`same text as for a real account: ${sentMsg ? norm(msg) === norm(sentMsg) : "not compared"}`);
});

test("A-B21 of two reset links, the older one no longer works", async ({ page, ev }) => {
  const a = acc();
  const ask = async () => {
    const n = logLines();
    expect((await page.request.post("/api/auth/forgot-password", { data: { email: a.email } })).status()).toBeLessThan(300);
    return linkFromLog("Password reset", a.email, n - 1);
  };
  await page.goto("/forgot-password");
  await page.getByRole("textbox", { name: "Email" }).fill(a.email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  const first = await linkFromLog("Password reset", a.email, logLines() - 5);
  await page.waitForTimeout(1500);
  const second = await ask();
  expect(second).not.toBe(first);
  await page.goto(first);
  const form = page.getByRole("textbox", { name: "New password", exact: true });
  if (await form.isVisible().catch(() => false)) {
    const p = strongPassword();
    await form.fill(p);
    await page.getByRole("textbox", { name: "Confirm new password" }).fill(p);
    await page.getByRole("button", { name: "Reset password" }).click();
  }
  await expect(page.getByText(/invalid, expired or already used/)).toBeVisible();
  ev.note("older link refused; newer link left unused");
});

test("A-B23 edit profile: name, phone, currency saved; wrong phone refused", async ({ page, ev }) => {
  const a = acc();
  await apiLogin(page.request, a.email, a.password);
  await page.goto("/account");
  await expect(page.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
  await page.getByRole("textbox", { name: "Name" }).fill("Tester A Edited");
  const phone = page.getByRole("textbox", { name: /Phone/ });
  await phone.fill("+201001234567");
  await page.getByRole("combobox", { name: "Preferred currency" }).click();
  await page.getByRole("option", { name: /^EUR ·/ }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Profile saved")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Name" })).toHaveValue("Tester A Edited");
  await expect(page.getByRole("combobox", { name: "Preferred currency" })).toContainText("EUR");
  // wrong phone
  await page.getByRole("textbox", { name: "Name" }).fill("Should Not Save");
  await phone.fill("abc");
  await page.getByRole("button", { name: "Save" }).click();
  const msg = await fieldError(page, (await phone.getAttribute("name")) ?? "phone");
  await page.waitForTimeout(800);
  const me = (await (await page.request.get("/api/auth/me")).json()) as { name: string; phone?: string };
  expect(me.name).toBe("Tester A Edited");
  ev.note(`saved name/phone/EUR; "abc" phone: "${msg}"; server still has name "${me.name}"`);
});

test("A-B25 change password with a wrong current password is refused", async ({ page, ev }) => {
  const a = acc();
  await apiLogin(page.request, a.email, a.password);
  await page.goto("/account/password");
  await page.locator('input[name="currentPassword"]').fill("NotMyPass1");
  const p = strongPassword();
  await page.getByRole("textbox", { name: "New password", exact: true }).fill(p);
  await page.locator('input[name="confirm"]').fill(p);
  await page.getByRole("button", { name: "Change password" }).click();
  const msg = await fieldError(page, "currentPassword").catch(async () => (await page.getByRole("alert").first().innerText()).trim());
  ev.note(`"${msg}"`);
});

test("A-B26 change password to a weak one is refused", async ({ page, ev }) => {
  const a = acc();
  await apiLogin(page.request, a.email, a.password);
  await page.goto("/account/password");
  await page.locator('input[name="currentPassword"]').fill(a.password);
  await page.getByRole("textbox", { name: "New password", exact: true }).fill("abcdefgh");
  await page.locator('input[name="confirm"]').fill("abcdefgh");
  await page.getByRole("button", { name: "Change password" }).click();
  const field = await page.getByRole("textbox", { name: "New password", exact: true }).getAttribute("name");
  ev.note(`"${await fieldError(page, field ?? "newPassword")}"`);
});

test("A-B24 change password, log out, log in with the new one", async ({ page, ev }) => {
  const a = acc();
  await apiLogin(page.request, a.email, a.password);
  await page.goto("/account/password");
  const p = strongPassword();
  await page.locator('input[name="currentPassword"]').fill(a.password);
  await page.getByRole("textbox", { name: "New password", exact: true }).fill(p);
  await page.locator('input[name="confirm"]').fill(p);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("status").filter({ hasText: /password changed/i })).toBeVisible();
  save({ ...a, password: p });
  await page.context().clearCookies();
  await page.goto("/login");
  await formLogin(page, a.email, a.password);
  await expect(loginAlert(page)).toBeVisible();
  await formLogin(page, a.email, p);
  await expect(page).toHaveURL(/\/home/);
  ev.note("old password refused, new password works");
});

test("A-B28 another traveler opening your booking URL gets not found", async ({ page, ev }) => {
  // a booking of the main Tester A account (a hold; it expires by itself after 10 minutes)
  const m = await main(page.request);
  await apiLogin(page.request, m.email, m.password);
  let id = "";
  for (let d = 5; d < 60 && !id; d++) {
    const s = (await (await page.request.get(`/api/flights/search?origin=CAI&destination=DXB&departureDate=${dayAt(d)}`)).json()) as { items: { id: string; cabins: { cabinClass: string; availableSeats: number }[] }[] };
    const f = s.items.find((i) => i.cabins.some((c) => c.availableSeats > 0));
    if (!f) continue;
    const c = f.cabins.find((x) => x.availableSeats > 0)!;
    const r = await page.request.post("/api/flight-bookings/hold", { data: { segments: [{ flightId: f.id, cabinClass: c.cabinClass }], passengers: [{ type: "adult", fullName: "Tester A", dateOfBirth: "1990-01-01", passportNumber: "A1234567" }] } });
    if (r.status() === 201) id = ((await r.json()) as { id: string }).id;
  }
  expect(id).not.toBe("");
  await page.goto(`/bookings/flights/${id}`);
  await expect(page.getByRole("main")).toContainText(/Pending payment|Book|CAI/i);
  await page.context().clearCookies();
  await loginTraveler1(page);
  await page.goto(`/bookings/flights/${id}`);
  await expect(page.getByRole("heading", { name: /can’t find|not found|no access/i }).first()).toBeVisible();
  ev.note(`/bookings/flights/${id} as demo.traveler1: "${(await page.getByRole("heading").first().innerText()).trim()}"`);
});
