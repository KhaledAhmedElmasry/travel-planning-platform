// P-17 against the real backend. Access rules (ACC-10, ACC-11) and the content of the page, read from the demo
// user's seeded paid bookings (a new payment would need Stripe: see bookings-journey.spec.ts).
import { expect, test, type APIRequestContext } from "@playwright/test";
import { DEMO_USER, OTHER_USER } from "./support/bookings";
import { loginAsDemo } from "./support/login";

// source: Excel ACC-10 - a guest goes to login and comes back
test("a guest who opens a confirmation page is sent to log in", async ({ page }) => {
  await page.goto("/checkout/hotel/665f1c2a9b1e8a00123400a1/done");

  await expect(page).toHaveURL(/\/login\?returnTo=%2Fcheckout%2Fhotel%2F665f1c2a9b1e8a00123400a1%2Fdone$/);
});

// source: Excel ACC-11 - bookings are visible to their owner only (404 otherwise)
test("a booking that is not the user's answers 404", async ({ page }) => {
  await loginAsDemo(page, "demo.user@yallaway.local");
  const res = await page.goto("/checkout/hotel/665f1c2a9b1e8a00123400a1/done");

  expect(res?.status()).toBe(404);
});

// ---- Content of the confirmation page (F-t-payments-bookings-17, F-t-payments-bookings-26) ----
// These read demo.user's seeded PAID bookings (npm run seed:demo: flight DA201, a stay at Demo Hotel London), so they
// change nothing and run in both projects. The pay -> confirm journey with a new payment: bookings-journey.spec.ts.
type Listed = { id: string; status: string; flightNumber?: string; hotel?: { name: string } };

/** The first Confirmed booking of the logged-in user in the list that `match` accepts (all pages of Upcoming). */
async function seededBooking(request: APIRequestContext, kind: "flight" | "hotel", match: (b: Listed) => boolean): Promise<string> {
  for (let page = 1; ; page++) {
    const res = await request.get(`/api/${kind}-bookings?group=upcoming&page=${page}`);
    const body = (await res.json()) as { items: Listed[]; totalPages: number };
    const found = body.items.find((b) => b.status === "confirmed" && match(b));
    if (found) return found.id;
    if (page >= body.totalPages) throw new Error(`demo.user has no confirmed ${kind} booking to read: run npm run seed:demo`);
  }
}

// source: Excel FLT-23 "After successful payment ... generate a unique booking reference, show a confirmation page ...
// and offer a downloadable e-ticket (PDF)"
test("the flight confirmation shows the reference, the flight, the passengers and the e-ticket", async ({ page }) => {
  await loginAsDemo(page, DEMO_USER);
  const id = await seededBooking(page.request, "flight", (b) => b.flightNumber === "DA201");
  const booking = (await (await page.request.get(`/api/flight-bookings/${id}`)).json()) as {
    reference: string;
    segments: { flightNumber: string; airlineName: string; departureAirport: string; arrivalAirport: string }[];
    passengers: { fullName: string }[];
  };
  expect(booking.reference).toMatch(/\S/);

  const res = await page.goto(`/checkout/flight/${id}/done`);

  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Booking confirmed" })).toBeVisible();
  await expect(page.getByText("Booking reference:").locator("strong")).toHaveText(booking.reference);
  for (const s of booking.segments) {
    await expect(page.getByText(`${s.airlineName} · ${s.flightNumber}`)).toBeVisible();
    await expect(page.getByText(`${s.departureAirport} `).first()).toBeVisible();
  }
  for (const p of booking.passengers) await expect(page.getByRole("listitem").filter({ hasText: p.fullName }).first()).toBeVisible();
  await expect(page.getByText("Total paid")).toBeVisible();
  await expect(page.getByRole("link", { name: "Booking details" })).toHaveAttribute("href", `/bookings/flights/${id}`);
  await expect(page.getByRole("main").getByRole("link", { name: "My bookings" })).toHaveAttribute("href", "/bookings");

  // The e-ticket is a real PDF that the owner can download.
  const link = page.getByRole("link", { name: "Download e-ticket (PDF)" });
  await expect(link).toHaveAttribute("href", `/api/flight-bookings/${id}/e-ticket`);
  await expect(link).toHaveAttribute("download", "");
  const ticket = await page.request.get(`/api/flight-bookings/${id}/e-ticket`);
  expect(ticket.status()).toBe(200);
  expect(ticket.headers()["content-type"]).toContain("application/pdf");
  expect((await ticket.body()).subarray(0, 4).toString()).toBe("%PDF");
});

// source: Excel HTL-17 "After successful payment ... set the reservation (all its rooms) to Confirmed, generate a unique
// booking reference, show a confirmation page"; FLT-23 offers the e-ticket for flights only, so no e-ticket here
test("the hotel confirmation shows the reference, the hotel, the stay and the rooms, and no e-ticket", async ({ page }) => {
  await loginAsDemo(page, DEMO_USER);
  const id = await seededBooking(page.request, "hotel", (b) => b.hotel?.name === "Demo Hotel London");
  const booking = (await (await page.request.get(`/api/hotel-bookings/${id}`)).json()) as {
    reference: string;
    hotel: { name: string };
    nights: number;
    rooms: { roomNumber: string; type: string }[];
  };
  expect(booking.reference).toMatch(/\S/);

  const res = await page.goto(`/checkout/hotel/${id}/done`);

  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Booking confirmed" })).toBeVisible();
  await expect(page.getByText("Booking reference:").locator("strong")).toHaveText(booking.reference);
  await expect(page.getByText(booking.hotel.name, { exact: true })).toBeVisible();
  await expect(page.getByText(new RegExp(`· ${booking.nights} nights?$`))).toBeVisible();
  for (const r of booking.rooms) await expect(page.getByText(`Room ${r.roomNumber} · ${r.type}`)).toBeVisible();
  await expect(page.getByText("Total paid")).toBeVisible();
  await expect(page.getByRole("link", { name: "Booking details" })).toHaveAttribute("href", `/bookings/hotels/${id}`);
  await expect(page.getByRole("main").getByRole("link", { name: "My bookings" })).toHaveAttribute("href", "/bookings");
  await expect(page.getByRole("link", { name: /e-ticket/i })).toHaveCount(0);
});

// source: Excel ACC-11 - bookings are visible to their owner only (404 otherwise). F-t-payments-bookings-26: a REAL
// confirmed booking of demo.user, not a placeholder id.
test("a real confirmed booking of another user answers 404 on the confirmation page and its e-ticket", async ({ page }) => {
  await loginAsDemo(page, DEMO_USER);
  const flightId = await seededBooking(page.request, "flight", (b) => b.flightNumber === "DA201");
  const hotelId = await seededBooking(page.request, "hotel", (b) => b.hotel?.name === "Demo Hotel London");

  await loginAsDemo(page, OTHER_USER);

  for (const path of [`/checkout/flight/${flightId}/done`, `/checkout/hotel/${hotelId}/done`]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }
  // The refusal code of the e-ticket for a stranger: not in source (Q0); it must not be the PDF.
  const ticket = await page.request.get(`/api/flight-bookings/${flightId}/e-ticket`);
  expect(ticket.ok()).toBe(false);
});
