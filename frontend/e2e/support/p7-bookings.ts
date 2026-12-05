// Phase 7 helpers (bookings, checkout, payments): a NEW account per spec file, flights on a given route and day,
// hotel stays from a given day, a payment made through the API (Stripe test payment method, so a spec that needs
// many Confirmed bookings does not drive the card iframe each time), the Stripe API (read only) and a signed webhook.
// The card iframe itself is driven by fillTestCard / fillCard in the specs that test the payment page.
// Passwords are never written here: the demo password of backend/.env is used for the new accounts.
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, request as pwRequest, type APIRequestContext, type Page } from "@playwright/test";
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

const BASE_URL = "http://localhost:3001";
const AIRPORT_ZONE: Record<string, string> = { CAI: "Africa/Cairo", DXB: "Asia/Dubai", LHR: "Europe/London" };
const CABINS = [
  { cabinClass: "economy", seats: 60, price: 15000, freeBags: 1, maxBagWeightKg: 23 },
  { cabinClass: "premium_economy", seats: 24, price: 30000, freeBags: 2, maxBagWeightKg: 23 },
  { cabinClass: "business", seats: 12, price: 60000, freeBags: 2, maxBagWeightKg: 32 },
  { cabinClass: "first", seats: 4, price: 120000, freeBags: 3, maxBagWeightKg: 32 },
];
const sessions = new Map<string, Promise<APIRequestContext>>();

/** A separate API session of a demo moderator (the traveler's own cookies stay untouched); same seed accounts as seed-demo.ts. */
function moderator(email: string): Promise<APIRequestContext> {
  let session = sessions.get(email);
  if (!session) {
    session = (async () => {
      const ctx = await pwRequest.newContext({ baseURL: BASE_URL });
      await loginAs(ctx, email);
      return ctx;
    })();
    sessions.set(email, session);
  }
  return session;
}

/** Local time (YYYY-MM-DDTHH:mm) at `zone` of the instant `at`, the format of POST /api/flights. */
const localIn = (at: number, zone: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(at)
    .replace(" ", "T");

/** Creates an own flight of Demo Air (unique number, all 4 cabins as the seed) departing `day` whole days from now. */
async function createFlight(origin: string, destination: string, day: number, cabinClass?: string, economyFare = 15000): Promise<OpenFlight> {
  const mod = await moderator("demo.airline@yallaway.local");
  // Departure between 1 h and 23 h after `day` x 24 h (so whole days left = day, FLT-09), as close to the middle as the
  // search day allows: GET /api/flights/search?departureDate= is the LOCAL date at the origin airport.
  const base = Date.now() + day * DAY_MS;
  const hours = Array.from({ length: 45 }, (_, i) => 1 + i * 0.5)
    .filter((h) => localIn(base + h * 3_600_000, AIRPORT_ZONE[origin]).slice(0, 10) === dayAt(day))
    .sort((a, b) => Math.abs(a - 12) - Math.abs(b - 12))[0];
  expect(hours, `a departure time on ${dayAt(day)} at ${origin}`).toBeDefined();
  const dep = base + hours * 3_600_000;
  let flightNumber = "";
  let flightId = "";
  for (let attempt = 0; attempt < 10 && !flightId; attempt++) {
    flightNumber = `XQ${1000 + Math.floor(Math.random() * 9000)}`;
    const res = await mod.post("/api/flights", {
      data: {
        flightNumber,
        departureAirport: origin,
        arrivalAirport: destination,
        departureLocal: localIn(dep, AIRPORT_ZONE[origin]),
        arrivalLocal: localIn(dep + 3 * 3_600_000, AIRPORT_ZONE[destination]),
      },
    });
    if (res.status() === 409) continue;
    expect(res.status(), `create flight ${flightNumber}`).toBe(201);
    flightId = ((await res.json()) as { id: string }).id;
  }
  expect(flightId, "own flight created").not.toBe("");
  for (const cabin of CABINS.map((c) => (c.cabinClass === "economy" ? { ...c, price: economyFare } : c))) {
    expect((await mod.post(`/api/flights/${flightId}/cabins`, { data: cabin })).status(), `add ${cabin.cabinClass}`).toBe(201);
  }
  const chosen = { ...CABINS.find((c) => c.cabinClass === (cabinClass ?? "economy"))!, ...(!cabinClass || cabinClass === "economy" ? { price: economyFare } : {}) };
  return { id: flightId, flightNumber, cabinClass: chosen.cabinClass, day, departureAt: new Date(dep).toISOString(), fare: chosen.price, availableSeats: chosen.seats };
}

/** A new own open flight on the route departing `fromDay` days from now (every call is a new flight, so `skip` is not needed). */
export async function openFlight(_request: APIRequestContext, origin: string, destination: string, fromDay: number, _skip?: number, cabinClass?: string, economyFare?: number): Promise<OpenFlight> {
  return createFlight(origin, destination, fromDay, cabinClass, economyFare);
}

/** Whole days between now and the departure, as the backend counts them (floor, FLT-09). */
export const daysBefore = (departureAt: string) => Math.floor((new Date(departureAt).getTime() - Date.now()) / DAY_MS);

/** An own flight departing in exactly `k` whole days (floor of the days left = k, FLT-09). */
export async function flightInDays(_request: APIRequestContext, origin: string, destination: string, k: number): Promise<OpenFlight> {
  return createFlight(origin, destination, k);
}

const PASSENGER = { type: "adult", fullName: "Mona Hassan", dateOfBirth: "1990-01-01", passportNumber: "A1234567" };

/** One real hold of 1 adult (Pending Payment); logged in as the owner. */
export async function holdOne(request: APIRequestContext, flight: { id: string; cabinClass: string }, passengers = [PASSENGER]): Promise<{ id: string; totalAmount: number }> {
  const res = await request.post("/api/flight-bookings/hold", { data: { segments: [{ flightId: flight.id, cabinClass: flight.cabinClass }], passengers } });
  expect(res.status(), "flight hold").toBe(201);
  return (await res.json()) as { id: string; totalAmount: number };
}

/** A new own room of `hotelName` (as its demo moderator, like the seed) bookable for a 2-night stay starting `startDay` days from now. */
export async function stayFrom(request: APIRequestContext, hotelName: string, city: string, startDay: number): Promise<Stay> {
  const [checkIn, checkOut] = [dayAt(startDay), dayAt(startDay + 2)];
  // The search lists a hotel only when a room is free, so the id is looked up on any free night of the next 60 days.
  let hotel: { id: string; name: string } | undefined;
  for (let probe = 1; probe <= 59 && !hotel; probe += 2) {
    const search = await request.get(`/api/hotels/search?city=${city}&checkIn=${dayAt(probe)}&checkOut=${dayAt(probe + 1)}&guests=1`);
    hotel = ((await search.json()) as { items: { id: string; name: string }[] }).items.find((h) => h.name === hotelName);
  }
  if (!hotel) throw new Error(`${hotelName} not found in ${city}: run npm run seed:demo`);
  const cityId = ((await (await request.get(`/api/hotels/${hotel.id}`)).json()) as { cityId: string }).cityId;
  const mod = await moderator(`demo.hotel.${cityId}@yallaway.local`);
  const roomNumber = `E${Date.now() % 1_000_000}${Math.floor(Math.random() * 100)}`;
  const created = await mod.post(`/api/hotels/${hotel.id}/rooms`, {
    data: { roomNumber, type: "Single", beds: 1, maxOccupancy: 1, pricePerNight: 8000, tags: [city], comments: [], likedBy: [] },
  });
  expect(created.status(), `create room ${roomNumber}`).toBe(201);
  const avail = await mod.post(`/api/hotels/${hotel.id}/rooms/${((await created.json()) as { id: string }).id}/availability`, { data: { from: checkIn, to: dayAt(startDay + 3) } });
  expect(avail.status(), "room availability").toBe(201);
  const details = await request.get(`/api/hotels/${hotel.id}?checkIn=${checkIn}&checkOut=${checkOut}`);
  const rooms = (((await details.json()) as { availableRooms?: (Room & { roomNumber: string })[] }).availableRooms ?? []).filter((r) => r.roomNumber === roomNumber);
  expect(rooms.length, `own room ${roomNumber} bookable`).toBe(1);
  return { hotelId: hotel.id, checkIn, checkOut, rooms };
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
