// Helpers for the Phase 7 hotel e2e specs (p7-hotels-*.spec.ts): API clients per account, own hotels created through
// the Swagger-documented endpoints (admin creates the hotel and its moderator, the moderator adds rooms), and demo stays.
// Every created hotel is deactivated again by the spec (finally / afterAll). Passwords are generated per run, never stored.
import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { loginAsAdmin, loginAsDemo } from "./login";

type Playwright = PlaywrightWorkerArgs["playwright"];
export const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
export const png = (n: number) => ({ name: `p7-${n}.png`, mimeType: "image/png", buffer: PNG });

/** loginAsDemo / loginAsAdmin only use page.request, so an API context can stand in for the page. */
const asPage = (request: APIRequestContext) => ({ request }) as unknown as Page;

export async function guestApi(pw: Playwright, baseURL: string): Promise<APIRequestContext> {
  return pw.request.newContext({ baseURL });
}
export async function demoApi(pw: Playwright, baseURL: string, email: string): Promise<APIRequestContext> {
  const api = await guestApi(pw, baseURL);
  await loginAsDemo(asPage(api), email);
  return api;
}
export async function adminApi(pw: Playwright, baseURL: string): Promise<APIRequestContext> {
  const api = await guestApi(pw, baseURL);
  await loginAsAdmin(asPage(api));
  return api;
}

export type RoomSpec = { roomNumber: string; type: string; beds: number; maxOccupancy: number; pricePerNight: number };
export type OwnHotel = { id: string; name: string; mod: APIRequestContext; rooms: { id: string; roomNumber: string }[] };

/** An active hotel in `cityId`/`countryCode` with its own moderator (logged in on `mod`) and the given rooms, bookable from tomorrow for 90 days. */
export async function createHotel(
  pw: Playwright,
  baseURL: string,
  admin: APIRequestContext,
  o: { tag: string; cityId: string; countryCode: string; rooms: RoomSpec[]; policies?: boolean },
): Promise<OwnHotel> {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const name = `P7 ${o.tag} ${stamp}`;
  const made = await admin.post("/api/hotels", {
    multipart: { name, address: "1 Audit Street", cityId: o.cityId, countryCode: o.countryCode, description: "Phase 7 audit hotel.", starRating: "3" },
  });
  expect(made.status(), "create hotel").toBe(201);
  const { id } = (await made.json()) as { id: string };
  const email = `p7.hotel.${stamp}@example.test`;
  const temp = `Aa1${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const mod = await guestApi(pw, baseURL);
  const created = await admin.post("/api/admin/moderators", { data: { name: "P7 Moderator", email, role: "hotel_moderator", providerId: id, temporaryPassword: temp } });
  expect(created.status(), "create moderator").toBe(201);
  expect((await mod.post("/api/auth/login", { data: { email, password: temp } })).status(), "moderator login").toBe(200);
  const next = `Bb2${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  expect((await mod.patch("/api/auth/change-password", { data: { currentPassword: temp, newPassword: next } })).status(), "change password").toBe(200);
  expect((await mod.post("/api/auth/login", { data: { email, password: next } })).status(), "moderator login 2").toBe(200);
  if (o.policies) {
    const p = await mod.put(`/api/hotels/${id}/policies`, { data: { checkInTime: "15:00", checkOutTime: "11:00", cancellationTiers: [{ daysBefore: 7, refundPercentage: 50 }] } });
    expect(p.status(), "policies").toBe(200);
  }
  const rooms: OwnHotel["rooms"] = [];
  for (const r of o.rooms) {
    const res = await mod.post(`/api/hotels/${id}/rooms`, { data: r });
    expect(res.status(), `room ${r.roomNumber}`).toBe(201);
    const room = (await res.json()) as { id: string };
    const av = await mod.post(`/api/hotels/${id}/rooms/${room.id}/availability`, { data: { from: day(1), to: day(90) } });
    expect(av.status(), `availability ${r.roomNumber}`).toBe(201);
    rooms.push({ id: room.id, roomNumber: r.roomNumber });
  }
  return { id, name, mod, rooms };
}

export async function deactivate(admin: APIRequestContext, hotelId: string): Promise<void> {
  await admin.patch(`/api/admin/providers/hotel/${hotelId}/deactivate`, { data: { reason: "Phase 7 audit cleanup" } });
}

type Room = { id: string; roomNumber: string };
export type DemoStay = { hotelId: string; checkIn: string; checkOut: string; rooms: Room[] };

/** The demo hotel of `city` and the first 2-night stay from day `from` (step 2, 6 tries) with at least `count` free rooms. */
export async function demoStay(request: APIRequestContext, city: string, hotelName: string, from: number, count = 1): Promise<DemoStay> {
  for (let start = from; start < from + 11; start += 2) {
    const [checkIn, checkOut] = [day(start), day(start + 2)];
    const search = await request.get(`/api/hotels/search?city=${city}&checkIn=${checkIn}&checkOut=${checkOut}&guests=1`);
    const hotel = ((await search.json()) as { items: { id: string; name: string }[] }).items.find((h) => h.name === hotelName);
    if (!hotel) continue;
    const rooms = ((await (await request.get(`/api/hotels/${hotel.id}/rooms/available?checkIn=${checkIn}&checkOut=${checkOut}&page=1`)).json()) as { items: Room[] }).items;
    if (rooms.length >= count) return { hotelId: hotel.id, checkIn, checkOut, rooms };
  }
  throw new Error(`${hotelName} has no free 2-night stay with ${count} rooms from day ${from}: run npm run seed:demo`);
}

export const holdBody = (stay: DemoStay, rooms: Room[], adults = 1) => ({
  hotelId: stay.hotelId,
  checkIn: stay.checkIn,
  checkOut: stay.checkOut,
  rooms: rooms.map((r) => ({ roomId: r.id, adults, childrenAges: [] })),
});
