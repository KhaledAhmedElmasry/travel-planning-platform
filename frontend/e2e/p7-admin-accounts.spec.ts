// Phase 7 browser pass, area admin: the admin overview and the accounts page (/admin, /admin/accounts). Sources:
// Requirements UPDATED.xlsx ACC-07a, ACC-14, ACC-15, ACC-16, GEN-01, GEN-03, GEN-05, GEN-07, GEN-14, GEN-16 (quoted in
// .claude/notes/full-audit/01a-mandatory-1.md / -2.md); scenario ids: 07-browser/admin.md. Desktop project only.
// Every mutating test creates its own accounts (audit.<tag>.<timestamp>@example.test) and its own airline/flight;
// the seeded admin and the demo accounts are only read.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { loginAsAdmin } from "./support/login";
import { openFlight, paidFlight, details } from "./support/p7-bookings";
import { adminApi } from "./support/p7-hotels";
import { adminEmail, expectFieldError } from "./support/p7-shell-auth";
import {
  accountByEmail,
  accountsApi,
  bareAirline,
  baseOf,
  findAudit,
  newModerator,
  newPost,
  newUser,
  notificationsWith,
  stamp,
  tempPassword,
  guestStatus,
  type Paged,
} from "./support/p7-admin";

const ROLE_LABEL: Record<string, string> = { user: "Traveler", admin: "Admin", airline_moderator: "Airline moderator", hotel_moderator: "Hotel moderator" };
const STATUS_LABEL: Record<string, string> = { active: "Active", suspended: "Suspended", deactivated: "Deactivated" };

const accountsTable = (page: Page) => page.getByRole("table", { name: "Accounts" });
const rowOf = (page: Page, email: string): Locator => accountsTable(page).locator("tbody tr").filter({ hasText: email });
const filterForm = (page: Page) => page.getByRole("main").locator("form").first();

async function search(page: Page, text: string): Promise<void> {
  await page.getByPlaceholder("Search accounts").fill(text);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/search=/);
}

async function pick(page: Page, trigger: Locator, option: string): Promise<void> {
  await trigger.click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function sidewaysOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

// AD-01 is EXISTING: p7-shell-auth-access.spec.ts "SA-13 the admin logs in and lands on /admin" (the loop at line 195).

// AD-02. source: GEN-14 (consistent navigation: every link leads to its page, none is a 404); sidebar labels = lib/nav.ts.
test("AD-02 every sidebar item, overview card, See all link and quick action opens its admin page", async ({ page }) => {
  test.setTimeout(180_000); // 8 sidebar pages + 9 overview links on the production build, some slow (Analytics)
  await loginAsAdmin(page);
  await page.goto("/admin");
  const sidebar = page.getByRole("navigation", { name: "Dashboard" });
  const pages: [string, string, string][] = [
    ["Overview", "/admin", "Admin overview"],
    ["Accounts", "/admin/accounts", "Accounts"],
    ["Create moderator", "/admin/moderators/new", "Create moderator"],
    ["Providers", "/admin/providers\\?type=airline&page=1", "Providers"],
    ["Analytics", "/admin/analytics", "Analytics"],
    ["Bookings", "/admin/bookings", "All bookings"],
    ["Reports", "/admin/reports", "Reports"],
    ["Audit log", "/admin/audit-log", "Audit log"],
  ];
  for (const [label, path, heading] of pages) {
    await sidebar.getByRole("link", { name: label, exact: true }).click();
    // some admin pages (Analytics) take longer than the 5 s default to render on the production build
    await expect(page).toHaveURL(new RegExp(`${path}$`), { timeout: 30_000 });
    await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible({ timeout: 30_000 });
  }
  const fromOverview: [() => Locator, string, string][] = [
    [() => page.getByRole("main").getByRole("link", { name: /^Open reports/ }), "/admin/reports", "Reports"],
    [() => page.getByRole("main").getByRole("link", { name: /^Users/ }), "/admin/accounts", "Accounts"],
    [() => page.getByRole("main").getByRole("link", { name: /^Moderators/ }), "/admin/accounts", "Accounts"],
    [() => page.getByRole("main").getByRole("link", { name: /^Suspended/ }), "/admin/accounts", "Accounts"],
    [() => page.getByRole("region", { name: "Open reports" }).getByRole("link", { name: "See all" }), "/admin/reports", "Reports"],
    [() => page.getByRole("region", { name: "Recent audit log" }).getByRole("link", { name: "See all" }), "/admin/audit-log", "Audit log"],
    [() => page.getByRole("link", { name: "Create moderator", exact: true }).last(), "/admin/moderators/new", "Create moderator"],
    [() => page.getByRole("link", { name: "Create airline", exact: true }), "/admin/providers\\?type=airline&page=1", "Providers"],
    [() => page.getByRole("link", { name: "Create hotel", exact: true }), "/admin/providers\\?type=airline&page=1", "Providers"],
  ];
  for (const [link, path, heading] of fromOverview) {
    await page.goto("/admin");
    await link().click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
  }
});

// AD-03. source: ACC-14 "a paginated list of all accounts (name, email, role, status, registration date)"; GEN-05 page size
// 10 (not in source as a number: Desc 6.7 only says pagination; the page size 10 is Q0 "not in source").
test("AD-03 the accounts page lists name, email, role, status and registration date, 10 per page, like GET /api/admin/accounts", async ({ page, playwright, baseURL }) => {
  const admin = await adminApi(playwright, baseOf(baseURL));
  await loginAsAdmin(page);
  const before = await accountsApi(admin, { page: 1 });
  expect(before.pageSize).toBe(10);
  expect(before.total, "needs more than 10 accounts (npm run seed:demo)").toBeGreaterThan(10); // tdd-allow: the shared database size is not fixed; only "more than one page" matters
  await page.goto("/admin/accounts");
  const table = accountsTable(page);
  await expect(table.locator("thead th")).toHaveText(["Name", "Email", "Role", "Status", "Registered", "Actions"]);
  const rows = table.locator("tbody tr");
  await expect(rows).toHaveCount(10);
  const after = await accountsApi(admin, { page: 1 });
  const known = new Map([...before.items, ...after.items].map((a) => [a.email, a]));
  for (let i = 0; i < 10; i++) {
    const cells = rows.nth(i).locator("td");
    const email = (await cells.nth(1).innerText()).trim();
    const api = known.get(email);
    expect(api, `row ${email} is in GET /api/admin/accounts page 1`).toBeDefined(); // tdd-allow: a lookup result is an object whose id is generated by the server; its fields are compared right after
    await expect(cells.nth(0)).toHaveText(api!.name);
    await expect(cells.nth(2)).toHaveText(ROLE_LABEL[api!.role]);
    await expect(cells.nth(3)).toContainText(STATUS_LABEL[api!.status]);
    expect((await cells.nth(4).innerText()).trim(), "registration date shown").not.toBe(""); // tdd-allow: the date format is a component choice (Q0); only "shown" matters
  }
  await expect(page.getByText(/Showing 1–10 of/)).toBeVisible();
  await admin.dispose();
});

// AD-04. source: ACC-14 "search by name or email". Empty state wording = components (GEN-17 not in source).
test("AD-04 search finds an account by part of its name or of its email, and a search without a match shows the empty state", async ({ page, playwright, baseURL }) => {
  const admin = await adminApi(playwright, baseOf(baseURL));
  const token = stamp();
  const user = await newUser(playwright, baseOf(baseURL), "ad04", `Findme${token} Person`, false);
  try {
    await loginAsAdmin(page);
    await page.goto("/admin/accounts");
    await search(page, `ndme${token}`); // part of the name
    await expect(accountsTable(page).locator("tbody tr")).toHaveCount(1);
    await expect(rowOf(page, user.email)).toContainText(`Findme${token} Person`);
    expect((await accountsApi(admin, { search: `ndme${token}` })).items.map((a) => a.email)).toEqual([user.email]);

    await search(page, user.email.slice(6, 24)); // part of the email
    await expect(rowOf(page, user.email)).toBeVisible();
    expect((await accountsApi(admin, { search: user.email.slice(6, 24) })).items.map((a) => a.email)).toContain(user.email);

    const nothing = `no-such-account-${token}`;
    await search(page, nothing);
    await expect(page.getByRole("heading", { name: "No accounts match these filters" })).toBeVisible();
    expect((await accountsApi(admin, { search: nothing })).total).toBe(0);
  } finally {
    await user.api.dispose();
    await admin.dispose();
  }
});

// AD-05. source: ACC-14 "filter by role and status"; F-p5-1 (Clear filters resets without overflow).
test("AD-05 the role and status filters, alone and with the search, show the right rows and Clear filters resets them", async ({ page, playwright, baseURL }) => {
  test.setTimeout(120_000);
  const admin = await adminApi(playwright, baseOf(baseURL));
  const token = stamp();
  const active = await newUser(playwright, baseOf(baseURL), "ad05a", `Tok${token} Active`, false);
  const suspended = await newUser(playwright, baseOf(baseURL), "ad05s", `Tok${token} Suspended`, false);
  try {
    expect((await admin.patch(`/api/admin/accounts/${suspended.id}/suspend`, { data: { reason: "Phase 7 AD-05" } })).status()).toBe(200);
    // every role and every status value of the API returns only that role / status
    for (const role of Object.keys(ROLE_LABEL)) {
      const body = await accountsApi(admin, { role });
      expect(body.items.every((a) => a.role === role), `role=${role}`).toBe(true);
    }
    for (const status of Object.keys(STATUS_LABEL)) {
      const body = await accountsApi(admin, { status });
      expect(body.items.every((a) => a.status === status), `status=${status}`).toBe(true);
    }

    await loginAsAdmin(page);
    await page.goto("/admin/accounts");
    await search(page, `Tok${token}`);
    await expect(accountsTable(page).locator("tbody tr")).toHaveCount(2);

    const form = filterForm(page);
    await pick(page, form.getByRole("combobox").nth(0), "Traveler");
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page).toHaveURL(/role=user/);
    await expect(accountsTable(page).locator("tbody tr")).toHaveCount(2);

    await pick(page, filterForm(page).getByRole("combobox").nth(0), "Hotel moderator");
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page.getByRole("heading", { name: "No accounts match these filters" })).toBeVisible();

    await pick(page, filterForm(page).getByRole("combobox").nth(0), "Traveler");
    await pick(page, filterForm(page).getByRole("combobox").nth(1), "Suspended");
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page).toHaveURL(/status=suspended/);
    await expect(accountsTable(page).locator("tbody tr")).toHaveCount(1);
    await expect(rowOf(page, suspended.email)).toContainText("Suspended");
    expect((await accountsApi(admin, { search: `Tok${token}`, role: "user", status: "suspended" })).items.map((a) => a.email)).toEqual([suspended.email]);

    await pick(page, filterForm(page).getByRole("combobox").nth(1), "Active");
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page).toHaveURL(/status=active/);
    await expect(rowOf(page, active.email)).toContainText("Active");
    await expect(accountsTable(page).locator("tbody tr")).toHaveCount(1);

    await page.getByRole("link", { name: "Clear filters" }).click();
    await expect(page).toHaveURL(/\/admin\/accounts$/, { timeout: 30_000 });
    await expect(page.getByPlaceholder("Search accounts")).toHaveValue("", { timeout: 30_000 });
    await expect(filterForm(page).getByRole("combobox").nth(0)).toContainText("All roles");
    await expect(filterForm(page).getByRole("combobox").nth(1)).toContainText("All statuses");
    expect(await sidewaysOverflow(page)).toBe(0); // GEN-14 no sideways scroll
  } finally {
    await Promise.all([active.api.dispose(), suspended.api.dispose(), admin.dispose()]);
  }
});

// AD-06. source: GEN-05 pagination (Desc 6.7 "filtering, sorting, and pagination"; the size 10 is Q0).
test("AD-06 page 2 of the accounts page shows the next accounts and the pagination text", async ({ page, playwright, baseURL }) => {
  test.setTimeout(150_000); // the paired page reads may be retried (see below)
  const admin = await adminApi(playwright, baseOf(baseURL));
  const first = await accountsApi(admin, { page: 1 });
  expect(first.total, "needs more than 10 accounts (npm run seed:demo)").toBeGreaterThan(10); // tdd-allow: the shared database size is not fixed; only "more than one page" matters
  await loginAsAdmin(page);
  const rows = accountsTable(page).locator("tbody tr");
  // other tests register accounts in parallel and the newest come first, so one can slide from page 1 to page 2 between the two
  // reads: the pair of reads is retried until no registration fell between them
  await expect(async () => {
    await page.goto("/admin/accounts");
    await expect(rows).toHaveCount(10);
    const pageOne = await rows.locator("td:nth-child(2)").allInnerTexts();
    await page.getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/page=2/);
    const second = await accountsApi(admin, { page: 2 });
    await expect(rows).toHaveCount(second.items.length);
    const pageTwo = await rows.locator("td:nth-child(2)").allInnerTexts();
    expect(pageTwo.filter((email) => pageOne.includes(email)), "page 2 repeats nothing of page 1").toHaveLength(0);
  }).toPass({ timeout: 90_000 });
  await expect(page.getByText(/Showing 11–/)).toBeVisible();
  await admin.dispose();
});

// AD-07 + AD-08. source: ACC-16 "suspend and reactivate registered users. Suspended users cannot log in, their existing bookings
// remain valid, and their content stays visible unless hidden through GEN-10"; GEN-03 confirm before a destructive action;
// GEN-01 in-app notification; GEN-07 audit log "suspensions". Status codes of a refused login not in source (Q0).
test("AD-07 / AD-08 suspending a user (cancel, then confirm) blocks the login but keeps booking and content; reactivating restores the login", async ({ page, playwright, baseURL }) => {
  test.setTimeout(240_000);
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const user = await newUser(playwright, base, "ad07", `Suspend${stamp()} Target`);
  try {
    const flight = await openFlight(user.api, "CAI", "DXB", 12);
    const booking = await paidFlight(user.api, flight);
    expect(booking.status).toBe("confirmed");
    const postId = await newPost(user.api, `AD-07 post ${stamp()}`);

    await loginAsAdmin(page);
    await page.goto(`/admin/accounts?search=${encodeURIComponent(user.email)}`);
    const row = rowOf(page, user.email);
    await expect(row).toContainText("Active");
    // GEN-03: cancel first, nothing changes
    await row.getByRole("button", { name: "Suspend" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Suspend this account?");
    await expect(dialog).toContainText("Their existing bookings remain valid");
    await dialog.getByRole("button", { name: "Go back" }).click();
    await expect(dialog).toBeHidden();
    expect((await accountByEmail(admin, user.email)).status).toBe("active");
    // confirm
    await row.getByRole("button", { name: "Suspend" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Suspend account" }).click();
    await expect(row).toContainText("Suspended", { timeout: 15_000 });
    await expect(row.getByRole("button", { name: "Reactivate" })).toBeVisible();
    await expect.poll(async () => (await accountByEmail(admin, user.email)).status).toBe("suspended");

    // cannot log in; the message says suspended
    const attempt = await user.api.post("/api/auth/login", { data: { email: user.email, password: user.password } });
    expect(attempt.ok(), "a suspended user cannot log in").toBe(false);
    expect(((await attempt.json()) as { message: string }).message).toMatch(/suspended/i);
    expect((await user.api.get("/api/auth/me")).status(), "the old session is revoked (ACC-19)").toBe(401);
    // the booking stays valid (admin read-only list, newest first) and the content stays visible
    // ACC-17: the admin sees every booking in the read-only list (GET /api/flight-bookings/:id is owner-only)
    const listed = async (): Promise<string | undefined> => {
      for (let p = 1; p <= 20; p++) {
        const res = await admin.get(`/api/admin/bookings?type=flight&page=${p}`);
        expect(res.status(), "GET /api/admin/bookings").toBe(200);
        const body = (await res.json()) as Paged<{ id: string; status: string }>;
        const found = body.items.find((b) => b.id === booking.id);
        if (found) return found.status;
        if (p >= body.totalPages) break;
      }
      return undefined;
    };
    expect(await listed(), "the booking of the suspended user stays confirmed").toBe("confirmed");
    expect(await guestStatus(playwright, base, `/api/posts/${postId}`), "content stays visible").toBe(200);
    // GEN-07: audit entry of the suspension
    await expect.poll(async () => (await findAudit(admin, "suspend_account", user.id))?.item.admin.email).toBe(adminEmail());

    // AD-08: reactivate
    await row.getByRole("button", { name: "Reactivate" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("Reactivate this account?");
    await page.getByRole("alertdialog").getByRole("button", { name: "Reactivate account" }).click();
    await expect(row).toContainText("Active", { timeout: 15_000 });
    await expect.poll(async () => (await accountByEmail(admin, user.email)).status).toBe("active");
    expect((await user.api.post("/api/auth/login", { data: { email: user.email, password: user.password } })).status()).toBe(200);
    expect((await details(user.api, "flight", booking.id)).status).toBe("confirmed");
    await expect.poll(async () => (await findAudit(admin, "reactivate_account", user.id))?.item.targetType).toBe("account");
  } finally {
    await admin.patch(`/api/admin/accounts/${user.id}/reactivate`, { data: { reason: "Phase 7 cleanup" } });
    await Promise.all([user.api.dispose(), admin.dispose()]);
  }
});

// AD-09 + AD-10. source: ACC-15 "suspend and reactivate a moderator account (a suspended moderator cannot log in) and,
// separately, to deactivate and reactivate a hotel or airline".
test("AD-09 / AD-10 suspending an airline moderator blocks the login without deactivating the airline; reactivating restores it", async ({ page, playwright, baseURL }) => {
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const airline = await bareAirline(admin, "ad09");
  const mod = await newModerator(admin, "airline_moderator", airline.id, "ad09");
  const modLogin = async () => {
    const fresh = await playwright.request.newContext({ baseURL: base });
    try {
      return (await fresh.post("/api/auth/login", { data: { email: mod.email, password: mod.password } })).status();
    } finally {
      await fresh.dispose();
    }
  };
  const airlineActive = async () => {
    const res = await admin.get(`/api/admin/providers?type=airline&search=${encodeURIComponent(airline.name)}`);
    return ((await res.json()) as Paged<{ id: string; active: boolean }>).items.find((p) => p.id === airline.id)?.active;
  };
  try {
    expect(await modLogin()).toBe(200);
    await loginAsAdmin(page);
    await page.goto(`/admin/accounts?search=${encodeURIComponent(mod.email)}`);
    const row = rowOf(page, mod.email);
    await expect(row).toContainText("Airline moderator");
    await row.getByRole("button", { name: "Suspend" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Suspend account" }).click();
    await expect(row).toContainText("Suspended", { timeout: 15_000 });
    expect(await modLogin(), "a suspended moderator cannot log in").toBe(403); // not in source (Q0): backend/src/auth/auth.service.ts:180-181 ForbiddenException(ACCOUNT_SUSPENDED)
    expect(await airlineActive(), "the airline stays active (separate from the account)").toBe(true);

    await row.getByRole("button", { name: "Reactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Reactivate account" }).click();
    await expect(row).toContainText("Active", { timeout: 15_000 });
    expect(await modLogin()).toBe(200);
    expect(await airlineActive()).toBe(true);
  } finally {
    await admin.patch(`/api/admin/accounts/${mod.id}/reactivate`, { data: { reason: "Phase 7 cleanup" } });
    await admin.patch(`/api/admin/providers/airline/${airline.id}/deactivate`, { data: { reason: "Phase 7 cleanup" } });
    await admin.dispose();
  }
});

// AD-11. source: ACC-16 / ACC-15 name registered users and moderators only; nothing allows suspending an admin
// (Q-p7-ad-1: source silent, so the status code is "not in source (Q0)", the admin must simply stay active).
test("AD-11 admin rows have no suspend or reset action and the API refuses to suspend the admin", async ({ page, playwright, baseURL }) => {
  const admin = await adminApi(playwright, baseOf(baseURL));
  try {
    await loginAsAdmin(page);
    await page.goto(`/admin/accounts?search=${encodeURIComponent(adminEmail())}`);
    const row = rowOf(page, adminEmail());
    await expect(row).toContainText("Admin");
    await expect(row.getByRole("button")).toHaveCount(0);
    const own = (await accountByEmail(admin, adminEmail())).id;
    const res = await admin.patch(`/api/admin/accounts/${own}/suspend`, { data: { reason: "Phase 7 AD-11" } });
    expect(res.ok(), "suspending an admin (even yourself) is refused").toBe(false);
    expect(res.status()).toBe(403); // not in source (Q0): backend/src/admin/admin.service.ts:451-454 ForbiddenException for an admin target
    expect((await accountByEmail(admin, adminEmail())).status).toBe("active");
  } finally {
    await admin.dispose();
  }
});

// AD-12. source: ACC-07a "reset a user's or moderator's password to a temporary password. The account must set a new
// password that meets the password rules at its next login"; GEN-07 audit entry (Q9).
test("AD-12 resetting a password from the accounts page (user and moderator): weak value refused, temporary password works, the old one does not", async ({ page, playwright, baseURL }) => {
  test.setTimeout(120_000); // two accounts reset and logged in twice each on the production build
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const user = await newUser(playwright, base, "ad12u", `Reset${stamp()} User`, false);
  const airline = await bareAirline(admin, "ad12");
  const mod = await newModerator(admin, "airline_moderator", airline.id, "ad12");
  const loginStatus = async (email: string, password: string) => {
    const fresh = await playwright.request.newContext({ baseURL: base });
    try {
      const res = await fresh.post("/api/auth/login", { data: { email, password } });
      const me = res.ok() ? ((await (await fresh.get("/api/auth/me")).json()) as { mustChangePassword: boolean }).mustChangePassword : undefined;
      return { status: res.status(), mustChange: me };
    } finally {
      await fresh.dispose();
    }
  };
  try {
    await loginAsAdmin(page);
    for (const account of [{ email: user.email, id: user.id, old: user.password }, { email: mod.email, id: mod.id, old: mod.password }]) {
      await page.goto(`/admin/accounts?search=${encodeURIComponent(account.email)}`);
      const row = rowOf(page, account.email);
      await row.getByRole("button", { name: "Reset password" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText("They must change it when they next log in");
      await dialog.locator('input[name="temporaryPassword"]').fill("weak");
      await dialog.getByRole("button", { name: "Set temporary password" }).click();
      await expectFieldError(page, "temporaryPassword");
      expect((await loginStatus(account.email, account.old)).status, "a refused reset changes nothing").toBe(200);

      const temp = tempPassword();
      await dialog.locator('input[name="temporaryPassword"]').fill(temp);
      await dialog.getByRole("button", { name: "Set temporary password" }).click();
      await expect(page.getByText("Temporary password set.")).toBeVisible();
      await expect(dialog).toBeHidden();
      expect((await loginStatus(account.email, account.old)).status, "the old password stops working").toBe(401);
      expect(await loginStatus(account.email, temp)).toEqual({ status: 200, mustChange: true });
      await expect.poll(async () => (await findAudit(admin, "reset_password", account.id))?.item.admin.email).toBe(adminEmail());
    }
  } finally {
    await user.api.dispose();
    await admin.patch(`/api/admin/providers/airline/${airline.id}/deactivate`, { data: { reason: "Phase 7 cleanup" } });
    await admin.dispose();
  }
});

// AD-31. source: GEN-01 in-app notifications for important events; ACC-16 suspension. Titles/messages are Q0 (not in source).
test("AD-31 a suspended and reactivated user finds both notifications in the bell page", async ({ page, playwright, baseURL }) => {
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const user = await newUser(playwright, base, "ad31", `Notify${stamp()} User`);
  try {
    expect((await admin.patch(`/api/admin/accounts/${user.id}/suspend`, { data: { reason: "Phase 7 AD-31" } })).status()).toBe(200);
    expect((await admin.patch(`/api/admin/accounts/${user.id}/reactivate`, { data: { reason: "Phase 7 AD-31" } })).status()).toBe(200);
    expect((await user.api.post("/api/auth/login", { data: { email: user.email, password: user.password } })).status()).toBe(200);
    await expect.poll(async () => (await notificationsWith(user.api, "Account")).map((n) => n.title).sort()).toEqual(["Account Reactivated", "Account Suspended"]);
    const login = await page.request.post("/api/auth/login", { data: { email: user.email, password: user.password } });
    expect(login.status()).toBe(200);
    await page.goto("/notifications");
    await expect(page.getByText("Account Suspended")).toBeVisible();
    await expect(page.getByText("Account Reactivated")).toBeVisible();
  } finally {
    await Promise.all([user.api.dispose(), admin.dispose()]);
  }
});
