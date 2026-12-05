// Helpers for the booking e2e specs (payment, confirmation, bookings journey): real holds through the API,
// the Stripe test card in the Elements frame, and a lookup in the user's booking lists.
// Every hold made here expires by itself after 10 minutes (FLT-22, HTL-18).
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { inBatches } from "./batches";

export const DEMO_USER = "demo.user@yallaway.local";
/** Another registered user, who must never see demo.user's bookings (ACC-11). */
export const OTHER_USER = "demo.traveler1@yallaway.local";

const dayAt = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

type FlightDetails = { id: string; cabins: { cabinClass: string; soldOut: boolean }[] };

/** A scheduled CAI -> DXB demo flight from `fromDay` to 60 days ahead with an open cabin. */
export async function demoFlight(request: APIRequestContext, fromDay = 1): Promise<{ id: string; cabinClass: string; day: number }> {
  for (let day = fromDay; day <= 60; day++) {
    const res = await request.get(`/api/flights/search?origin=CAI&destination=DXB&departureDate=${dayAt(day)}`);
    const items = res.ok() ? ((await res.json()) as { items: { id: string }[] }).items : [];
    for (const item of items) {
      const details = (await (await request.get(`/api/flights/${item.id}`)).json()) as FlightDetails;
      const open = details.cabins.find((c) => !c.soldOut);
      if (open) return { id: details.id, cabinClass: open.cabinClass, day };
    }
  }
  throw new Error(`No open CAI -> DXB flight from day ${fromDay} to day 60: run npm run seed:demo`);
}

/** One real hold (Pending Payment, 1 adult) through the API; the request must be logged in as the owner. */
export async function holdFlight(request: APIRequestContext, flight: { id: string; cabinClass: string }): Promise<{ id: string; totalAmount: number }> {
  const res = await request.post("/api/flight-bookings/hold", {
    data: {
      segments: [{ flightId: flight.id, cabinClass: flight.cabinClass }],
      passengers: [{ type: "adult", fullName: "Mona Hassan", dateOfBirth: "1990-01-01", passportNumber: "A1234567" }],
    },
  });
  expect(res.status(), "flight hold").toBe(201);
  return (await res.json()) as { id: string; totalAmount: number };
}

export type Room = { id: string; roomNumber: string; type: string; totalPrice: number };
export type Stay = { hotelId: string; checkIn: string; checkOut: string; rooms: Room[] };

async function stayAt(request: APIRequestContext, hotelName: string, city: string, start: number): Promise<Stay> {
  const [checkIn, checkOut] = [dayAt(start), dayAt(start + 2)];
  const search = await request.get(`/api/hotels/search?city=${city}&checkIn=${checkIn}&checkOut=${checkOut}&guests=1`);
  const hotel = ((await search.json()) as { items: { id: string; name: string }[] }).items.find((h) => h.name === hotelName);
  if (!hotel) return { hotelId: "", checkIn, checkOut, rooms: [] };
  const res = await request.get(`/api/hotels/${hotel.id}?checkIn=${checkIn}&checkOut=${checkOut}`);
  return { hotelId: hotel.id, checkIn, checkOut, rooms: ((await res.json()) as { availableRooms?: Room[] }).availableRooms ?? [] };
}

/** The first (or, with `latest`, the last) 2-night stay from day 7 to day 119 at the demo hotel with a free room.
 *  The tests that hold or book rooms use `latest` for one and not for the other, so they never meet on one stay. */
export async function freeStay(request: APIRequestContext, hotelName: string, city: string, latest = false): Promise<Stay> {
  const starts = Array.from({ length: 57 }, (_, i) => 7 + 2 * i);
  const stays = latest ? (await inBatches(starts, 10, (s) => stayAt(request, hotelName, city, s))).reverse() : null;
  for (const [i, start] of starts.entries()) {
    const stay = stays ? stays[i] : await stayAt(request, hotelName, city, start);
    if (stay.rooms.length > 0) return stay;
  }
  throw new Error(`${hotelName} has no free 2-night stay in the next 120 days: run npm run seed:demo`);
}

/** One real hold of one room (1 adult) through the API; the request must be logged in as the owner. */
export async function holdHotel(request: APIRequestContext, stay: Stay): Promise<{ id: string; totalAmount: number }> {
  const res = await request.post("/api/hotel-bookings", {
    data: { hotelId: stay.hotelId, checkIn: stay.checkIn, checkOut: stay.checkOut, rooms: [{ roomId: stay.rooms[0].id, adults: 1, childrenAges: [] }] },
  });
  expect(res.status(), "hotel hold").toBe(201);
  return (await res.json()) as { id: string; totalAmount: number };
}

/** Fills the Stripe Elements card frame with Stripe's public test card 4242 4242 4242 4242 (test mode only). */
export async function fillTestCard(page: Page): Promise<void> {
  const frame = page.frameLocator('iframe[title="Secure card payment input frame"]');
  await frame.locator('input[name="cardnumber"]').fill("4242424242424242");
  await frame.locator('input[name="exp-date"]').fill("1234");
  await frame.locator('input[name="cvc"]').fill("123");
  const postal = frame.locator('input[name="postal"]');
  if (await postal.count()) await postal.fill("12345");
}

/** The page number (1-based) of the user's list for `group` (GET /api/{flight|hotel}-bookings?group=) that holds the
 *  booking, or null when no page has it. */
export async function listedOnPage(request: APIRequestContext, kind: "flight" | "hotel", group: "upcoming" | "past" | "cancelled", id: string): Promise<number | null> {
  for (let page = 1; ; page++) {
    const res = await request.get(`/api/${kind}-bookings?group=${group}&page=${page}`);
    expect(res.status(), `list ${kind} ${group}`).toBe(200);
    const body = (await res.json()) as { items: { id: string }[]; totalPages: number };
    if (body.items.some((b) => b.id === id)) return page;
    if (page >= body.totalPages) return null;
  }
}
