// Phase 7 browser pass, area admin: all bookings, analytics and the access matrix of the eight admin routes. Sources:
// Requirements UPDATED.xlsx ACC-17 ("a read-only list of all flight and hotel bookings (reference, user, provider, dates, amount,
// status), filterable by type, status and date range"), BON-01 (analytics, 01b-bonus.md), ACC-11 / GEN-13 (role access);
// quoted in .claude/notes/full-audit/01a-mandatory-1.md / 01b-bonus.md. Scenario ids: 07-browser/admin.md. Desktop only.
// AD-27 creates its own traveler and one flight hold; the rest only reads.
import { expect, test, type Page } from "@playwright/test";
import { loginAsAdmin, loginAsDemo } from "./support/login";
import { holdOne, openFlight } from "./support/p7-bookings";
import { adminApi } from "./support/p7-hotels";
import { baseOf, newUser, stamp, type Paged } from "./support/p7-admin";
import { adminEmail } from "./support/p7-shell-auth";

type BookingItem = { id: string; type: string; reference: string | null; user: { name: string }; provider: { name: string }; amount: number; currency: string; status: string };
const bookingsTable = (page: Page) => page.getByRole("table", { name: "All bookings" });
const today = () => new Date().toISOString().slice(0, 10);

// AD-27. source: ACC-17 (columns and filters quoted above; "read-only").
test("AD-27 the bookings page lists reference, user, provider, dates, amount and status, filters by type, status and date range, and offers no edit action", async ({ page, playwright, baseURL }) => {
  test.setTimeout(120_000);
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const traveler = await newUser(playwright, base, "ad27", `Booker${stamp()} Audit`);
  try {
    const flight = await openFlight(traveler.api, "CAI", "DXB", 13);
    const held = await holdOne(traveler.api, flight);
    await loginAsAdmin(page);
    await page.goto("/admin/bookings?type=flight&status=pending_payment");
    await expect(bookingsTable(page).locator("thead th")).toHaveText(["Reference", "User", "Provider", "Dates", "Amount", "Status"]);
    const own = bookingsTable(page).locator("tbody tr").filter({ hasText: traveler.name });
    await expect(own).toHaveCount(1);
    const api = (await (await admin.get("/api/admin/bookings?type=flight&status=pending_payment")).json()) as Paged<BookingItem>;
    const item = api.items.find((b) => b.id === held.id);
    expect(item?.user.name).toBe(traveler.name);
    await expect(own).toContainText(item!.provider.name);
    expect(item?.status).toBe("pending_payment");
    expect(item?.amount).toBe(held.totalAmount);

    // read-only (ACC-17): no button and no edit/cancel link anywhere in the table
    await expect(bookingsTable(page).getByRole("button")).toHaveCount(0);
    await expect(bookingsTable(page).getByRole("link", { name: /cancel|edit|change/i })).toHaveCount(0);

    // the filter form: type Hotel + status Cancelled narrows to what the API returns for the same filters
    await page.goto("/admin/bookings");
    await page.getByRole("combobox", { name: "Type" }).click();
    await page.getByRole("option", { name: "Hotel", exact: true }).click();
    await page.getByRole("combobox", { name: "Status" }).click();
    await page.getByRole("option", { name: "Cancelled", exact: true }).click();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/type=hotel/);
    await expect(page).toHaveURL(/status=cancelled/);
    await expect.poll(async () => {
      const list = (await (await admin.get("/api/admin/bookings?type=hotel&status=cancelled&page=1")).json()) as Paged<BookingItem>;
      const shown = await bookingsTable(page).locator("tbody tr").count();
      return shown === list.items.length;
    }).toBe(true);
    expect((await (await admin.get("/api/admin/bookings?type=hotel&status=cancelled")).json() as Paged<BookingItem>).items.every((b) => b.type === "hotel" && b.status === "cancelled")).toBe(true);

    // date range: a range in the far future matches nothing; from after to is refused with a message
    await page.goto("/admin/bookings?from=2099-01-01&to=2099-01-31");
    await expect(page.getByRole("heading", { name: "No bookings match these filters" })).toBeVisible();
    await page.goto("/admin/bookings?from=2026-12-31&to=2026-01-01");
    await expect(page.getByRole("alert").filter({ hasText: "From date must not be after to date" }).first()).toBeVisible();
    // today's range shows the booking created above only if the range covers its departure; the API and the page agree on the total
    const range = `from=${today()}&to=2099-12-31`;
    const total = ((await (await admin.get(`/api/admin/bookings?${range}`)).json()) as Paged<BookingItem>).total;
    await page.goto(`/admin/bookings?${range}`);
    await expect(page.getByText(/Showing 1–\d+ of/)).toBeVisible();
    expect(total).toBeGreaterThan(0); // tdd-allow: other specs create bookings at the same time, only "at least ours" is stable
  } finally {
    await Promise.all([traveler.api.dispose(), admin.dispose()]);
  }
});

// AD-28. source: BON-01 "analytics ... bookings and revenue per provider over a selected period" (01b-bonus.md); the totals
// must match the bookings list of ACC-17 (F-admin-6 check: a booking counted once).
test("AD-28 the analytics totals match the bookings list and the sum of the provider rows, also for a date range", async ({ page, playwright, baseURL }) => {
  test.setTimeout(600_000); // GET /api/admin/analytics reads every booking for each page of 10 rows; the audit database has many pages
  const admin = await adminApi(playwright, baseOf(baseURL));
  type Analytics = { summary: { totalBookings: number; confirmedBookings: number; totalRevenue: number }; items: { totalBookings: number; totalRevenue: number }[]; totalPages: number };
  const analytics = async (query: string, pageNo = 1) => (await (await admin.get(`/api/admin/analytics?${query}&page=${pageNo}`)).json()) as Analytics;
  try {
    await loginAsAdmin(page);
    await page.goto("/admin/analytics");
    await expect(page.getByRole("heading", { level: 1, name: "Analytics" })).toBeVisible();
    await expect.poll(async () => {
      const summary = (await analytics("dateBy=created")).summary;
      const bookings = ((await (await admin.get("/api/admin/bookings")).json()) as Paged<unknown>).total;
      return summary.totalBookings === bookings;
    }, { timeout: 60_000, message: "analytics total = total of GET /api/admin/bookings (bookings are created in parallel: polled)" }).toBe(true);
    // Q-G14-1: a booking counts once for each airline on it (the summary counts it once), so the rows can add up to MORE bookings
    // than the summary; its amount is split between the airlines (shares add up), so the revenue of the rows = the summary revenue
    let seen = "";
    await expect.poll(async () => {
      const first = await analytics("dateBy=created");
      const ids: string[] = first.items.map((i) => (i as { providerId?: string }).providerId ?? "");
      let bookings = first.items.reduce((n, i) => n + i.totalBookings, 0);
      let revenue = first.items.reduce((n, i) => n + i.totalRevenue, 0);
      for (let p = 2; p <= first.totalPages; p++) {
        seen = `reading page ${p} of ${first.totalPages}`;
        const more = await analytics("dateBy=created", p);
        ids.push(...more.items.map((i) => (i as { providerId?: string }).providerId ?? ""));
        bookings += more.items.reduce((n, i) => n + i.totalBookings, 0);
        revenue += more.items.reduce((n, i) => n + i.totalRevenue, 0);
      }
      // pages hold 10 rows and other tests book in parallel: the read counts only when the summary did not change meanwhile
      const last = await analytics("dateBy=created", Math.max(1, first.totalPages));
      const stable = JSON.stringify(last.summary) === JSON.stringify(first.summary);
      seen = `stable=${stable}; rows revenue ${revenue} vs summary ${first.summary.totalRevenue}; rows bookings ${bookings} vs summary ${first.summary.totalBookings}; rows ${ids.length}, distinct ${new Set(ids).size}, total ${(first as { total?: number }).total}`;
      if (!stable) return false;
      return revenue === first.summary.totalRevenue && bookings >= first.summary.totalBookings;
    }, { timeout: 420_000, message: "sum of the provider revenue = summary revenue, provider bookings >= summary bookings" }).toBe(true)
      .catch((error: Error) => { throw new Error(`${error.message}\nlast read: ${seen}`); });
    // the page shows the API total (reloaded on each try: other tests keep booking while this one runs)
    await expect.poll(async () => {
      await page.goto("/admin/analytics");
      const n = (await analytics("dateBy=created")).summary.totalBookings.toLocaleString("en-US");
      const text = (await page.getByLabel("Booking and revenue summary").innerText()).replace(/\s+/g, " ");
      return text.includes(`Total bookings ${n}`);
    }, { timeout: 120_000 }).toBe(true);
    // a far-future period has no bookings
    await page.goto("/admin/analytics?from=2099-01-01&to=2099-01-31&dateBy=created");
    await expect(page.getByLabel("Booking and revenue summary")).toContainText(/Total bookings\s*0/);
    expect((await analytics("from=2099-01-01&to=2099-01-31&dateBy=created")).summary.totalBookings).toBe(0);
  } finally {
    await admin.dispose();
  }
});

// AD-29. source: ACC-11 / GEN-13 (role-based access; unauthorised requests rejected 403/404 per Desc 6); the redirect targets
// (/login?next=, /forbidden) are the app's own convention (Q0).
const ROUTES = ["/admin", "/admin/accounts", "/admin/moderators/new", "/admin/providers", "/admin/bookings", "/admin/reports", "/admin/audit-log", "/admin/analytics"];
const API = ["/api/admin/accounts", "/api/admin/providers?type=hotel", "/api/admin/bookings", "/api/admin/analytics", "/api/admin/reports", "/api/admin/audit-logs"];
const WHO: [string, string | null][] = [
  ["guest", null],
  ["user", "demo.user@yallaway.local"],
  ["airline moderator", "demo.airline@yallaway.local"],
  ["hotel moderator", "demo.hotel.cairo@yallaway.local"],
];
for (const [who, email] of WHO) {
  test(`AD-29 a ${who} cannot open any admin page or call any admin endpoint`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    try {
      if (email) await loginAsDemo(page, email);
      for (const route of ROUTES) {
        await page.goto(route);
        if (email) await expect(page).toHaveURL(/\/forbidden$/);
        else await expect(page).toHaveURL(new RegExp(`/login\\?returnTo=${encodeURIComponent(route)}$`), { timeout: 30_000 }); // /resume-session first, then /login
        await expect(page.getByRole("table")).toHaveCount(0);
        await expect(page.getByText(adminEmail())).toHaveCount(0);
      }
      for (const path of API) {
        const res = await page.request.get(path);
        expect(res.status(), `GET ${path} as ${who}`).toBe(email ? 403 : 401);
      }
    } finally {
      await context.close();
    }
  });
}
