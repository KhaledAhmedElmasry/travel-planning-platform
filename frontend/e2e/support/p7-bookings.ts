// Phase 7 helpers (bookings, checkout, payments): a NEW account per spec file, flights on a given route and day,
// hotel stays from a given day, a payment made through the API (Stripe test payment method, so a spec that needs
// many Confirmed bookings does not drive the card iframe each time), the Stripe API (read only) and a signed webhook.
// The card iframe itself is driven by fillTestCard / fillCard in the specs that test the payment page.
// Passwords are never written here: the demo password of backend/.env is used for the new accounts.
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { demoPassword } from "./login";
import { type Stay, type Room } from "./bookings";

export const dayAt = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
export const DAY_MS = 86_400_000;
export const ACCEPT = "I have read and accept these policies";
export const SKIP_MOBILE = "pays or cancels real bookings on the shared demo data: desktop project only";

/** A value from the process environment, else from backend/.env (the main agent exports backend/.env.audit). */
export function secretEnv(name: string): string {
  const fromProcess = process.env[name];
  if (fromProcess) return fromProcess;
  const env = readFileSync(join(__dirname, "..", "..", "..", "backend", ".env"), "utf8");
  const line = env.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} missing in the environment and in backend/.env`);
  return line.slice(name.length + 1).trim();
}

/** Registers `audit.<tag>.<timestamp>@example.test` through the API (ACC-01) and logs it in; returns the email. */
export async function newTraveler(request: APIRequestContext, tag: string): Promise<string> {
  const email = `audit.${tag}.${Date.now()}@example.test`;
  const reg = await request.post("/api/auth/register", { data: { name: "Audit Traveler", email, password: demoPassword(), acceptTerms: true } });
  expect(reg.status(), "register").toBe(201);
  await loginAs(request, email);
  return email;
}

/** Logs `email` in (cookies land in the request context, or in the page when `page.request` is passed). */
export async function loginAs(request: APIRequestContext, email: string): Promise<void> {
  const login = await request.post("/api/auth/login", { data: { email, password: demoPassword() } });
  expect(login.status(), `login ${email}`).toBe(200);
}

export type OpenFlight = {
  id: string;
  flightNumber: string;
  cabinClass: string;
  day: number;
  departureAt: string;
  fare: number;
  availableSeats: number;
};

type SearchItem = {
  id: string;
  flightNumber: string;
  departureAt: string;
  cabins: { cabinClass: string; price: number; availableSeats: number }[];
};

/** Every flight of GET /api/flights/search for `origin` -> `destination` on `day` days from now with an open cabin. */
export async function flightsOn(request: APIRequestContext, origin: string, destination: string, day: number, cabinClass?: string): Promise<OpenFlight[]> {
  const res = await request.get(`/api/flights/search?origin=${origin}&destination=${destination}&departureDate=${dayAt(day)}`);
  if (!res.ok()) return [];
  const items = ((await res.json()) as { items: SearchItem[] }).items;
  return items.flatMap((f) =>
    f.cabins
      .filter((c) => c.availableSeats > 0 && (!cabinClass || c.cabinClass === cabinClass))
      .slice(0, 1)
      .map((c) => ({ id: f.id, flightNumber: f.flightNumber, cabinClass: c.cabinClass, day, departureAt: f.departureAt, fare: c.price, availableSeats: c.availableSeats })),
  );
}

/** The first open flight on the route from `fromDay` to 60. `skip` lets a spec take the n-th one instead of the first. */
export async function openFlight(request: APIRequestContext, origin: string, destination: string, fromDay: number, skip = 0, cabinClass?: string): Promise<OpenFlight> {
  let seen = 0;
  for (let day = fromDay; day <= 60; day++) {
    for (const f of await flightsOn(request, origin, destination, day, cabinClass)) {
      if (seen++ >= skip) return f;
    }
  }
  throw new Error(`No open ${origin} -> ${destination} flight from day ${fromDay} to 60: run npm run seed:demo`);
}

/** Whole days between now and the departure, as the backend counts them (floor, FLT-09). */
export const daysBefore = (departureAt: string) => Math.floor((new Date(departureAt).getTime() - Date.now()) / DAY_MS);

/** A flight departing in exactly `k` whole days (the daily demo flights depart at a fixed time, so day k or k+1). */
export async function flightInDays(request: APIRequestContext, origin: string, destination: string, k: number): Promise<OpenFlight> {
  for (let day = k; day <= k + 2; day++) {
    const found = (await flightsOn(request, origin, destination, day)).find((f) => daysBefore(f.departureAt) === k);
    if (found) return found;
  }
  throw new Error(`No open ${origin} -> ${destination} flight with exactly ${k} days left: run npm run seed:demo`);
}

const PASSENGER = { type: "adult", fullName: "Mona Hassan", dateOfBirth: "1990-01-01", passportNumber: "A1234567" };

/** One real hold of 1 adult (Pending Payment); logged in as the owner. */
export async function holdOne(request: APIRequestContext, flight: { id: string; cabinClass: string }, passengers = [PASSENGER]): Promise<{ id: string; totalAmount: number }> {
  const res = await request.post("/api/flight-bookings/hold", { data: { segments: [{ flightId: flight.id, cabinClass: flight.cabinClass }], passengers } });
  expect(res.status(), "flight hold").toBe(201);
  return (await res.json()) as { id: string; totalAmount: number };
}

/** The first 2-night stay at `hotelName` from `startDay` (step 2, up to day 119) with a free room. */
export async function stayFrom(request: APIRequestContext, hotelName: string, city: string, startDay: number): Promise<Stay> {
  for (let start = startDay; start <= 117; start += 2) {
    const [checkIn, checkOut] = [dayAt(start), dayAt(start + 2)];
    const search = await request.get(`/api/hotels/search?city=${city}&checkIn=${checkIn}&checkOut=${checkOut}&guests=1`);
    const hotel = ((await search.json()) as { items: { id: string; name: string }[] }).items.find((h) => h.name === hotelName);
    if (!hotel) continue;
    const details = await request.get(`/api/hotels/${hotel.id}?checkIn=${checkIn}&checkOut=${checkOut}`);
    const rooms = ((await details.json()) as { availableRooms?: Room[] }).availableRooms ?? [];
    if (rooms.length > 0) return { hotelId: hotel.id, checkIn, checkOut, rooms };
  }
  throw new Error(`${hotelName} has no free 2-night stay from day ${startDay}: run npm run seed:demo`);
}

export type Kind = "flight" | "hotel";
export type Details = {
  id: string;
  status: string;
  reference: string | null;
  totalAmount: number;
  currency: string;
  policiesAcceptedAt: string | null;
  paymentId: string | null;
  holdExpiresAt: string | null;
  payment: { id: string; status: string; amount: number; currency: string; stripePaymentId: string; failureMessage: string | null } | null;
  refund: { id: string; amount: number; currency: string; refundPercentage: number; status: string } | null;
  cancellation: { cancellable: boolean; reason: string | null; daysBefore: number | null; refundPercentage: number; tierDaysBefore: number | null; refundAmount: number };
};

export async function details(request: APIRequestContext, kind: Kind, id: string): Promise<Details> {
  const res = await request.get(`/api/${kind}-bookings/${id}`);
  expect(res.status(), `GET ${kind} booking`).toBe(200);
  return (await res.json()) as Details;
}

/** Polls the booking until it has `status` (the Stripe webhook confirms it: allow 90 s). */
export async function waitForStatus(request: APIRequestContext, kind: Kind, id: string, status: string, timeout = 90_000): Promise<Details> {
  await expect.poll(async () => (await details(request, kind, id)).status, { timeout, intervals: [1000, 2000] }).toBe(status);
  return details(request, kind, id);
}

/** Accepts the policies (PAY-02) and pays through the API with Stripe's test payment method pm_card_visa
 *  (the Swagger way of POST /api/payments), then waits for the webhook to confirm the booking. */
export async function payByApi(request: APIRequestContext, kind: Kind, id: string, paymentMethodId = "pm_card_visa"): Promise<Details> {
  const accepted = await request.post(`/api/bookings/${kind}/${id}/accept-policies`, { data: { accepted: true } });
  expect(accepted.status(), "accept policies").toBe(200);
  const pay = await request.post("/api/payments", { data: { bookingType: kind, bookingId: id, paymentMethodId } });
  expect(pay.ok(), `POST /api/payments (${pay.status()})`).toBe(true);
  return waitForStatus(request, kind, id, "confirmed");
}

/** A Confirmed flight booking (1 adult) on `flight`, paid through the API. */
export async function paidFlight(request: APIRequestContext, flight: { id: string; cabinClass: string }): Promise<Details> {
  const held = await holdOne(request, flight);
  return payByApi(request, "flight", held.id);
}

/** A Confirmed hotel reservation of the stay's first room, paid through the API. */
export async function paidStay(request: APIRequestContext, stay: Stay, room: Room = stay.rooms[0]): Promise<Details> {
  const res = await request.post("/api/hotel-bookings", {
    data: { hotelId: stay.hotelId, checkIn: stay.checkIn, checkOut: stay.checkOut, rooms: [{ roomId: room.id, adults: 1, childrenAges: [] }] },
  });
  expect(res.status(), "hotel hold").toBe(201);
  const held = (await res.json()) as { id: string };
  return payByApi(request, "hotel", held.id);
}

/** Fills the Stripe card frame with `number` (any future expiry, any CVC: Stripe's documented test cards). */
export async function fillCard(page: Page, number: string): Promise<void> {
  const frame = page.frameLocator('iframe[title="Secure card payment input frame"]');
  await frame.locator('input[name="cardnumber"]').fill(number);
  await frame.locator('input[name="exp-date"]').fill("1234");
  await frame.locator('input[name="cvc"]').fill("123");
  const postal = frame.locator('input[name="postal"]');
  if (await postal.count()) await postal.fill("12345");
}

/** Accepts the policies on the checkout page (PAY-02) so the card form appears. */
export async function acceptPolicies(page: Page): Promise<void> {
  await page.getByRole("checkbox", { name: ACCEPT }).click();
  await expect(page.locator("#payment-title")).toBeVisible();
}

/** A PaymentIntent as Stripe's API returns it (read only, test key of backend/.env). */
export async function stripeIntent(id: string): Promise<{ id: string; amount: number; currency: string; status: string }> {
  const key = secretEnv("STRIPE_SECRET_KEY");
  const res = await fetch(`https://api.stripe.com/v1/payment_intents/${id}`, { headers: { Authorization: `Bearer ${key}` } });
  expect(res.status, "Stripe API payment intent").toBe(200);
  return (await res.json()) as { id: string; amount: number; currency: string; status: string };
}

/** POSTs a payment_intent.succeeded event signed like Stripe signs it (the secret of the listener). */
export async function postSignedWebhook(request: APIRequestContext, payload: object, secret = secretEnv("STRIPE_WEBHOOK_SECRET")) {
  const body = JSON.stringify(payload);
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  return request.post("/api/payments/webhook", { headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${v1}` }, data: body });
}

type Notification = { id: string; title: string; message: string; read: boolean };

/** The user's notifications that mention `text` (all pages, newest first). */
export async function notificationsMentioning(request: APIRequestContext, text: string): Promise<Notification[]> {
  const found: Notification[] = [];
  for (let page = 1; ; page++) {
    const res = await request.get(`/api/notifications?page=${page}`);
    expect(res.status(), "GET /api/notifications").toBe(200);
    const body = (await res.json()) as { items: Notification[]; totalPages: number };
    found.push(...body.items.filter((n) => n.message.includes(text) || n.title.includes(text)));
    if (page >= body.totalPages) return found;
  }
}
