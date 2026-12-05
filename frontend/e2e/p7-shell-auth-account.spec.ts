// Phase 7 shell-auth (07-browser/shell-auth.md): home, forced and normal password change, profile, deactivation,
// notifications. Every test that changes an account uses its own audit.<scenario>.<ts>@example.test account.
import { expect, test, type Page } from "@playwright/test";
import { listPosts } from "./support/blog";
import { demoFlight, fillTestCard, holdFlight } from "./support/bookings";
import { loginAsDemo } from "./support/login";
import {
  OTHER_PASSWORD,
  SKIP_MOBILE,
  adminContext,
  adminReactivate,
  adminSuspend,
  expectFieldError,
  loginApi,
  registerAccount,
  submitLogin,
} from "./support/p7-shell-auth";

const USER = "demo.user@yallaway.local";
const desktopOnly = () => test.skip(test.info().project.name === "mobile", SKIP_MOBILE);

// SA-02. source: Excel ACC-04 "land on their role's home page"; GEN-01 (bell count from the API); GEN-14 (links work).
test("SA-02 the user home shows the header bell with the API's unread count and its links lead to real pages", async ({ page, isMobile }) => {
  await loginAsDemo(page, USER);
  await page.goto("/home");
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  const { count } = (await (await page.request.get("/api/notifications/unread-count")).json()) as { count: number };
  await expect(page.getByRole("button", { name: count > 0 ? `Notifications, ${count} unread` : "Notifications" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: /itinerar/i }).first()).toHaveAttribute("href", /\/my\/itineraries/);
  if (!isMobile) {
    for (const [name, path] of [["Flights", "/flights"], ["Hotels", "/hotels"], ["My Bookings", "/bookings"], ["My Itineraries", "/my/itineraries"], ["Explore Itineraries", "/itineraries"], ["Blog", "/blog"], ["My Posts", "/my/posts"]]) {
      await page.goto("/home");
      await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole("heading", { name: "We can’t find that page" })).toHaveCount(0);
    }
  }
});

// SA-28. source: Excel ACC-07a "temporary password ... must set a new password at next login" (forced before anything else).
test("SA-28 after an admin reset the user must set a new password before anything else, then reaches /home", async ({ page, request, browser, baseURL }) => {
  desktopOnly();
  const acc = await registerAccount(request, "sa28");
  const admin = await adminContext(browser, baseURL);
  const temp = "Temp2026ab";
  try {
    const reset = await admin.request.post(`/api/admin/users/${acc.id}/reset-password`, { data: { temporaryPassword: temp } });
    expect(reset.status()).toBe(200);
  } finally {
    await admin.close();
  }
  await page.goto("/login");
  await submitLogin(page, acc.email, temp);
  await expect(page).toHaveURL(/\/account\/password$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Set a new password" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();
  expect(((await (await page.request.get("/api/auth/me")).json()) as { mustChangePassword: boolean }).mustChangePassword).toBe(true);
  await page.goto("/home");
  await expect(page).toHaveURL(/\/account\/password$/); // nothing else opens first
  await page.locator('input[name="currentPassword"]').fill(temp);
  await page.locator('input[name="newPassword"]').fill(OTHER_PASSWORD);
  await page.locator('input[name="confirm"]').fill(OTHER_PASSWORD);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page).toHaveURL(/\/home$/, { timeout: 20_000 });
  expect(((await (await page.request.get("/api/auth/me")).json()) as { mustChangePassword: boolean }).mustChangePassword).toBe(false);
  expect(await loginApi(request, acc.email, temp)).toBe(401);
  expect(await loginApi(request, acc.email, OTHER_PASSWORD)).toBe(200);
});

// SA-29. source: Excel ACC-08 (current + new password; old password stops working).
test("SA-29 changing the password shows success; the new password logs in and the old one is refused", async ({ page, request }) => {
  desktopOnly();
  const acc = await registerAccount(request, "sa29");
  expect(await loginApi(page.request, acc.email, acc.password)).toBe(200);
  await page.goto("/account/password");
  await page.locator('input[name="currentPassword"]').fill(acc.password);
  await page.locator('input[name="newPassword"]').fill(OTHER_PASSWORD);
  await page.locator('input[name="confirm"]').fill(OTHER_PASSWORD);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("status").filter({ hasText: /password changed/i })).toBeVisible();
  expect(await loginApi(request, acc.email, acc.password)).toBe(401);
  expect(await loginApi(request, acc.email, OTHER_PASSWORD)).toBe(200);
});

// SA-30. source: Excel ACC-08 + GEN-02 (inline errors); ACC-01 password rule reused; status codes not in source (Q0).
test("SA-30 wrong current password, weak new password, mismatch and empty form show field errors and change nothing", async ({ page, request }) => {
  desktopOnly();
  const acc = await registerAccount(request, "sa30");
  expect(await loginApi(page.request, acc.email, acc.password)).toBe(200);
  await page.goto("/account/password");
  const fill = async (current: string, next: string, confirm: string) => {
    await page.locator('input[name="currentPassword"]').fill(current);
    await page.locator('input[name="newPassword"]').fill(next);
    await page.locator('input[name="confirm"]').fill(confirm);
    await page.getByRole("button", { name: "Change password" }).click();
  };
  await fill("Wrong2026z", OTHER_PASSWORD, OTHER_PASSWORD);
  await expectFieldError(page, "currentPassword");
  await fill(acc.password, "short1", "short1");
  await expectFieldError(page, "newPassword");
  await fill(acc.password, OTHER_PASSWORD, "Different2028");
  await expectFieldError(page, "confirm");
  await fill("", "", "");
  await expect(page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)"))).toBeVisible();
  expect((await page.request.patch("/api/auth/change-password", { data: { currentPassword: "Wrong2026z", newPassword: OTHER_PASSWORD } })).status()).toBe(400);
  expect(await loginApi(request, acc.email, acc.password)).toBe(200);
});

// SA-33. source: Excel ACC-09 (name, phone, preferred currency editable) + ACC-11 (own profile via /users/me).
test("SA-33 editing name, phone and preferred currency saves and shows after reload; the API agrees", async ({ page, request }) => {
  desktopOnly();
  const acc = await registerAccount(request, "sa33");
  expect(await loginApi(page.request, acc.email, acc.password)).toBe(200);
  const current = ((await (await page.request.get("/api/users/me")).json()) as { preferredCurrency: string }).preferredCurrency;
  const currencies = ((await (await page.request.get("/api/currencies?page=1")).json()) as { items: { code: string }[] }).items;
  const code = currencies.find((c) => c.code !== current)!.code;
  await page.goto("/account");
  await page.locator('input[name="name"]').fill("Audit Renamed");
  await page.locator('input[name="phone"]').fill("+20 100 123 4567");
  await page.getByRole("combobox", { name: "Preferred currency" }).click();
  await page.getByRole("option", { name: new RegExp(`^${code} ·`) }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Profile saved")).toBeVisible();
  const me = (await (await page.request.get("/api/users/me")).json()) as { name: string; phone: string; preferredCurrency: string };
  expect(me).toMatchObject({ name: "Audit Renamed", phone: "+20 100 123 4567", preferredCurrency: code });
  await page.reload();
  await expect(page.locator('input[name="name"]')).toHaveValue("Audit Renamed");
  await expect(page.locator('input[name="phone"]')).toHaveValue("+20 100 123 4567");
  await expect(page.getByRole("combobox", { name: "Preferred currency" })).toContainText(code);
});

// SA-34. source: Excel ACC-09 "saving only if all fields pass validation"; ACC-11 supported currencies (400 for others).
test("SA-34 empty name, invalid phone and an unsupported currency are refused and nothing is saved", async ({ page, request }) => {
  desktopOnly();
  const acc = await registerAccount(request, "sa34");
  expect(await loginApi(page.request, acc.email, acc.password)).toBe(200);
  const before = await (await page.request.get("/api/users/me")).json();
  await page.goto("/account");
  await page.locator('input[name="name"]').fill("");
  await page.getByRole("button", { name: "Save" }).click();
  await expectFieldError(page, "name");
  await page.locator('input[name="name"]').fill("Audit Valid");
  await page.locator('input[name="phone"]').fill("abc");
  await page.getByRole("button", { name: "Save" }).click();
  await expectFieldError(page, "phone");
  expect((await page.request.patch("/api/users/me", { data: { name: "Audit Valid", preferredCurrency: "ZZZ" } })).status()).toBe(400);
  expect(await (await page.request.get("/api/users/me")).json()).toEqual(before);
});

// SA-39. source: Excel GEN-01 (in-app notifications, unread count, mark read), GEN-05 (paginated list).
// The two notifications come from an admin suspend + reactivate of the audit account (setup, not under test).
async function accountWithNotifications(request: import("@playwright/test").APIRequestContext, browser: import("@playwright/test").Browser, baseURL: string | undefined, tag: string) {
  const acc = await registerAccount(request, tag);
  const admin = await adminContext(browser, baseURL);
  try {
    await adminSuspend(admin, acc.id);
    await adminReactivate(admin, acc.id);
  } finally {
    await admin.close();
  }
  return acc;
}
test("SA-39 the bell count equals the API, Mark as read lowers it, Mark all as read sets it to 0", async ({ page, request, browser, baseURL }) => {
  desktopOnly();
  const acc = await accountWithNotifications(request, browser, baseURL, "sa39");
  expect(await loginApi(page.request, acc.email, acc.password)).toBe(200);
  const unread = async () => ((await (await page.request.get("/api/notifications/unread-count")).json()) as { count: number }).count;
  expect(await unread()).toBe(2);
  const list = (await (await page.request.get("/api/notifications?page=1")).json()) as { items: unknown[]; page: number; pageSize: number; total: number; totalPages: number };
  expect(list).toMatchObject({ page: 1, total: 2, totalPages: 1 });
  await page.goto("/account");
  await page.getByRole("button", { name: "Notifications, 2 unread" }).click();
  const dropdown = page.getByRole("dialog");
  await dropdown.getByRole("button", { name: "Mark as read" }).first().click();
  await expect.poll(unread).toBe(1);
  await expect(page.getByRole("button", { name: "Notifications, 1 unread" })).toBeVisible();
  await page.goto("/notifications");
  await page.getByRole("button", { name: "Mark all as read" }).click();
  await expect(page.getByText("All notifications marked as read")).toBeVisible();
  await expect.poll(unread).toBe(0);
  const after = (await (await page.request.get("/api/notifications?page=1")).json()) as { items: { read: boolean }[] };
  expect(after.items.every((n) => n.read)).toBe(true);
  await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
});

// SA-40 (part). source: Excel GEN-01 "in-app notifications for ... suspension ..." (ACC-15/16); the payment and cancellation
// kinds are checked in SA-36; flight change / fare change kinds need the airline flow (BLOCKED here, see results file).
test("SA-40 an admin suspension and reactivation each create one notification for the user", async ({ page, request, browser, baseURL }) => {
  desktopOnly();
  const acc = await accountWithNotifications(request, browser, baseURL, "sa40");
  expect(await loginApi(page.request, acc.email, acc.password)).toBe(200);
  const items = ((await (await page.request.get("/api/notifications?page=1")).json()) as { items: { title: string }[] }).items;
  expect(items.map((n) => n.title).sort()).toEqual(["Account Reactivated", "Account Suspended"]);
  await page.goto("/notifications");
  await expect(page.getByText("Account Suspended")).toBeVisible();
  await expect(page.getByText("Account Reactivated")).toBeVisible();
});

const notificationsWith = async (page: Page, text: string) =>
  ((await (await page.request.get("/api/notifications?page=1")).json()) as { items: { title: string; message: string }[] }).items.filter((n) => n.message.includes(text));

// SA-36 (+ SA-40 payment and cancellation kinds). source: Excel ACC-12 "blocked while upcoming Confirmed bookings"
// (409 in the code, status not in source Q0), FLT-23 confirmation notification, FLT-26 cancellation notification.
// Uses a REAL Stripe test payment (needs `stripe listen`, PAY-01) and cancels it again at the end.
test("SA-36 deactivation is refused with a clear message while a Confirmed flight booking is upcoming, and allowed after it is cancelled", async ({ page, request }) => {
  desktopOnly();
  test.setTimeout(180_000);
  const acc = await registerAccount(request, "sa36");
  expect(await loginApi(page.request, acc.email, acc.password)).toBe(200);
  const booking = await holdFlight(page.request, await demoFlight(page.request));
  let confirmed = false;
  try {
    await page.goto(`/checkout/flight/${booking.id}`);
    await page.getByRole("checkbox", { name: "I have read and accept these policies" }).click();
    await expect(page.locator("#payment-title")).toBeVisible();
    await fillTestCard(page);
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/checkout/flight/${booking.id}/done$`), { timeout: 90_000 });
    confirmed = true;
    const { reference } = (await (await page.request.get(`/api/flight-bookings/${booking.id}`)).json()) as { reference: string };
    await expect.poll(async () => (await notificationsWith(page, reference)).length, { timeout: 30_000 }).toBe(1); // SA-40: paid

    await page.goto("/account");
    await page.getByRole("button", { name: "Deactivate account" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate account" }).click();
    await expect(page.getByText(/upcoming confirmed bookings/i).first()).toBeVisible();
    expect((await page.request.delete("/api/users/me")).status()).toBe(409);
    expect(((await (await page.request.get("/api/auth/me")).json()) as { status: string }).status).toBe("active");

    expect((await page.request.post(`/api/flight-bookings/${booking.id}/cancel`)).status()).toBe(200);
    confirmed = false;
    await expect.poll(async () => (await notificationsWith(page, reference)).length).toBe(2); // SA-40: cancelled
    expect((await page.request.delete("/api/users/me")).status()).toBe(204); // now allowed (account cleanup)
  } finally {
    if (confirmed) await page.request.post(`/api/flight-bookings/${booking.id}/cancel`);
  }
});

// SA-37. source: Excel ACC-12 "...deactivate their own account... posts and public itineraries hidden to others;
// comments and reviews show 'Deleted user'" (team leader 23 Nov), ACC-04 (cannot log in). Race part (booking at the same
// moment) is not deterministic: only the sequential second attempt is checked. Leaves one comment of the deactivated
// audit account on a demo post (no API deletes it afterwards).
test("SA-37 deactivating logs out, hides the user's post, shows Deleted user on their comment, and the old session is dead", async ({ page, request, context }) => {
  desktopOnly();
  const acc = await registerAccount(request, "sa37");
  expect(await loginApi(page.request, acc.email, acc.password)).toBe(200);
  const mine = await page.request.post("/api/posts", { data: { title: `Audit SA-37 ${Date.now()}`, body: "Audit post of a user who will deactivate.", status: "published", tags: [] } });
  expect(mine.status()).toBe(201);
  const myPostId = ((await mine.json()) as { id: string }).id;
  const target = (await listPosts(request)).items.find((p) => p.author.id !== acc.id)!;
  const text = `Audit SA-37 comment ${Date.now()}`;
  expect((await page.request.post(`/api/posts/${target.id}/comments`, { data: { text } })).status()).toBe(201);
  expect((await request.get(`/api/posts/${myPostId}`)).status()).toBe(200); // visible to a guest before
  const saved = await context.cookies();

  await page.goto("/account");
  await page.getByRole("button", { name: "Deactivate account" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate account" }).click();
  await expect(page).toHaveURL(/\/$/, { timeout: 15_000 });
  expect((await context.cookies()).map((c) => c.name)).not.toContain("access_token");

  await page.goto("/login");
  await submitLogin(page, acc.email, acc.password);
  await expect(page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)"))).toContainText(/deactivated/i);
  expect([403, 404]).toContain((await request.get(`/api/posts/${myPostId}`)).status());
  for (let p = 1, total = 1; p <= total && p <= 20; p++) {
    const list = await listPosts(request, { page: p });
    total = list.totalPages;
    expect(list.items.map((i) => i.id)).not.toContain(myPostId);
  }
  // the comment stays, its author shows as "Deleted user"
  let seen = false;
  for (let p = 1; p <= 20 && !seen; p++) {
    const d = (await (await request.get(`/api/posts/${target.id}?commentsPage=${p}`)).json()) as { comments: { author: { name: string }; text: string }[] };
    if (d.comments.length === 0) break;
    const c = d.comments.find((x) => x.text === text);
    if (c) {
      expect(c.author.name).toBe("Deleted user");
      seen = true;
    }
  }
  expect(seen, "the comment is listed").toBe(true);
  // "second tab": the old session cookies no longer work
  await context.addCookies(saved);
  expect((await page.request.delete("/api/users/me")).status()).toBe(401);
  expect((await page.request.post("/api/flight-bookings/hold", { data: {} })).status()).toBe(401);
});

// SA-26 + SA-27. source: Excel ACC-07 (single-use link; invalid token refused) and ACC-01's password rule reused.
// A valid token is needed to reach success; the emailed-link specs (email/reset-password.spec.ts) cover that. Here the
// token is a made-up one, which still lets the rule check (400 on the new password) and the token check run.
test("SA-26 / SA-27 a weak new password shows the rule error under the field; a strong one with a bad token shows the link error", async ({ page }) => {
  await page.goto("/reset-password?token=not-a-real-token");
  const fill = async (value: string) => {
    await page.getByRole("textbox", { name: "New password", exact: true }).fill(value);
    await page.getByRole("textbox", { name: "Confirm new password" }).fill(value);
    await page.getByRole("button", { name: "Reset password" }).click();
  };
  await fill("short1");
  await expectFieldError(page, "newPassword");
  await fill("Strong2026ab");
  await expect(page.getByText(/invalid, expired or already used/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Request a new link" })).toBeVisible();
  await page.goto("/reset-password");
  await expect(page.getByRole("button", { name: "Reset password" })).toHaveCount(0);
});
