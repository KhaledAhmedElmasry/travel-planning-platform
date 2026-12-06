// Long waits of section B (real time, no clock tricks): run in parallel, in the background.
import { test, expect, register, apiLogin, formLogin, linkFromLog, logLines, strongPassword } from "./fixtures";

test.describe.configure({ mode: "parallel" });
const MIN = 60_000;

test("A-B17 locked account refuses the right password; after 15 minutes it works again", async ({ page, ev }) => {
  test.setTimeout(25 * MIN);
  const a = await register(page.request, "lock15");
  await page.goto("/login");
  for (let i = 1; i <= 5; i++) {
    await formLogin(page, a.email, `Wrong${i}pass`);
    await expect(page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)"))).toBeVisible();
  }
  const lockedAt = Date.now();
  await formLogin(page, a.email, a.password);
  await expect(page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)"))).toContainText(/lock/i);
  ev.note("right password refused right after the lock");
  // halfway: still locked
  await page.waitForTimeout(8 * MIN);
  expect((await page.request.post("/api/auth/login", { data: { email: a.email, password: a.password } })).status(), "still locked at 8 min").not.toBe(200);
  ev.note("still locked after 8 minutes");
  await page.waitForTimeout(lockedAt + 15 * MIN + 30_000 - Date.now());
  await page.goto("/login");
  await formLogin(page, a.email, a.password);
  await expect(page).toHaveURL(/\/home/);
  ev.note(`right password works again after ${Math.round((Date.now() - lockedAt) / 60000)} minutes`);
});

test("A-B22 a reset link older than 30 minutes no longer works", async ({ page, ev }) => {
  test.setTimeout(40 * MIN);
  const a = await register(page.request, "reset30");
  const n = logLines();
  await page.goto("/forgot-password");
  await page.waitForLoadState("networkidle");
  await page.getByRole("textbox", { name: "Email" }).fill(a.email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("button", { name: "Send again or use a different email" })).toBeVisible();
  const link = await linkFromLog("Password reset", a.email, n - 1);
  const sentAt = Date.now();
  await page.waitForTimeout(sentAt + 31 * MIN - Date.now());
  await page.goto(link);
  const form = page.getByRole("textbox", { name: "New password", exact: true });
  if (await form.isVisible().catch(() => false)) {
    const p = strongPassword();
    await form.fill(p);
    await page.getByRole("textbox", { name: "Confirm new password" }).fill(p);
    await page.getByRole("button", { name: "Reset password" }).click();
  }
  await expect(page.getByText(/invalid, expired or already used/)).toBeVisible();
  ev.note(`link opened ${Math.round((Date.now() - sentAt) / 60000)} minutes after it was sent: refused`);
});

test("A-B27 30 minutes without clicks, then a click requires logging in again", async ({ page, ev }) => {
  test.setTimeout(40 * MIN);
  const a = await register(page.request, "idle30");
  await apiLogin(page.request, a.email, a.password);
  await page.goto("/home");
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  const openedAt = Date.now();
  // 5 minutes in: still logged in (control)
  await page.waitForTimeout(5 * MIN);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My Bookings" }).click();
  await expect(page).toHaveURL(/\/bookings/);
  const lastClick = Date.now();
  ev.note("after 5 idle minutes a click still works (control)");
  await page.waitForTimeout(lastClick + 31 * MIN - Date.now());
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Flights" }).click();
  await page.waitForTimeout(3000);
  await page.goto("/bookings");
  await expect(page).toHaveURL(/\/login/);
  ev.note(`after ${Math.round((Date.now() - lastClick) / 60000)} idle minutes, opening My Bookings sent us to /login (total ${Math.round((Date.now() - openedAt) / 60000)} min)`);
});
