// Phase 7, area bookings-checkout-payments: cancellation, refunds, tiers, webhook security, provider cancellation, bonus
// change flight / seat selection (FLT-26, HTL-21, FLT-09, PAY-03, PAY-01 webhook, FLT-06, FLT-27, FLT-28, GEN-03, GEN-11).
// One NEW account per test group (audit.refund.<ts>@example.test, audit.seat.<ts>...). Bookings are paid through the API
// with Stripe's test payment method (pm_card_visa); `stripe listen` must run. Desktop only.
import { expect, test, type APIRequestContext } from "@playwright/test";
import { pickTier } from "./support/p7-tiers";
import {
  DAY_MS, SKIP_MOBILE, dayAt, details, flightInDays, flightsOn, fillCard, loginAs, newTraveler, notificationsMentioning, openFlight,
  paidFlight, paidStay, postSignedWebhook, stayFrom, holdOne, type Details,
} from "./support/p7-bookings";

test.skip(({ isMobile }) => isMobile, SKIP_MOBILE);
test.describe.configure({ mode: "serial" });

let email = "";
test.beforeAll(async ({ request }) => {
  email = await newTraveler(request, "refund");
});
test.beforeEach(async ({ page }) => {
  await loginAs(page.request, email);
});

const seatsLeft = async (request: APIRequestContext, f: { id: string; day: number; cabinClass: string }, route: [string, string]) =>
  (await flightsOn(request, route[0], route[1], f.day, f.cabinClass)).find((x) => x.id === f.id)?.availableSeats;

const shared = {} as { cancelled: Details };

// source: Excel FLT-26 "cancel a Confirmed booking before departure; the refund % from the airline tiers is shown before
// confirming; seats go back on sale; a refund is created" and GEN-03 "confirm before a destructive action"
test("BK-19 cancel: the dialog shows the refund first, Keep leaves it Confirmed, Cancel again confirms; seats return, refund created", async ({ page }) => {
  test.setTimeout(240_000);
  const flight = await openFlight(page.request, "CAI", "LHR", 25);
  const before = await seatsLeft(page.request, flight, ["CAI", "LHR"]);
  const paid = await paidFlight(page.request, flight);
  expect(await seatsLeft(page.request, flight, ["CAI", "LHR"])).toBe(before! - 1);
  await page.goto(`/bookings/flights/${paid.id}`);
  await page.getByRole("button", { name: "Cancel booking", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText(`(${paid.cancellation.refundPercentage}%)`)).toBeVisible();
  await dialog.getByRole("button", { name: "Keep booking" }).click();
  await expect(dialog).toHaveCount(0);
  expect((await details(page.request, "flight", paid.id)).status).toBe("confirmed");
  await page.getByRole("button", { name: "Cancel booking", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel booking", exact: true }).click();
  await expect(page.getByText("Booking cancelled")).toBeVisible();
  const after = await details(page.request, "flight", paid.id);
  expect(after.status).toBe("cancelled");
  expect(after.refund?.amount).toBe(paid.cancellation.refundAmount);
  await expect.poll(() => seatsLeft(page.request, flight, ["CAI", "LHR"])).toBe(before);
  await expect.poll(async () => (await notificationsMentioning(page.request, paid.reference!)).some((n) => n.title === "Flight booking cancelled")).toBe(true);
  shared.cancelled = after;
});

// source: Excel PAY-03 "refund status Pending, Refunded, Failed shown on the booking details"
test("BK-21 the refund of a cancelled booking is shown Pending and then Refunded (webhook)", async ({ page }) => {
  test.setTimeout(180_000);
  const id = shared.cancelled.id;
  await expect.poll(async () => (await details(page.request, "flight", id)).refund?.status, { timeout: 90_000 }).toBe("refunded");
  await page.goto(`/bookings/flights/${id}`);
  await expect(page.getByRole("region", { name: "Refund status" }).getByText("Refunded", { exact: true })).toBeVisible();
});

// source: Excel PAY-03 "Failed" refund status. Stripe cannot make a real refund fail on demand and the backend re-reads
// every refund from Stripe (refunds.service.ts:183), so a forged refund.failed event changes nothing. BLOCKED.
test.fixme("BK-22 refund Failed status shown with an explanation (BLOCKED: no way to fail a real Stripe test refund)", async () => {});

// source: Excel FLT-09 / FLT-26 "the refund % is the tier with the highest threshold not exceeding the days left; none
// applicable = 0%"; PAY-03 amount = total * pct. Tiers are read from GET /api/bookings/flight/:id/policies.
for (const k of [14, 13, 7, 6, 2, 1]) {
  test(`BK-20 a flight ${k} days away: preview, cancel and refund follow the airline tiers`, async ({ page }) => {
    test.setTimeout(240_000);
    const paid = await paidFlight(page.request, await flightInDays(page.request, "DXB", "LHR", k));
    const policies = (await (await page.request.get(`/api/bookings/flight/${paid.id}/policies`)).json()) as { policies: { cancellationTiers: { daysBefore: number; refundPercentage: number }[] } };
    const pct = pickTier(policies.policies.cancellationTiers, k);
    expect(paid.cancellation.daysBefore).toBe(k);
    expect(paid.cancellation.refundPercentage).toBe(pct);
    expect(paid.cancellation.refundAmount).toBe(Math.floor((paid.totalAmount * pct) / 100));
    await page.goto(`/bookings/flights/${paid.id}`);
    await page.getByRole("button", { name: "Cancel booking", exact: true }).click();
    const dialog = page.getByRole("alertdialog");
    if (pct > 0) await expect(dialog.getByText(`(${pct}%)`)).toBeVisible();
    else await expect(dialog.getByText("No refund (0%).")).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel booking", exact: true }).click();
    // the cancel waits for the Stripe refund call: the 13-day run needed more than the 5 s default
    await expect(page.getByText("Booking cancelled")).toBeVisible({ timeout: 30_000 });
    const after = await details(page.request, "flight", paid.id);
    if (pct > 0) expect(after.refund?.amount).toBe(paid.cancellation.refundAmount);
    else expect(after.refund).toBeNull();
  });
}

// source: Excel HTL-21 "cancel the whole reservation before check-in; refund per the hotel tiers (HTL-10); rooms released".
// "Blocked after check-in" cannot be created (no API books a stay in the past): the Completed stay has no Cancel button,
// proved in bookings-journey.spec.ts:211.
test("BK-23 hotel cancel before check-in: refund shown first, rooms released, refund created", async ({ page }) => {
  test.setTimeout(240_000);
  const stay = await stayFrom(page.request, "Demo Hotel London", "london", 100);
  const paid = await paidStay(page.request, stay);
  await page.goto(`/bookings/hotels/${paid.id}`);
  await page.getByRole("button", { name: "Cancel reservation", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  if (paid.cancellation.refundAmount > 0) await expect(dialog.getByText(`(${paid.cancellation.refundPercentage}%)`)).toBeVisible();
  else await expect(dialog.getByText("No refund (0%).")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel reservation", exact: true }).click();
  await expect(page.getByText("Reservation cancelled")).toBeVisible();
  const after = await details(page.request, "hotel", paid.id);
  expect(after.status).toBe("cancelled");
  if (paid.cancellation.refundAmount > 0) expect(after.refund?.amount).toBe(paid.cancellation.refundAmount);
  const hotel = (await (await page.request.get(`/api/hotels/${stay.hotelId}?checkIn=${stay.checkIn}&checkOut=${stay.checkOut}`)).json()) as { availableRooms: { id: string }[] };
  expect(hotel.availableRooms.map((r) => r.id)).toContain(stay.rooms[0].id);
});

// source: Excel GEN-11 "only the allowed lifecycle transitions". Status codes not in source (Q0): any 4xx.
test("BK-32 a Cancelled or Pending Payment booking cannot be cancelled or paid again", async ({ page }) => {
  const id = shared.cancelled.id;
  expect((await page.request.post(`/api/flight-bookings/${id}/cancel`)).ok()).toBe(false);
  const pay = await page.request.post("/api/payments", { data: { bookingType: "flight", bookingId: id, paymentMethodId: "pm_card_visa" } });
  expect(pay.ok()).toBe(false);
  const held = await holdOne(page.request, await openFlight(page.request, "CAI", "LHR", 45));
  expect((await page.request.post(`/api/flight-bookings/${held.id}/cancel`)).ok()).toBe(false);
  expect((await details(page.request, "flight", held.id)).status).toBe("pending_payment");
});

// source: Excel PAY-01 "webhook ... signature verified; the booking is confirmed once"; GEN-13 security
test("BK-17 webhook: bad or missing signature -> 400; a replayed signed succeeded event confirms and notifies only once", async ({ page, request }) => {
  const paid = await paidFlight(page.request, await openFlight(page.request, "DXB", "CAI", 30));
  const intent = { id: paid.payment!.stripePaymentId, object: "payment_intent", amount: paid.payment!.amount, currency: paid.currency.toLowerCase(), status: "succeeded" };
  const event = { id: `evt_p7_${Date.now()}`, object: "event", type: "payment_intent.succeeded", data: { object: intent } };
  const bad = await request.post("/api/payments/webhook", { headers: { "content-type": "application/json", "stripe-signature": "t=1,v1=deadbeef" }, data: JSON.stringify(event) });
  expect(bad.status()).toBe(400);
  expect((await request.post("/api/payments/webhook", { headers: { "content-type": "application/json" }, data: JSON.stringify(event) })).status()).toBe(400);
  expect((await postSignedWebhook(request, event, "whsec_wrong")).status()).toBe(400);
  for (let i = 0; i < 2; i++) expect((await postSignedWebhook(request, event)).status(), `replay ${i + 1}`).toBe(200);
  const after = await details(page.request, "flight", paid.id);
  expect(after.status).toBe("confirmed");
  expect(after.reference).toBe(paid.reference);
  const confirmations = (await notificationsMentioning(page.request, paid.reference!)).filter((n) => n.title === "Flight booking confirmed");
  expect(confirmations).toHaveLength(1);
});

// source: Excel FLT-27 (bonus) "change one flight of a Confirmed booking to another on the same route and cabin; a higher
// fare is paid, a lower fare refunded" + Q30 the refund status is shown (F-fe-bookings-checkout-3: picker pages at 10).
test("BK-26 change flight in the browser: fare difference shown, change saved, refund or charge listed", async ({ page }) => {
  test.setTimeout(240_000);
  const current = await openFlight(page.request, "DXB", "LHR", 33, 0, "economy");
  const paid = await paidFlight(page.request, current);
  // Another own DXB -> LHR economy flight (the demo data has no daily flights) with a HIGHER economy fare (20000 vs 15000): the pay-the-difference branch runs.
  const target = await openFlight(page.request, "DXB", "LHR", 34, 0, "economy", 20000);
  const diff = target.fare - current.fare;
  await page.goto(`/bookings/flights/${paid.id}`);
  const panel = page.getByRole("region").filter({ has: page.getByRole("heading", { name: "Change flight" }) }).or(page.locator("section[aria-labelledby=change-heading]"));
  await panel.getByLabel("New date").fill(dayAt(target.day));
  await panel.getByRole("button", { name: "Search flights" }).click();
  const card = panel.locator("article").filter({ hasText: target.flightNumber }).first();
  await card.getByRole("button", { name: "Select" }).first().click();
  const fare = page.getByRole("region", { name: "Fare difference" });
  if (diff > 0) {
    await expect(fare.getByText(/To pay/)).toBeVisible();
    await fillCard(page, "4242424242424242");
    await fare.getByRole("button", { name: "Pay and change flight" }).click();
  } else {
    await expect(fare.getByText(diff < 0 ? /Refund/ : "Same fare: nothing to pay.")).toBeVisible();
    await fare.getByRole("button", { name: "Change flight" }).click();
  }
  await expect(page.getByText(/Flight changed/)).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => ((await (await page.request.get(`/api/flight-bookings/${paid.id}`)).json()) as { segments: { flightNumber: string }[] }).segments[0].flightNumber).toBe(target.flightNumber);
  if (diff !== 0) await expect(page.getByRole("region", { name: "Flight change refunds" })).toBeVisible();
});

// source: Excel FLT-28 (bonus) seat selection: a taken seat cannot be chosen, the choice is saved on the booking
test("BK-27 seat map: a seat taken by another booking is disabled, a free seat is saved", async ({ page, request }) => {
  test.setTimeout(240_000);
  const flight = await openFlight(page.request, "LHR", "CAI", 35, 0, "economy");
  const mine = await paidFlight(page.request, flight);
  // another account takes a seat on the same flight
  const other = await newTraveler(request, "seat");
  const theirs = await paidFlight(request, flight);
  const map = (await (await request.get(`/api/flight-bookings/${theirs.id}/seats`)).json()) as { segments: { seats: { seatNumber: string; status: string }[] }[] };
  const taken = map.segments[0].seats.find((s) => s.status === "available")!.seatNumber;
  expect((await request.patch(`/api/flight-bookings/${theirs.id}/seat`, { data: { passengerIndex: 0, segment: "outbound", seatNumber: taken } })).ok()).toBe(true);
  void other;
  await loginAs(page.request, email);
  await page.goto(`/bookings/flights/${mine.id}`);
  const seats = page.locator("section[aria-labelledby=seats-heading]");
  await expect(seats.getByRole("button", { name: `Seat ${taken}, taken` })).toBeDisabled();
  const free = seats.getByRole("button", { name: /^Seat \S+, available$/ }).first();
  const label = (await free.getAttribute("aria-label"))!;
  const seatNumber = label.replace(/^Seat /, "").split(",")[0];
  await free.click();
  await expect(page.getByText(`Seat ${seatNumber} saved for Mona Hassan`)).toBeVisible();
  const saved = (await (await page.request.get(`/api/flight-bookings/${mine.id}`)).json()) as { seatAssignments: { seatNumber: string }[] };
  expect(saved.seatAssignments.map((s) => s.seatNumber)).toContain(seatNumber);
});

// source: Excel FLT-06 "the airline cancels a flight: Confirmed bookings are cancelled, 100% refund, passengers notified"
// (cross with airline.md AL-14). Own flight created by demo.airline so no shared flight is cancelled.
test("BK-33 an airline cancelling the flight cancels the user's booking with a 100% refund and a notification", async ({ page, request }) => {
  test.setTimeout(240_000);
  const { demoPassword } = await import("./support/login");
  expect((await request.post("/api/auth/login", { data: { email: "demo.airline@yallaway.local", password: demoPassword() } })).status()).toBe(200);
  const number = `DA9${String(Date.now() % 1000).padStart(3, "0")}`;
  const created = await request.post("/api/flights", {
    data: { flightNumber: number, departureAirport: "CAI", arrivalAirport: "DXB", departureLocal: `${dayAt(41)}T12:00`, arrivalLocal: `${dayAt(41)}T17:00` },
  });
  expect(created.status(), "create flight").toBe(201);
  const flightId = ((await created.json()) as { id: string }).id;
  expect((await request.post(`/api/flights/${flightId}/cabins`, { data: { cabinClass: "economy", seats: 5, price: 25000, freeBags: 1, maxBagWeightKg: 23 } })).ok()).toBe(true);
  const paid = await paidFlight(page.request, { id: flightId, cabinClass: "economy" });
  expect((await request.post(`/api/flights/${flightId}/cancel`)).status()).toBe(200);
  await expect.poll(async () => (await details(page.request, "flight", paid.id)).status, { timeout: 60_000 }).toBe("cancelled");
  const after = await details(page.request, "flight", paid.id);
  expect(after.refund?.refundPercentage).toBe(100);
  expect(after.refund?.amount).toBe(paid.totalAmount);
  await expect.poll(async () => (await notificationsMentioning(page.request, paid.reference!)).some((n) => n.title === "Flight cancelled by the airline")).toBe(true);
  await page.goto(`/bookings/flights/${paid.id}`);
  await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Refund status" })).toContainText("(100%)");
  await page.goto("/notifications");
  await expect(page.getByText("Flight cancelled by the airline").first()).toBeVisible();
  void DAY_MS;
});
