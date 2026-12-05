// Phase 7, area bookings-checkout-payments: the SLOW lifecycle checks that need real minutes (the hold is 10 minutes and
// the backend jobs run once a minute; there is no time hook): BK-12 (hold expiry), BK-24 (departed flight), BK-32 (GEN-11
// pending -> expired, confirmed -> completed). Titles contain "[slow]": skip them with --grep-invert "\[slow\]".
// Each test uses its own NEW account. Desktop only. A flight created by demo.airline departs about 3 minutes after the
// booking is paid and arrives 5 minutes later, so nothing shared is touched.
import { expect, test } from "@playwright/test";
import { demoPassword } from "./support/login";
import {
  SKIP_MOBILE, dayAt, details, flightsOn, holdOne, newTraveler, openFlight, paidFlight, stayFrom, stripeIntent,
} from "./support/p7-bookings";
import { holdHotel } from "./support/bookings";

test.skip(({ isMobile }) => isMobile, SKIP_MOBILE);
test.describe.configure({ mode: "parallel" });

/** "YYYY-MM-DDTHH:mm" of `date` in the time zone of an airport (the backend wants local times, FLT-03 / GEN-06). */
function local(date: Date, timeZone: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// source: Excel FLT-22 / HTL-18 "a hold lasts 10 minutes; after that the booking is Expired and seats / rooms are released"
// + PAY-01 the open PaymentIntent is cancelled; GEN-11 Pending Payment -> Expired; F-fe-hotels-7 (expired page state)
test("BK-12 BK-32 [slow] an unpaid hold expires after 10 minutes: Expired, seats and rooms back, intent cancelled, page says so", async ({ page }) => {
  test.setTimeout(16 * 60_000);
  await newTraveler(page.request, "expiry");
  const flight = await openFlight(page.request, "CAI", "LHR", 50);
  const stay = await stayFrom(page.request, "Demo Hotel London", "london", 108);
  const room = stay.rooms[0];
  const seatsBefore = (await flightsOn(page.request, "CAI", "LHR", flight.day, flight.cabinClass)).find((f) => f.id === flight.id)!.availableSeats;
  const fh = await holdOne(page.request, flight);
  const hh = await holdHotel(page.request, stay);
  // a started payment (pending PaymentIntent) that the expiry must cancel
  expect((await page.request.post(`/api/bookings/flight/${fh.id}/accept-policies`, { data: { accepted: true } })).status()).toBe(200);
  const started = await page.request.post("/api/payments", { data: { bookingType: "flight", bookingId: fh.id } });
  expect(started.ok()).toBe(true);
  await page.goto(`/checkout/flight/${fh.id}`);
  await expect(page.getByRole("button", { name: "Pay", exact: true })).toBeVisible();
  expect((await flightsOn(page.request, "CAI", "LHR", flight.day, flight.cabinClass)).find((f) => f.id === flight.id)!.availableSeats).toBe(seatsBefore - 1);

  await expect.poll(async () => (await details(page.request, "flight", fh.id)).status, { timeout: 13 * 60_000, intervals: [15_000] }).toBe("expired");
  await expect.poll(async () => (await details(page.request, "hotel", hh.id)).status, { timeout: 3 * 60_000, intervals: [10_000] }).toBe("expired");

  const flightAfter = await details(page.request, "flight", fh.id);
  expect(flightAfter.payment?.status).toBe("cancelled");
  expect((await stripeIntent(flightAfter.payment!.stripePaymentId)).status).toBe("canceled");
  expect((await flightsOn(page.request, "CAI", "LHR", flight.day, flight.cabinClass)).find((f) => f.id === flight.id)!.availableSeats).toBe(seatsBefore);
  const hotel = (await (await page.request.get(`/api/hotels/${stay.hotelId}?checkIn=${stay.checkIn}&checkOut=${stay.checkOut}`)).json()) as { availableRooms: { id: string }[] };
  expect(hotel.availableRooms.map((r) => r.id)).toContain(room.id);
  // paying an expired booking is refused and no charge is made
  expect((await page.request.post("/api/payments", { data: { bookingType: "flight", bookingId: fh.id, paymentMethodId: "pm_card_visa" } })).ok()).toBe(false);
  // the pages: expired state with a link to search again; Expired groups under Past
  for (const [kind, id, link] of [["flight", fh.id, "/flights"], ["hotel", hh.id, "/hotels"]] as const) {
    await page.goto(`/checkout/${kind}/${id}`);
    await expect(page.getByText("Your hold has expired, so this booking can no longer be paid.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Search again" })).toHaveAttribute("href", link);
    await expect(page.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);
    await page.goto(`/bookings?type=${kind}s&tab=past`);
    await expect(page.locator(`a[href="/bookings/${kind}s/${id}"]`)).toContainText("Expired");
  }
});

// source: Excel FLT-26 "cancel ... any time before departure"; GEN-11 Confirmed -> Completed (a flight after it has
// flown, Q13); FLT-25 Completed groups under Past. The completion moment is not in source (Q0): the test accepts Completed
// once the flight has arrived.
test("BK-24 BK-32 [slow] a flight that has departed cannot be cancelled; the booking becomes Completed and moves to Past", async ({ page, request }) => {
  test.setTimeout(16 * 60_000);
  const login = await request.post("/api/auth/login", { data: { email: "demo.airline@yallaway.local", password: demoPassword() } });
  expect(login.status()).toBe(200);
  const departs = new Date(Date.now() + 3 * 60_000);
  const arrives = new Date(departs.getTime() + 5 * 60_000);
  const number = `DA8${String(Date.now() % 1000).padStart(3, "0")}`;
  const created = await request.post("/api/flights", {
    data: { flightNumber: number, departureAirport: "CAI", arrivalAirport: "DXB", departureLocal: local(departs, "Africa/Cairo"), arrivalLocal: local(arrives, "Asia/Dubai") },
  });
  expect(created.status(), "create flight").toBe(201);
  const flightId = ((await created.json()) as { id: string }).id;
  expect((await request.post(`/api/flights/${flightId}/cabins`, { data: { cabinClass: "economy", seats: 3, price: 25000, freeBags: 1, maxBagWeightKg: 23 } })).ok()).toBe(true);

  await newTraveler(page.request, "departed");
  const paid = await paidFlight(page.request, { id: flightId, cabinClass: "economy" });
  expect(paid.cancellation.cancellable, "before departure it can be cancelled").toBe(true);
  await page.goto(`/bookings/flights/${paid.id}`);
  await expect(page.getByRole("button", { name: "Cancel booking", exact: true })).toBeVisible();

  await expect.poll(async () => (await details(page.request, "flight", paid.id)).status, { timeout: 12 * 60_000, intervals: [15_000] }).toBe("completed");
  const after = await details(page.request, "flight", paid.id);
  expect(after.cancellation.cancellable).toBe(false);
  expect((await page.request.post(`/api/flight-bookings/${paid.id}/cancel`)).ok()).toBe(false);
  await page.goto(`/bookings/flights/${paid.id}`);
  await expect(page.getByText("Completed", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Cancel (booking|reservation)$/ })).toHaveCount(0);
  await page.goto("/bookings?type=flights&tab=past");
  await expect(page.locator(`a[href="/bookings/flights/${paid.id}"]`)).toContainText("Completed");
  void dayAt;
});
