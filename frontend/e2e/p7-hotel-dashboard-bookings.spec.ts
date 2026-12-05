// Phase 7 browser pass, area hotel-dashboard: a PAID reservation seen by the hotel moderator. Sources: Requirements UPDATED.xlsx HTL-05,
// HTL-06, HTL-08, HTL-22 (01a-mandatory-1.md), Q4 (Pending Payment also protects dates), Q21 ANSWER 2026-12-02 (moderators view + export,
// cancel and edit bookings of their hotel), Q24 (edit = guest names/contact only), PAY-01 (confirmed only by the webhook: `stripe listen`
// must run). Scenario ids: 07-browser/hotel-dashboard.md. One own hotel and one fresh user for the whole file; the tests run in order
// (serial) because they share the one paid reservation; the last one cancels it. Needs Stripe test mode.
import { expect, test, type APIRequestContext } from "@playwright/test";
import { readFileSync } from "node:fs";
import { day } from "./support/p7-hotels";
import { adminApi, deactivate } from "./support/p7-hotels";
import { ROOM, availableRoomIds, baseOf, holdRooms, newUser, oneRoomHotel, payHold, roomOf, signInAs, type RoomState } from "./support/p7-hotel-dashboard";
import type { OwnHotel } from "./support/p7-hotels";
import type { Account } from "./support/p7-shell-auth";

test.describe.configure({ mode: "serial" });
test.use({ locale: "en-US" });
test.describe.configure({ timeout: 120_000 });

type Reservation = { id: string; reference: string | null; status: string; guest: { name: string; email: string; phone: string | null }; checkIn: string; checkOut: string; rooms: { roomId: string; roomNumber: string }[] };

let admin: APIRequestContext;
let hotel: OwnHotel;
let user: { api: APIRequestContext; account: Account };
let bookingId = "";
let total = 0;
let reference = "";
const stay = { from: day(10), to: day(12) }; // nights 10 and 11

const reservations = async (): Promise<Reservation[]> =>
  ((await (await hotel.mod.get(`/api/hotels/${hotel.id}/reservations?page=1`)).json()) as { items: Reservation[] }).items;

test.beforeAll(async ({ playwright, browser }, info) => {
  test.setTimeout(240_000);
  admin = await adminApi(playwright, baseOf(info));
  hotel = await oneRoomHotel(playwright, baseOf(info), admin, "hdbook");
  user = await newUser(playwright, baseOf(info), "hdbook");
  const hold = await holdRooms(user.api, hotel.id, stay.from, stay.to, [hotel.rooms[0].id]);
  bookingId = hold.id;
  total = hold.totalAmount;
  await payHold(browser, baseOf(info), user.account, bookingId);
  await expect.poll(async () => ((await (await user.api.get(`/api/hotel-bookings/${bookingId}`)).json()) as { status: string }).status, { timeout: 60_000 }).toBe("confirmed");
  reference = (await reservations())[0].reference ?? "";
});

test.afterAll(async () => {
  await deactivate(admin, hotel.id);
  await admin.dispose();
  await hotel.mod.dispose();
  await user.api.dispose();
});

// HD-10 (Confirmed half), HD-13 (Confirmed half). source: Excel HTL-05 "availability cannot be removed for dates with confirmed
// reservations"; HTL-06 "Blocking, deactivation or deletion is rejected if it overlaps any Confirmed ... reservation"; HTL-06 "deletion
// is allowed only for rooms that have never been reserved" (HD-15, history).
test("HD-10 HD-13 HD-15 a Confirmed reservation protects its nights: removing, blocking, deactivating and deleting the room are refused", async ({ page }) => {
  const roomId = hotel.rooms[0].id;
  const base = `/api/hotels/${hotel.id}/rooms/${roomId}`;
  const before = await roomOf(hotel, roomId);
  expect((await hotel.mod.patch(`${base}/availability`, { data: { action: "remove", from: day(11), to: day(13) } })).status()).toBe(409);
  expect((await hotel.mod.patch(`${base}/availability`, { data: { action: "block", from: day(11), to: day(13) } })).status()).toBe(409);
  expect((await hotel.mod.patch(base, { data: { active: false } })).status()).toBe(409);
  expect((await hotel.mod.delete(base)).status()).toBe(409);
  const after = await roomOf(hotel, roomId);
  expect(after).toMatchObject({ active: true, availableRanges: before.availableRanges, blockedRanges: [] });
  expect(after.everReserved).toBe(true);

  await signInAs(page, hotel);
  await page.goto("/hotel/rooms");
  await expect(page.getByRole("row").filter({ hasText: ROOM.roomNumber }).getByRole("button", { name: "Delete" })).toBeDisabled();
});

// HD-11. source: Excel HTL-05 "Price changes do not affect existing reservations" (01a-1 scenario 2: the reservation keeps its total).
test("HD-11 raising the room price in the form leaves the existing reservation total unchanged", async ({ page }) => {
  const roomId = hotel.rooms[0].id;
  await signInAs(page, hotel);
  await page.goto("/hotel/rooms");
  await page.getByRole("row").filter({ hasText: ROOM.roomNumber }).getByRole("button", { name: "Edit" }).click();
  await page.getByRole("dialog").getByLabel(/^Price per night/).fill("250.00");
  await page.getByRole("dialog").getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Room saved")).toBeVisible();
  await expect.poll(async () => (await roomOf(hotel, roomId)).pricePerNight).toBe(25000);
  const booking = (await (await user.api.get(`/api/hotel-bookings/${bookingId}`)).json()) as { totalAmount: number; status: string };
  expect(booking.totalAmount).toBe(total);
  expect(booking.status).toBe("confirmed");
});

// HD-16. source: Excel HTL-08 "view each room's status for a chosen date range as Available, Booked (with reservation reference) or
// Blocked" (01a-1 scenarios 1-3). Nights 9..13 of the room: 9 available, 10-11 booked with the reference, 12 blocked by the moderator, 13 available.
test("HD-16 the availability page shows Available, Booked with the reference and Blocked per night for the chosen range", async ({ page }) => {
  const roomId = hotel.rooms[0].id;
  expect((await hotel.mod.patch(`/api/hotels/${hotel.id}/rooms/${roomId}/availability`, { data: { action: "block", from: day(12), to: day(12) } })).status()).toBe(200);
  await signInAs(page, hotel);
  await page.goto(`/hotel/availability?from=${day(9)}&to=${day(13)}`);
  const row = page.getByRole("row").filter({ hasText: `Room ${ROOM.roomNumber}` });
  const cells = row.getByRole("cell");
  await expect(cells).toHaveCount(6); // room name + 5 nights
  await expect(cells.nth(1)).toContainText("Available");
  await expect(cells.nth(2)).toContainText(`Booked`);
  await expect(cells.nth(2)).toContainText(reference);
  await expect(cells.nth(3)).toContainText(reference);
  await expect(cells.nth(4)).toContainText("Blocked");
  await expect(cells.nth(5)).toContainText("Available");
  const api = (await (await hotel.mod.get(`/api/hotels/${hotel.id}/availability?from=${day(9)}&to=${day(13)}&page=1`)).json()) as { items: { id: string; dates: { date: string; status: string; reference: string | null }[] }[] };
  expect(api.items[0].dates.map((d) => [d.status, d.reference])).toEqual([["available", null], ["booked", reference], ["booked", reference], ["blocked", null], ["available", null]]);
  expect(await availableRoomIds(hotel.mod, hotel.id, day(9), day(10))).toEqual([roomId]);
  await hotel.mod.patch(`/api/hotels/${hotel.id}/rooms/${roomId}/availability`, { data: { action: "unblock", from: day(12), to: day(12) } });
});

// HD-19. source: Excel HTL-22 "view reservations for their hotel (guest, dates, status)" (01a-1 scenario 1; own hotel only).
test("HD-19 the reservations page lists the guest, dates and status of the hotel's reservation", async ({ page }) => {
  await signInAs(page, hotel);
  await page.goto("/hotel/reservations");
  const row = page.getByRole("table", { name: "Reservations of your hotel" }).getByRole("row").filter({ hasText: reference });
  await expect(row).toContainText(user.account.name);
  await expect(row).toContainText(user.account.email);
  await expect(row).toContainText("Confirmed");
  const [item] = await reservations();
  expect(item).toMatchObject({ checkIn: stay.from, checkOut: stay.to, status: "confirmed" });
  expect(item.guest.email).toBe(user.account.email);
  await page.goto("/hotel/reservations?page=2");
  await expect(page.getByRole("heading", { name: "That page doesn't exist" })).toBeVisible();
});

// HD-20. source: Q21 ANSWER 2026-12-02 "moderators (own provider's bookings) can: view + export passenger list; cancel a booking; edit
// booking details" + Q24 "edit = names/contact only"; GEN-03 confirm before cancelling; GEN-11/PAY-03 cancellation. The refund amount
// on a moderator cancel is not in the source (Q0, component text says a full refund).
test("HD-20 the moderator exports the reservations as CSV, edits the guest name and phone, and cancels after the confirmation", async ({ page }) => {
  await signInAs(page, hotel);
  await page.goto("/hotel/reservations");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export reservations CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.csv$/);
  const csv = readFileSync((await file.path())!, "utf8");
  expect(csv).toContain(reference);
  const exported = await hotel.mod.get(`/api/hotels/${hotel.id}/reservations/export`);
  expect(exported.status()).toBe(200);
  expect(await exported.text()).toContain(reference);

  const row = page.getByRole("row").filter({ hasText: reference });
  await row.getByRole("button", { name: "Edit guest" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Guest name").fill("");
  await dialog.getByRole("button", { name: "Save guest details" }).click();
  await expect(dialog.getByText("Enter the guest's name.").first()).toBeVisible();
  await dialog.getByLabel("Guest name").fill("Edited Guest");
  await dialog.getByLabel("Phone").fill("+20 100 123 4567");
  await dialog.getByRole("button", { name: "Save guest details" }).click();
  await expect(page.getByText("Guest details saved.")).toBeVisible();
  await expect.poll(async () => (await reservations())[0].guest).toMatchObject({ name: "Edited Guest", phone: "+20 100 123 4567" });
  expect((await reservations())[0]).toMatchObject({ checkIn: stay.from, checkOut: stay.to });

  await row.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Keep reservation" }).click();
  expect((await reservations())[0].status).toBe("confirmed");
  await row.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel reservation" }).click();
  await expect(page.getByText(`Reservation ${reference} cancelled. The guest gets a full refund.`)).toBeVisible({ timeout: 60_000 }); // the Stripe refund runs before the toast
  await expect.poll(async () => (await reservations())[0].status).toBe("cancelled");
  await expect.poll(async () => ((await (await user.api.get(`/api/hotel-bookings/${bookingId}`)).json()) as { status: string }).status).toBe("cancelled");
  // The nights are free again (HTL-17/GEN-11: all its rooms are released).
  expect(await availableRoomIds(hotel.mod, hotel.id, stay.from, stay.to)).toEqual([hotel.rooms[0].id]);
  const state: RoomState = await roomOf(hotel, hotel.rooms[0].id);
  expect(state.everReserved).toBe(true); // HTL-06: a cancelled reservation still counts as reserved
  expect((await hotel.mod.delete(`/api/hotels/${hotel.id}/rooms/${hotel.rooms[0].id}`)).status()).toBe(409);
});
