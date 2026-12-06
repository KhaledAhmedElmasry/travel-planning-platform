// Helpers for the Phase 7 hotel dashboard e2e specs (p7-hotel-dashboard-*.spec.ts). Every mutating test works on its own hotel
// (created by the admin through the Swagger-documented endpoints, see support/p7-hotels.ts createHotel) so no shared demo
// hotel is changed; the hotel is deactivated again in a finally block. Passwords are generated per run and never stored.
import { expect, type APIRequestContext, type Browser, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { fillTestCard } from "./bookings";
import { adminApi, createHotel, deactivate, guestApi, type OwnHotel, type RoomSpec } from "./p7-hotels";
import { loginApi, registerAccount, type Account } from "./p7-shell-auth";

type Playwright = PlaywrightWorkerArgs["playwright"];

export const baseOf = (info: { project: { use: { baseURL?: string } } }) => info.project.use.baseURL ?? "http://localhost:3001";

export const ROOM: RoomSpec = { roomNumber: "R1", type: "Double", beds: 2, maxOccupancy: 2, pricePerNight: 10000 };

/** A hotel in Frankfurt with its own moderator, the check-in/out policies and NO rooms (tests add what they need). */
export function emptyHotel(pw: Playwright, baseURL: string, admin: APIRequestContext, tag: string): Promise<OwnHotel> {
  return createHotel(pw, baseURL, admin, { tag, cityId: "frankfurt", countryCode: "DE", rooms: [], policies: true });
}

/** A hotel with one room bookable from tomorrow for 90 days (createHotel's own availability). */
export function oneRoomHotel(pw: Playwright, baseURL: string, admin: APIRequestContext, tag: string, room: RoomSpec = ROOM): Promise<OwnHotel> {
  return createHotel(pw, baseURL, admin, { tag, cityId: "frankfurt", countryCode: "DE", rooms: [room], policies: true });
}

/** Adds a room (no dates) through the moderator API; returns its id. */
export async function addRoom(hotel: OwnHotel, room: RoomSpec): Promise<string> {
  const res = await hotel.mod.post(`/api/hotels/${hotel.id}/rooms`, { data: room });
  expect(res.status(), `room ${room.roomNumber}`).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

/** Puts the moderator's cookies (already logged in on `hotel.mod`) into the page, so the browser is that moderator. */
export async function signInAs(page: Page, hotel: OwnHotel): Promise<void> {
  const state = await hotel.mod.storageState();
  await page.context().addCookies(state.cookies);
}

export type RoomState = {
  id: string;
  roomNumber: string;
  type: string;
  beds: number;
  maxOccupancy: number;
  pricePerNight: number;
  active: boolean;
  everReserved: boolean;
  availableRanges: { from: string; to: string }[];
  blockedRanges: { from: string; to: string }[];
};

/** All rooms of the hotel, read as its moderator (GET /api/hotels/:id/rooms, every page). */
export async function roomsOf(hotel: OwnHotel): Promise<RoomState[]> {
  const all: RoomState[] = [];
  for (let page = 1; ; page++) {
    const res = await hotel.mod.get(`/api/hotels/${hotel.id}/rooms?page=${page}`);
    expect(res.status(), "list rooms").toBe(200);
    const body = (await res.json()) as { items: RoomState[]; totalPages: number };
    all.push(...body.items);
    if (page >= body.totalPages) return all;
  }
}

export async function roomOf(hotel: OwnHotel, roomId: string): Promise<RoomState> {
  const room = (await roomsOf(hotel)).find((r) => r.id === roomId);
  if (!room) throw new Error(`room ${roomId} not found in hotel ${hotel.id}`);
  return room;
}

/** The ids of the rooms GET /api/hotels/:id/rooms/available lists for the stay (HTL-11/HTL-12 search side). */
export async function availableRoomIds(request: APIRequestContext, hotelId: string, checkIn: string, checkOut: string): Promise<string[]> {
  const res = await request.get(`/api/hotels/${hotelId}/rooms/available?checkIn=${checkIn}&checkOut=${checkOut}&page=1`);
  expect(res.status(), "rooms/available").toBe(200);
  return ((await res.json()) as { items: { id: string }[] }).items.map((r) => r.id);
}

/** A fresh Registered User logged in on a new API context (own account, never a demo one). */
export async function newUser(pw: Playwright, baseURL: string, tag: string): Promise<{ api: APIRequestContext; account: Account }> {
  const api = await guestApi(pw, baseURL);
  const account = await registerAccount(api, tag);
  expect(await loginApi(api, account.email, account.password), "user login").toBe(200);
  return { api, account };
}

/** A real Pending Payment hold of `roomIds` for the stay (POST /api/hotel-bookings, HTL-18). */
export async function holdRooms(api: APIRequestContext, hotelId: string, checkIn: string, checkOut: string, roomIds: string[]): Promise<{ id: string; status: string; totalAmount: number }> {
  const res = await api.post("/api/hotel-bookings", {
    data: { hotelId, checkIn, checkOut, rooms: roomIds.map((roomId) => ({ roomId, adults: 1, childrenAges: [] })) },
  });
  expect(res.status(), "hold").toBe(201);
  return (await res.json()) as { id: string; status: string; totalAmount: number };
}

/** Pays a hold with Stripe's public test card in a separate browser context; the webhook confirms it (stripe listen must run). */
export async function payHold(browser: Browser, baseURL: string, account: Account, bookingId: string): Promise<void> {
  const context = await browser.newContext({ baseURL });
  try {
    const page = await context.newPage();
    expect(await loginApi(page.request, account.email, account.password), "payer login").toBe(200);
    await page.goto(`/checkout/hotel/${bookingId}`);
    await page.getByRole("checkbox", { name: "I have read and accept these policies" }).click();
    await expect(page.locator("#payment-title")).toBeVisible();
    await fillTestCard(page);
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/checkout/hotel/${bookingId}/done$`), { timeout: 90_000 });
  } finally {
    await context.close();
  }
}

/** The date key react-day-picker's button carries in this app: Date.toLocaleDateString("en-US") = M/D/YYYY (calendar.tsx data-day). */
function dataDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${m}/${d}/${y}`;
}

/**
 * Picks the first and the last night in the "Nights" range picker of /hotel/rooms/[roomId] (two months are shown, starting with
 * the month of today). A date also appears as an "outside day" in the neighbouring month grid: a day of the first month is its
 * first button, a day of the second month its last one. Needs the spec to run with locale en-US.
 */
export async function pickNights(page: Page, from: string, to: string): Promise<void> {
  await page.getByLabel("Nights").click();
  const now = new Date();
  const monthsFromNow = (day: string) => {
    const [y, m] = day.split("-").map(Number);
    return y * 12 + (m - 1) - (now.getFullYear() * 12 + now.getMonth());
  };
  for (const day of [from, to]) {
    const offset = monthsFromNow(day);
    expect([0, 1], `${day} must be in this or next month to be pickable`).toContain(offset);
    const buttons = page.locator(`button[data-day="${dataDay(day)}"]`);
    await (offset === 0 ? buttons.first() : buttons.last()).click();
  }
}

/** Chooses what the "Change dates" form does (Add / Remove / Block / Unblock ... dates). */
export async function chooseAction(page: Page, label: "Add bookable dates" | "Remove bookable dates" | "Block dates" | "Unblock dates"): Promise<void> {
  await page.getByLabel("What do you want to do?").click();
  await page.getByRole("option", { name: label, exact: true }).click();
}

/** The error text under the "Nights" field (GEN-02). */
export const nightsError = (page: Page) => page.locator('[id^="field-dates-"][id$="-error"]');

/** Runs `fn` with a fresh own hotel ("empty": no rooms; "one": one room bookable from tomorrow for 90 days) and deactivates it afterwards. */
export async function withHotel(
  pw: Playwright,
  info: { project: { use: { baseURL?: string } } },
  tag: string,
  kind: "empty" | "one",
  fn: (hotel: OwnHotel, admin: APIRequestContext) => Promise<void>,
): Promise<void> {
  const admin = await adminApi(pw, baseOf(info));
  const hotel = kind === "empty" ? await emptyHotel(pw, baseOf(info), admin, tag) : await oneRoomHotel(pw, baseOf(info), admin, tag);
  try {
    await fn(hotel, admin);
  } finally {
    await deactivate(admin, hotel.id);
    await admin.dispose();
    await hotel.mod.dispose();
  }
}
