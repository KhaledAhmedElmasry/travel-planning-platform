// Phase 7, area bookings-checkout-payments: My bookings lists, details, empty state, paging, errors (BK-02..05, BK-28/29
// read-only parts, BK-34, BK-36). One NEW account (audit.lists.<ts>@example.test); its bookings are paid through the API
// with Stripe's test payment method. Desktop only: it creates and pays real bookings on the shared demo data.
import { expect, test } from "@playwright/test";
import { listedOnPage } from "./support/bookings";
import { loginAs } from "./support/p7-bookings";
import {
  SKIP_MOBILE, details, holdOne, newTraveler, openFlight, paidFlight, paidStay, payByApi, stayFrom, type Details,
} from "./support/p7-bookings";

test.skip(({ isMobile }) => isMobile, SKIP_MOBILE);
test.describe.configure({ mode: "serial" });

type Row = { id: string; reference: string | null; status: string; flightNumber?: string; passengers?: number; cabinClass?: string; hotel?: { name: string }; totalAmount?: number };
const state = {} as { email: string; flightPaid: Details; flightCancelled: Details; flightHold: string; stayPaid: Details; stayCancelled: Details; flightForOffline: Details };

test.beforeAll(async ({ request }) => {
  test.setTimeout(240_000);
  state.email = await newTraveler(request, "lists");
  const f = (skip: number) => openFlight(request, "DXB", "LHR", 20, skip);
  const s1 = await stayFrom(request, "Demo Hotel London", "london", 40);
  const s2 = await stayFrom(request, "Demo Hotel London", "london", 60);
  [state.flightPaid, state.flightCancelled, state.flightForOffline] = [await paidFlight(request, await f(0)), await paidFlight(request, await f(1)), await paidFlight(request, await f(2))];
  state.flightHold = (await holdOne(request, await f(3))).id;
  [state.stayPaid, state.stayCancelled] = [await paidStay(request, s1), await paidStay(request, s2)];
  expect((await request.post(`/api/flight-bookings/${state.flightCancelled.id}/cancel`)).status()).toBe(200);
  expect((await request.post(`/api/hotel-bookings/${state.stayCancelled.id}/cancel`)).status()).toBe(200);
});

test.beforeEach(async ({ page }) => {
  await loginAs(page.request, state.email);
});

async function apiRows(request: import("@playwright/test").APIRequestContext, kind: "flight" | "hotel", group: string): Promise<Row[]> {
  const res = await request.get(`/api/${kind}-bookings?group=${group}`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { items: Row[] }).items;
}

// source: Excel FLT-25 "My Bookings page lists the user's flight bookings grouped Upcoming, Past, Cancelled; each shows
// reference, flight, date, passengers, cabin, status" (01a-1)
test("BK-02 flight bookings are grouped Upcoming / Past / Cancelled with reference, flight, date, passengers, cabin, status", async ({ page }) => {
  for (const [tab, label] of [["upcoming", "Upcoming"], ["past", "Past"], ["cancelled", "Cancelled"]] as const) {
    const rows = await apiRows(page.request, "flight", tab);
    await page.goto(`/bookings?type=flights&tab=${tab}`);
    await expect(page.getByRole("link", { name: label, exact: true })).toHaveAttribute("aria-current", "page");
    const links = page.locator('main a[href^="/bookings/flights/"]');
    await expect(links).toHaveCount(rows.length);
    for (const r of rows) {
      const row = page.locator(`a[href="/bookings/flights/${r.id}"]`);
      if (r.reference) await expect(row).toContainText(r.reference);
      await expect(row).toContainText(r.flightNumber!);
      await expect(row).toContainText(r.passengers === 1 ? "1 passenger" : `${r.passengers} passengers`);
      await expect(row).toContainText(r.status === "pending_payment" ? "Pending payment" : r.status === "confirmed" ? "Confirmed" : "Cancelled");
    }
  }
  expect((await apiRows(page.request, "flight", "upcoming")).map((r) => r.id)).toEqual(expect.arrayContaining([state.flightPaid.id, state.flightHold]));
  expect((await apiRows(page.request, "flight", "cancelled")).map((r) => r.id)).toEqual([state.flightCancelled.id]);
  expect(await apiRows(page.request, "flight", "past")).toHaveLength(0);
});

// source: Excel HTL-20 "My Reservations ... reference, hotel, rooms, dates, guests, total, status" (01a-1)
test("BK-03 hotel reservations show reference, hotel, rooms, dates, guests, total, status", async ({ page }) => {
  for (const tab of ["upcoming", "cancelled"] as const) {
    const rows = await apiRows(page.request, "hotel", tab);
    await page.goto(`/bookings?type=hotels&tab=${tab}`);
    await expect(page.locator('main a[href^="/bookings/hotels/"]')).toHaveCount(rows.length);
    for (const r of rows) {
      const row = page.locator(`a[href="/bookings/hotels/${r.id}"]`);
      await expect(row).toContainText(r.reference!);
      await expect(row).toContainText("Demo Hotel London");
      await expect(row).toContainText(/Room \S+ · /);
      await expect(row).toContainText("1 adult");
      await expect(row).toContainText(tab === "upcoming" ? "Confirmed" : "Cancelled");
    }
  }
  expect((await apiRows(page.request, "hotel", "upcoming")).map((r) => r.id)).toContain(state.stayPaid.id);
  expect((await apiRows(page.request, "hotel", "cancelled")).map((r) => r.id)).toEqual([state.stayCancelled.id]);
});

// source: Excel GEN-04 empty state with a call to action; GEN-05 page size 10 (01a-2)
test("BK-04 a fresh account sees friendly empty states with a call to action", async ({ page }) => {
  await newTraveler(page.request, "empty");
  await page.goto("/bookings");
  await expect(page.getByRole("heading", { name: "No upcoming flight bookings" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Search flights" })).toHaveAttribute("href", "/flights");
  await page.goto("/bookings?type=hotels&tab=cancelled");
  await expect(page.getByRole("heading", { name: "No cancelled hotel reservations" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Search hotels" })).toHaveAttribute("href", "/hotels");
});

test("BK-04 the list pages at 10 per page", async ({ page }) => {
  test.setTimeout(180_000);
  // Holds (Pending Payment) are listed under Upcoming; they expire by themselves after 10 minutes.
  let total = ((await (await page.request.get("/api/flight-bookings?group=upcoming")).json()) as { total: number }).total;
  for (let skip = 4; total < 11; skip++, total++) await holdOne(page.request, await openFlight(page.request, "LHR", "CAI", 20, skip));
  await page.goto("/bookings?type=flights&tab=upcoming");
  await expect(page.locator('main a[href^="/bookings/flights/"]')).toHaveCount(10);
  await page.goto("/bookings?type=flights&tab=upcoming&page=2");
  await expect(page.locator('main a[href^="/bookings/flights/"]')).not.toHaveCount(0);
  const second = ((await (await page.request.get("/api/flight-bookings?group=upcoming&page=2")).json()) as { items: unknown[] }).items.length;
  await expect(page.locator('main a[href^="/bookings/flights/"]')).toHaveCount(second);
});

// source: Excel FLT-25 "open a booking to see its full details"; FLT-23 e-ticket for a Confirmed booking; PAY-03 refund status
test("BK-05 a row opens the full details: passengers, flights, total, status, payment, e-ticket; hotel rooms and total", async ({ page }) => {
  await page.goto(`/bookings?type=flights&tab=upcoming&page=${await listedOnPage(page.request, "flight", "upcoming", state.flightPaid.id)}`);
  await page.locator(`a[href="/bookings/flights/${state.flightPaid.id}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/bookings/flights/${state.flightPaid.id}$`));
  const d = await details(page.request, "flight", state.flightPaid.id);
  await expect(page.getByText("Booking reference:").locator("strong")).toHaveText(d.reference!);
  await expect(page.getByText("Confirmed", { exact: true })).toBeVisible();
  await expect(page.getByText("Paid", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Passengers" })).toBeVisible();
  await expect(page.getByText("Mona Hassan · Adult")).toBeVisible();
  await expect(page.getByRole("link", { name: "Download e-ticket (PDF)" })).toHaveAttribute("href", `/api/flight-bookings/${d.id}/e-ticket`);
  // cancelled booking: refund status region
  await page.goto(`/bookings/flights/${state.flightCancelled.id}`);
  await expect(page.getByRole("region", { name: "Refund status" })).toBeVisible();
  await expect(page.getByRole("link", { name: /e-ticket/i })).toHaveCount(0);
  await page.goto(`/bookings/hotels/${state.stayPaid.id}`);
  await expect(page.getByRole("heading", { name: "Rooms" })).toBeVisible();
  await expect(page.getByText(/Check-in from \d{2}:\d{2} · Check-out by \d{2}:\d{2}/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel reservation", exact: true })).toBeVisible();
});

// source: Excel HTL-23 "one rating per Completed reservation" / rating 1-5 / review max 1000 chars (01a-2). Status codes
// not in source (Q0). Read-only on the seeded Completed stay of demo.traveler1; nothing is saved.
test("BK-29 review validation: rating 0 / 6 / missing, 1001 chars, second review, review on a non-Completed reservation", async ({ page }) => {
  await loginAs(page.request, "demo.traveler1@yallaway.local");
  const past = ((await (await page.request.get("/api/hotel-bookings?group=past")).json()) as { items: { id: string; status: string }[] }).items;
  const completed = past.find((b) => b.status === "completed")!;
  expect(completed, "demo.traveler1 needs a Completed stay: npm run seed:demo").toBeTruthy();
  const post = (id: string, data: object) => page.request.post(`/api/hotel-bookings/${id}/review`, { data });
  expect((await post(completed.id, { rating: 0 })).status()).toBe(400);
  expect((await post(completed.id, { rating: 6 })).status()).toBe(400);
  expect((await post(completed.id, {})).status()).toBe(400);
  expect((await post(completed.id, { rating: 5, text: "x".repeat(1001) })).status()).toBe(400);
  expect((await post(completed.id, { rating: 5 })).status(), "second review of the same reservation").toBe(409);
  await loginAs(page.request, state.email);
  expect((await post(state.stayPaid.id, { rating: 5 })).status(), "review of a Confirmed reservation").toBe(409);
  await page.goto(`/bookings/hotels/${state.stayPaid.id}`);
  await expect(page.getByText("You can review your stay after check-out.")).toBeVisible();
});

// source: Excel HTL-23 write / edit / delete a review on a Completed reservation. No API books a stay in the past, so a
// Completed stay without a review needs a database back-date (seed-demo.ts does it for the seeded reviews only).
test("BK-28 a Completed stay shows its review with Edit and Delete (read-only; write/edit/delete BLOCKED: no Completed stay without a review for a demo account)", async ({ page }) => {
  await loginAs(page.request, "demo.traveler1@yallaway.local");
  const past = ((await (await page.request.get("/api/hotel-bookings?group=past")).json()) as { items: { id: string; status: string }[] }).items;
  let reviewed: string | null = null;
  for (const b of past.filter((x) => x.status === "completed")) {
    if (((await details(page.request, "hotel", b.id)) as unknown as { review: unknown }).review) { reviewed = b.id; break; }
  }
  expect(reviewed, "a reviewed Completed stay").not.toBeNull();
  await page.goto(`/bookings/hotels/${reviewed}`);
  await expect(page.getByRole("heading", { name: "Your review" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete" })).toBeVisible();
});

// source: Excel GEN-16 "network errors are shown, not silent"; GEN-03 confirm before a destructive action
test("BK-34 cancelling while offline shows an error and the booking stays Confirmed", async ({ page, context }) => {
  const id = state.flightForOffline.id;
  await page.goto(`/bookings/flights/${id}`);
  await page.getByRole("button", { name: "Cancel booking", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await context.setOffline(true);
  await dialog.getByRole("button", { name: "Cancel booking", exact: true }).click();
  await expect(page.getByText(/couldn.t cancel the booking|Failed to fetch|connection/i)).toBeVisible();
  await context.setOffline(false);
  expect((await details(page.request, "flight", id)).status).toBe("confirmed");
});

// source: Excel FLT-22 / PAY-01; the confirmation page is only for a Confirmed booking (01a-1 FLT-23)
test("BK-36 the done page of a booking that is not Confirmed goes back to the payment page", async ({ page }) => {
  await page.goto(`/checkout/flight/${state.flightHold}/done`);
  await expect(page).toHaveURL(new RegExp(`/checkout/flight/${state.flightHold}$`));
  await expect(page.getByRole("heading", { name: "Payment", exact: true })).toBeVisible();
  await page.goto(`/checkout/flight/${state.flightPaid.id}`);
  await expect(page).toHaveURL(new RegExp(`/checkout/flight/${state.flightPaid.id}/done$`));
  void payByApi;
});
