// Booking helpers for Tester A: own Demo Air test flights ("TA" + 4 digits, created as demo.airline so the refund
// tiers can be hit on exact days), holds, API payments for setup, the Stripe card frame, booking lookups.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { request as pwRequest, type APIRequestContext, type Page, type Frame } from "@playwright/test";
import { expect, apiLogin, demoPassword, dayAt, DAY_MS } from "./fixtures";

const BASE = "http://localhost:3001";
const ZONE: Record<string, string> = { CAI: "Africa/Cairo", DXB: "Asia/Dubai", LHR: "Europe/London", RUH: "Asia/Riyadh", CDG: "Europe/Paris", FRA: "Europe/Berlin" };
let airlineCtx: Promise<APIRequestContext> | null = null;
export function airline(): Promise<APIRequestContext> {
  airlineCtx ??= (async () => {
    const r = await pwRequest.newContext({ baseURL: BASE });
    await apiLogin(r, "demo.airline@yallaway.local", demoPassword());
    return r;
  })();
  return airlineCtx;
}
const localIn = (at: number, zone: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at).replace(" ", "T");

export type Cabin = { cabinClass: string; seats: number; price: number; freeBags?: number; maxBagWeightKg?: number };
export type MyFlight = { id: string; flightNumber: string; origin: string; destination: string; date: string; departureAt: string; cabins: Cabin[] };
export const ECO = (seats = 30, price = 15000): Cabin => ({ cabinClass: "economy", seats, price, freeBags: 1, maxBagWeightKg: 23 });
export const BUS = (seats = 8, price = 60000): Cabin => ({ cabinClass: "business", seats, price, freeBags: 2, maxBagWeightKg: 32 });

/** A Demo Air flight departing `day` whole days (+ ~12 h) from now, local date at the origin = dayAt(day). */
export async function makeFlight(origin: string, destination: string, day: number, cabins: Cabin[] = [ECO()], hoursAfter?: number): Promise<MyFlight> {
  const mod = await airline();
  const base = Date.now() + day * DAY_MS;
  const h = hoursAfter ?? Array.from({ length: 45 }, (_, i) => 1 + i * 0.5).filter((x) => localIn(base + x * 3_600_000, ZONE[origin]).slice(0, 10) === dayAt(day)).sort((a, b) => Math.abs(a - 12) - Math.abs(b - 12))[0];
  const dep = base + h * 3_600_000;
  for (let attempt = 0; attempt < 10; attempt++) {
    const flightNumber = `TA${1000 + Math.floor(Math.random() * 9000)}`;
    const res = await mod.post("/api/flights", { data: { flightNumber, departureAirport: origin, arrivalAirport: destination, departureLocal: localIn(dep, ZONE[origin]), arrivalLocal: localIn(dep + 3.5 * 3_600_000, ZONE[destination]) } });
    if (res.status() === 409) continue;
    expect(res.status(), `create flight ${flightNumber}: ${await res.text()}`).toBe(201);
    const id = ((await res.json()) as { id: string }).id;
    for (const c of cabins) expect((await mod.post(`/api/flights/${id}/cabins`, { data: { freeBags: 1, maxBagWeightKg: 23, ...c } })).status(), `cabin ${c.cabinClass}`).toBe(201);
    appendFileSync(join(__dirname, ".state", "flights.txt"), `${id} ${flightNumber}\n`);
    return { id, flightNumber, origin, destination, date: localIn(dep, ZONE[origin]).slice(0, 10), departureAt: new Date(dep).toISOString(), cabins };
  }
  throw new Error("no free flight number");
}

export const adultP = (name = "Tester Adult") => ({ type: "adult", fullName: name, dateOfBirth: "1990-01-01", passportNumber: "A1234567" });

export async function hold(request: APIRequestContext, segments: { flightId: string; cabinClass: string }[], passengers = [adultP()]) {
  const res = await request.post("/api/flight-bookings/hold", { data: { segments, passengers } });
  expect(res.status(), `hold: ${await res.text()}`).toBe(201);
  return (await res.json()) as { id: string; totalAmount: number };
}

export type Booking = {
  id: string; status: string; reference: string | null; totalAmount: number; currency: string;
  payment: { status: string } | null;
  refund: { amount: number; refundPercentage: number; status: string } | null;
  cancellation: { cancellable: boolean; reason: string | null; daysBefore: number | null; refundPercentage: number; refundAmount: number };
};
export async function booking(request: APIRequestContext, kind: "flight" | "hotel", id: string): Promise<Booking> {
  const r = await request.get(`/api/${kind}-bookings/${id}`);
  expect(r.status()).toBe(200);
  return (await r.json()) as Booking;
}
export async function waitStatus(request: APIRequestContext, kind: "flight" | "hotel", id: string, status: string, timeout = 90_000) {
  await expect.poll(async () => (await booking(request, kind, id)).status, { timeout, intervals: [1000, 2000] }).toBe(status);
  return booking(request, kind, id);
}
/** Setup only: accept policies and pay with Stripe's test method through the API, wait for the webhook. */
export async function payApi(request: APIRequestContext, kind: "flight" | "hotel", id: string, pm = "pm_card_visa") {
  expect((await request.post(`/api/bookings/${kind}/${id}/accept-policies`, { data: { accepted: true } })).status()).toBe(200);
  const pay = await request.post("/api/payments", { data: { bookingType: kind, bookingId: id, paymentMethodId: pm } });
  expect(pay.ok(), `pay ${pay.status()} ${await pay.text()}`).toBe(true);
  return waitStatus(request, kind, id, "confirmed");
}
export async function paidFlight(request: APIRequestContext, f: MyFlight, cabinClass = "economy", passengers = [adultP()], pm = "pm_card_visa") {
  const h = await hold(request, [{ flightId: f.id, cabinClass }], passengers);
  return payApi(request, "flight", h.id, pm);
}

export const ACCEPT = "I have read and accept these policies";
export async function fillCard(page: Page, number: string) {
  const frame = page.frameLocator('iframe[title="Secure card payment input frame"]');
  // Stripe's card frame can take 30 s+ to load on this network: wait for it explicitly
  await frame.locator('input[name="cardnumber"]').waitFor({ timeout: 90_000 });
  await frame.locator('input[name="cardnumber"]').fill(number);
  await frame.locator('input[name="exp-date"]').fill("1230");
  await frame.locator('input[name="cvc"]').fill("123");
  const postal = frame.locator('input[name="postal"]');
  if (await postal.count()) await postal.fill("12345");
}
/** On /checkout/...: tick the policies (if not yet), type the card, press Pay. */
export async function payInUi(page: Page, card = "4242424242424242") {
  const box = page.getByRole("checkbox", { name: ACCEPT });
  if (!(await box.isChecked())) await box.click();
  await expect(page.locator("#payment-title")).toBeVisible({ timeout: 90_000 });
  await fillCard(page, card);
  await page.getByRole("button", { name: "Pay", exact: true }).click();
}
/** Clicks "Complete" in Stripe's 3-D Secure test pop-up. */
export async function complete3ds(page: Page) {
  const deadline = Date.now() + 150_000;
  while (Date.now() < deadline) {
    for (const f of page.frames() as Frame[]) {
      const btn = f.getByRole("button", { name: /^complete/i });
      if (await btn.count().catch(() => 0)) {
        await btn.first().click();
        return;
      }
    }
    await page.waitForTimeout(1000);
  }
  throw new Error("3-D Secure pop-up not found");
}

// ---------- hotels ----------
let hotelCtx: Promise<APIRequestContext> | null = null;
export function hotelMod(): Promise<APIRequestContext> {
  hotelCtx ??= (async () => {
    const r = await pwRequest.newContext({ baseURL: BASE });
    await apiLogin(r, "demo.hotel.cairo@yallaway.local", demoPassword());
    return r;
  })();
  return hotelCtx;
}
let cairoId = "";
export async function cairoHotelId(request: APIRequestContext): Promise<string> {
  if (cairoId) return cairoId;
  const cache = join(__dirname, ".state", "cairo-hotel.txt");
  if (existsSync(cache)) return (cairoId = readFileSync(cache, "utf8").trim());
  for (let d = 1; d < 60 && !cairoId; d += 3) {
    const s = (await (await request.get(`/api/hotels/search?city=cairo&checkIn=${dayAt(d)}&checkOut=${dayAt(d + 1)}&guests=1`, { timeout: 60_000 })).json()) as { items: { id: string; name: string }[] };
    cairoId = s.items.find((h) => h.name === "Demo Hotel Cairo")?.id ?? "";
  }
  if (cairoId) writeFileSync(cache, cairoId);
  expect(cairoId, "Demo Hotel Cairo found").not.toBe("");
  return cairoId;
}
export type MyRoom = { hotelId: string; roomId: string; roomNumber: string; checkIn: string; checkOut: string; price: number; type: string; maxOccupancy: number };
/** An own room in Demo Hotel Cairo, bookable for `nights` nights from `day` days ahead. */
export async function makeRoom(request: APIRequestContext, day: number, nights = 2, o: { price?: number; type?: string; maxOccupancy?: number; beds?: number } = {}): Promise<MyRoom> {
  const hotelId = await cairoHotelId(request);
  const mod = await hotelMod();
  const roomNumber = `T${Date.now() % 1_000_000}${Math.floor(Math.random() * 10)}`;
  const type = o.type ?? "Double", maxOccupancy = o.maxOccupancy ?? 3, price = o.price ?? 9000;
  const res = await mod.post(`/api/hotels/${hotelId}/rooms`, { data: { roomNumber, type, beds: o.beds ?? 2, maxOccupancy, pricePerNight: price } });
  expect(res.status(), `room: ${await res.text()}`).toBe(201);
  const roomId = ((await res.json()) as { id: string }).id;
  const [checkIn, checkOut] = [dayAt(day), dayAt(day + nights)];
  expect((await mod.post(`/api/hotels/${hotelId}/rooms/${roomId}/availability`, { data: { from: checkIn, to: dayAt(day + nights + 1) } })).status()).toBe(201);
  appendFileSync(join(__dirname, ".state", "rooms.txt"), `${hotelId} ${roomId} ${roomNumber}\n`);
  return { hotelId, roomId, roomNumber, checkIn, checkOut, price, type, maxOccupancy };
}
export async function holdRooms(request: APIRequestContext, rooms: MyRoom[], adults = 1) {
  const r0 = rooms[0];
  const res = await request.post("/api/hotel-bookings", { data: { hotelId: r0.hotelId, checkIn: r0.checkIn, checkOut: r0.checkOut, rooms: rooms.map((r) => ({ roomId: r.roomId, adults, childrenAges: [] })) } });
  return res;
}
export async function paidStay(request: APIRequestContext, rooms: MyRoom[]) {
  const res = await holdRooms(request, rooms);
  expect(res.status(), `hotel hold ${await res.text()}`).toBe(201);
  return payApi(request, "hotel", ((await res.json()) as { id: string }).id);
}
export const hotelBookUrl = (r: MyRoom, ids = [r.roomId]) => `/hotels/${r.hotelId}/book?checkIn=${r.checkIn}&checkOut=${r.checkOut}&roomIds=${ids.join(",")}`;
