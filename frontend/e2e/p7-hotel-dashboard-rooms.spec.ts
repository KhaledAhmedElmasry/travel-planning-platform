// Phase 7 browser pass, area hotel-dashboard: rooms and their dates (/hotel/rooms, /hotel/rooms/[roomId]). Sources: Requirements
// UPDATED.xlsx HTL-03, HTL-04, HTL-05, HTL-06 (quoted in .claude/notes/full-audit/01a-mandatory-1.md), GEN-03/05 (01a-mandatory-2.md),
// Q4 (Pending Payment also protects the dates), Q28 (UI lists paginate). Scenario ids: 07-browser/hotel-dashboard.md (HD-xx).
// Every test creates its OWN hotel (admin) with its own moderator and a fresh Registered User for the holds, and deactivates the
// hotel at the end, so no shared demo data is read or changed (the desktop and the mobile project do not meet on any record).
// Needs the backend and the frontend running; no Stripe (holds are Pending Payment). The date picker is driven with the en-US
// day keys (see support pickNights).
import { expect, test } from "@playwright/test";
import { day, guestApi } from "./support/p7-hotels";
import {
  ROOM,
  addRoom,
  availableRoomIds,
  baseOf,
  chooseAction,
  holdRooms,
  newUser,
  nightsError,
  pickNights,
  roomOf,
  roomsOf,
  signInAs,
  withHotel,
} from "./support/p7-hotel-dashboard";

test.use({ locale: "en-US" });
test.describe.configure({ timeout: 120_000 });

const nights = (n: number) => `${n} ${n === 1 ? "night" : "nights"}`;

// HD-05. source: Excel HTL-03 "add a room ... number/name unique within the hotel, type, number of beds, maximum occupancy (>=1)
// and price per night (>0)"; currency label from the platform currency (F-fe-hotel-dashboard-7 decision 2026-12-04: the rooms
// response carries `currency`). Button texts are the page's own (not in source (Q0)).
test("HD-05 a moderator adds a room through the form: it is listed, stored with integer cents and the price label shows the platform currency", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd05", "empty", async (hotel) => {
    await signInAs(page, hotel);
    await page.goto("/hotel/rooms");
    await expect(page.getByRole("heading", { name: "No rooms yet" })).toBeVisible();
    const listed = (await (await hotel.mod.get(`/api/hotels/${hotel.id}/rooms?page=1`)).json()) as { currency: string };
    await page.getByRole("button", { name: "Add room" }).first().click();
    const dialog = page.getByRole("dialog");
    // F-fe-hotel-dashboard-7: the label names the currency also when the hotel has no room yet.
    await expect(dialog.getByLabel(`Price per night (${listed.currency})`)).toBeVisible();
    await dialog.getByLabel("Room number or name").fill("A-101");
    await dialog.getByLabel("Room type").fill("Deluxe double");
    await dialog.getByLabel("Beds").fill("2");
    await dialog.getByLabel("Maximum guests").fill("3");
    await dialog.getByLabel(/^Price per night/).fill("120.50");
    await dialog.getByRole("button", { name: "Add room" }).click();
    await expect(page.getByText("Room added. Add bookable dates so guests can book it.")).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "A-101" })).toBeVisible();
    await expect.poll(async () => (await roomsOf(hotel)).find((r) => r.roomNumber === "A-101")).toMatchObject({
      type: "Deluxe double",
      beds: 2,
      maxOccupancy: 3,
      pricePerNight: 12050,
      active: true,
      availableRanges: [],
    });
    // A room without bookable dates cannot be booked (HTL-04: "define date ranges when a room is bookable").
    expect(await availableRoomIds(hotel.mod, hotel.id, day(3), day(5))).toEqual([]);
  });
});

// HD-06. source: Excel HTL-03 scenarios "duplicate number/name in the same hotel -> rejected; same number in a different hotel ->
// accepted; occupancy 0 rejected; price 0 or negative rejected" (01a-1 HTL-03); field messages are the form's own (not in source (Q0)).
test("HD-06 a duplicate room number, zero occupancy, zero beds and a price of 0 or -1 are refused by the form and by the API; the same number in another hotel is accepted", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd06", "empty", async (hotel, admin) => {
    await addRoom(hotel, { ...ROOM, roomNumber: "D-1" });
    await signInAs(page, hotel);
    await page.goto("/hotel/rooms");

    // Duplicate: the backend message appears at the number field and nothing is added.
    const dup = await hotel.mod.post(`/api/hotels/${hotel.id}/rooms`, { data: { ...ROOM, roomNumber: "D-1" } });
    expect(dup.status()).toBe(409);
    const { message } = (await dup.json()) as { message: string };
    await page.getByRole("button", { name: "Add room" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Room number or name").fill("D-1");
    await dialog.getByLabel("Room type").fill("Double");
    await dialog.getByLabel("Beds").fill("1");
    await dialog.getByLabel("Maximum guests").fill("1");
    await dialog.getByLabel(/^Price per night/).fill("50.00");
    await dialog.getByRole("button", { name: "Add room" }).click();
    await expect(dialog).toContainText(message);
    expect((await roomsOf(hotel)).filter((r) => r.roomNumber === "D-1")).toHaveLength(1);

    // Invalid numbers: field errors, nothing is sent.
    for (const [beds, guests, price] of [["0", "1", "50.00"], ["1", "0", "50.00"], ["1", "1", "0"], ["1", "1", "-1"]]) {
      await dialog.getByLabel("Room number or name").fill("D-2");
      await dialog.getByLabel("Beds").fill(beds);
      await dialog.getByLabel("Maximum guests").fill(guests);
      await dialog.getByLabel(/^Price per night/).fill(price);
      await dialog.getByRole("button", { name: "Add room" }).click();
      await expect(dialog.getByText(/Enter a whole number, 1 or more\.|Enter an amount above 0, with at most 2 decimals\./).first()).toBeVisible();
    }
    expect((await roomsOf(hotel)).some((r) => r.roomNumber === "D-2")).toBe(false);

    // The same API rules, as the moderator would see them in Swagger.
    for (const bad of [{ beds: 0 }, { maxOccupancy: 0 }, { pricePerNight: 0 }, { pricePerNight: -1 }]) {
      const res = await hotel.mod.post(`/api/hotels/${hotel.id}/rooms`, { data: { ...ROOM, roomNumber: "D-3", ...bad } });
      expect(res.status(), JSON.stringify(bad)).toBe(400);
    }
    expect((await roomsOf(hotel)).some((r) => r.roomNumber === "D-3")).toBe(false);

    // Same number in a DIFFERENT hotel is accepted.
    await withHotel(playwright, info, "hd06b", "empty", async (other) => {
      const ok = await other.mod.post(`/api/hotels/${other.id}/rooms`, { data: { ...ROOM, roomNumber: "D-1" } });
      expect(ok.status()).toBe(201);
    });
    expect(admin).toBeTruthy();
  });
});

// HD-07. source: Excel HTL-04 "define non-overlapping date ranges when a room is bookable" (01a-1 HTL-04 scenarios 1, 2, 4: a range is
// saved, a second non-overlapping one is saved, the room is bookable only within its ranges). `from` and `to` are the first and the
// last night (the page says so). Stay checkOut = last night + 1.
test("HD-07 two non-overlapping bookable ranges added in the date picker are listed and the room is bookable only inside them", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd07", "empty", async (hotel) => {
    const roomId = await addRoom(hotel, ROOM);
    await signInAs(page, hotel);
    await page.goto(`/hotel/rooms/${roomId}`);
    await expect(page.getByText("No bookable dates yet. Guests cannot book this room until you add some.")).toBeVisible();

    for (const [from, to, done] of [[day(3), day(6), 1], [day(9), day(12), 2]] as const) {
      await pickNights(page, from, to);
      await page.getByRole("button", { name: "Add dates" }).click();
      await expect(page.getByText("Bookable dates added")).toBeVisible();
      await expect(page.getByRole("list", { name: "Bookable dates", exact: true }).getByRole("listitem")).toHaveCount(done);
    }
    await expect(page.getByRole("list", { name: "Bookable dates", exact: true })).toContainText(nights(4));
    expect((await roomOf(hotel, roomId)).availableRanges).toEqual([
      { from: day(3), to: day(6) },
      { from: day(9), to: day(12) },
    ]);
    // Bookable inside a range (nights 3..6), not across the gap (nights 6..9) and not outside.
    expect(await availableRoomIds(hotel.mod, hotel.id, day(3), day(7))).toEqual([roomId]);
    expect(await availableRoomIds(hotel.mod, hotel.id, day(6), day(9))).toEqual([]);
    expect(await availableRoomIds(hotel.mod, hotel.id, day(13), day(15))).toEqual([]);
  });
});

// HD-08. source: Excel HTL-04 "non-overlapping date ranges" (scenario 3: a range overlapping an existing one is rejected). Whether a
// range that only touches another is an overlap: UNSPECIFIED in the sources, so it is not tested here.
test("HD-08 a range that overlaps an existing bookable range is refused with a message under the dates, nothing changes", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd08", "empty", async (hotel) => {
    const roomId = await addRoom(hotel, ROOM);
    const url = `/api/hotels/${hotel.id}/rooms/${roomId}/availability`;
    expect((await hotel.mod.post(url, { data: { from: day(3), to: day(8) } })).status()).toBe(201);
    const refused = await hotel.mod.post(url, { data: { from: day(6), to: day(10) } });
    expect(refused.status()).toBe(409);
    const { message } = (await refused.json()) as { message: string };

    await signInAs(page, hotel);
    await page.goto(`/hotel/rooms/${roomId}`);
    await pickNights(page, day(6), day(10));
    await page.getByRole("button", { name: "Add dates" }).click();
    await expect(nightsError(page)).toContainText(message);
    expect((await roomOf(hotel, roomId)).availableRanges).toEqual([{ from: day(3), to: day(8) }]);
  });
});

// HD-09. source: Excel HTL-05 "edit a room's beds, occupancy, price" + 01a-1 HTL-05 scenario 1 "same limits as HTL-03". The happy
// edit is EXISTING (hotel-moderator-pages.spec.ts:138); this adds the limits (occupancy 0, price 0 refused) and the saved values.
test("HD-09 editing beds, maximum guests and price saves them; occupancy 0 and price 0 are refused", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd09", "empty", async (hotel) => {
    const roomId = await addRoom(hotel, ROOM);
    await signInAs(page, hotel);
    await page.goto("/hotel/rooms");
    const row = page.getByRole("row").filter({ hasText: ROOM.roomNumber });
    await row.getByRole("button", { name: "Edit" }).click();
    const edit = page.getByRole("dialog");
    await edit.getByLabel("Maximum guests").fill("0");
    await edit.getByLabel(/^Price per night/).fill("0");
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(edit.getByText("Enter a whole number, 1 or more.").first()).toBeVisible();
    await expect(edit.getByText("Enter an amount above 0, with at most 2 decimals.").first()).toBeVisible();
    expect(await roomOf(hotel, roomId)).toMatchObject({ beds: 2, maxOccupancy: 2, pricePerNight: 10000 });
    expect((await hotel.mod.patch(`/api/hotels/${hotel.id}/rooms/${roomId}`, { data: { maxOccupancy: 0 } })).status()).toBe(400);
    expect((await hotel.mod.patch(`/api/hotels/${hotel.id}/rooms/${roomId}`, { data: { pricePerNight: 0 } })).status()).toBe(400);

    await edit.getByLabel("Beds").fill("3");
    await edit.getByLabel("Maximum guests").fill("4");
    await edit.getByLabel(/^Price per night/).fill("150.25");
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Room saved")).toBeVisible();
    await expect.poll(async () => roomOf(hotel, roomId)).toMatchObject({ beds: 3, maxOccupancy: 4, pricePerNight: 15025 });
  });
});

// HD-10 (Pending Payment half; the Confirmed half is in p7-hotel-dashboard-bookings.spec.ts). source: Excel HTL-05 "availability
// cannot be removed for dates with confirmed reservations" + Q4 ANSWER 2026-12-02 "protect Pending Payment too"; GEN-03 confirm
// before a destructive action (F-fe-hotel-dashboard-4: the "Remove bookable dates" form asks first).
test("HD-10 removing bookable dates under a Pending Payment hold is refused; free dates are removed only after the confirmation", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd10", "one", async (hotel) => {
    const roomId = hotel.rooms[0].id;
    const { api } = await newUser(playwright, baseOf(info), "hd10");
    const hold = await holdRooms(api, hotel.id, day(10), day(12), [roomId]); // nights 10 and 11
    expect(hold.status).toBe("pending_payment");
    const url = `/api/hotels/${hotel.id}/rooms/${roomId}/availability`;
    const refused = await hotel.mod.patch(url, { data: { action: "remove", from: day(11), to: day(13) } });
    expect(refused.status()).toBe(409);
    const { message } = (await refused.json()) as { message: string };
    const before = (await roomOf(hotel, roomId)).availableRanges;

    await signInAs(page, hotel);
    await page.goto(`/hotel/rooms/${roomId}`);
    await chooseAction(page, "Remove bookable dates");
    await pickNights(page, day(11), day(13));
    await page.getByRole("button", { name: "Remove dates" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove dates" }).click();
    await expect(nightsError(page)).toContainText(message);
    expect((await roomOf(hotel, roomId)).availableRanges).toEqual(before);

    // Free nights: the confirm dialog comes first (GEN-03); "Keep dates" changes nothing, "Remove dates" removes them.
    await chooseAction(page, "Remove bookable dates");
    await pickNights(page, day(20), day(21));
    await page.getByRole("button", { name: "Remove dates" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Keep dates" }).click();
    expect((await roomOf(hotel, roomId)).availableRanges).toEqual(before);
    await page.getByRole("button", { name: "Remove dates" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove dates" }).click();
    await expect(page.getByText("Bookable dates removed")).toBeVisible();
    await expect.poll(async () => (await roomOf(hotel, roomId)).availableRanges).toEqual([
      { from: day(1), to: day(19) },
      { from: day(22), to: day(90) },
    ]);
    await api.dispose();
  });
});

// HD-12. source: Excel HTL-06 "block date ranges for a room" + 01a-1 HTL-06 scenario 1 "room not bookable/searchable for those
// dates" (HT-29 is the search side). The hotel has one room, so a blocked window also removes the hotel from the search.
test("HD-12 a blocked free range is listed under Blocked dates and the room is no longer bookable or found for those nights", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd12", "one", async (hotel) => {
    const roomId = hotel.rooms[0].id;
    await signInAs(page, hotel);
    await page.goto(`/hotel/rooms/${roomId}`);
    await chooseAction(page, "Block dates");
    await pickNights(page, day(14), day(16));
    await page.getByRole("button", { name: "Block dates" }).click();
    await expect(page.getByText("Dates blocked")).toBeVisible();
    await expect(page.getByRole("list", { name: "Blocked dates", exact: true }).getByRole("listitem")).toHaveCount(1);
    await expect.poll(async () => (await roomOf(hotel, roomId)).blockedRanges).toEqual([{ from: day(14), to: day(16) }]);

    expect(await availableRoomIds(hotel.mod, hotel.id, day(14), day(17))).toEqual([]);
    expect(await availableRoomIds(hotel.mod, hotel.id, day(12), day(14))).toEqual([roomId]); // nights 12, 13: free
    const guest = await guestApi(playwright, baseOf(info));
    const search = async (checkIn: string, checkOut: string) =>
      ((await (await guest.get(`/api/hotels/search?city=frankfurt&checkIn=${checkIn}&checkOut=${checkOut}&guests=1&pageSize=50`)).json()) as { items: { id: string }[] }).items.some((h) => h.id === hotel.id);
    expect(await search(day(14), day(17))).toBe(false);
    expect(await search(day(12), day(14))).toBe(true);
    await guest.dispose();
  });
});

// HD-13 (Pending Payment half; Confirmed half in the bookings spec). source: Excel HTL-06 "Blocking, deactivation or deletion is
// rejected if it overlaps any Confirmed or Pending Payment reservation".
test("HD-13 blocking nights that overlap a Pending Payment hold is refused with a message under the dates", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd13", "one", async (hotel) => {
    const roomId = hotel.rooms[0].id;
    const { api } = await newUser(playwright, baseOf(info), "hd13");
    await holdRooms(api, hotel.id, day(10), day(12), [roomId]);
    const refused = await hotel.mod.patch(`/api/hotels/${hotel.id}/rooms/${roomId}/availability`, { data: { action: "block", from: day(11), to: day(13) } });
    expect(refused.status()).toBe(409);
    const { message } = (await refused.json()) as { message: string };

    await signInAs(page, hotel);
    await page.goto(`/hotel/rooms/${roomId}`);
    await chooseAction(page, "Block dates");
    await pickNights(page, day(11), day(13));
    await page.getByRole("button", { name: "Block dates" }).click();
    await expect(nightsError(page)).toContainText(message);
    expect((await roomOf(hotel, roomId)).blockedRanges).toEqual([]);
    await api.dispose();
  });
});

// HD-14. source: Excel HTL-06 "deactivate ... a room ... Deactivated rooms are excluded from search" (+ 01a-1 scenario 5: deactivating
// with an overlapping Confirmed/Pending reservation is rejected; reactivation is UNSPECIFIED in the sources, the page offers
// "Activate", behavior not in source (Q0)).
test("HD-14 a deactivated room is excluded from search and comes back when activated; a room with a Pending Payment hold cannot be deactivated", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd14", "one", async (hotel) => {
    const roomId = hotel.rooms[0].id;
    const guest = await guestApi(playwright, baseOf(info));
    const found = async () =>
      ((await (await guest.get(`/api/hotels/search?city=frankfurt&checkIn=${day(30)}&checkOut=${day(32)}&guests=1&pageSize=50`)).json()) as { items: { id: string }[] }).items.some((h) => h.id === hotel.id);
    expect(await found()).toBe(true);

    await signInAs(page, hotel);
    await page.goto("/hotel/rooms");
    const row = page.getByRole("row").filter({ hasText: ROOM.roomNumber });
    await row.getByRole("button", { name: "Deactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Keep it active" }).click();
    expect((await roomOf(hotel, roomId)).active).toBe(true);
    await row.getByRole("button", { name: "Deactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate room" }).click();
    await expect(page.getByText(`Room ${ROOM.roomNumber} deactivated`)).toBeVisible();
    await expect.poll(async () => (await roomOf(hotel, roomId)).active).toBe(false);
    expect(await found()).toBe(false);
    expect(await availableRoomIds(hotel.mod, hotel.id, day(30), day(32))).toEqual([]);

    // The PATCH must be sent and accepted; this shows whether the click reached the app or the server refused it.
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message.slice(0, 200)));
    const bodyStyle = await page.evaluate(() => document.body.getAttribute("style") ?? "");
    const activate = row.getByRole("button", { name: "Activate" });
    const requests: string[] = [];
    page.on("request", (r) => { if (!r.url().includes("/_next/static")) requests.push(`${r.method()} ${r.url().replace(/^https?:\/\/[^/]+/, "")}`); });
    const buttonHtml = await activate.evaluate((b) => b.outerHTML.slice(0, 300));
    const patched = page.waitForResponse((r) => r.url().includes(`/rooms/${roomId}`) && r.request().method() === "PATCH", { timeout: 30_000 }).catch(() => null);
    await activate.click();
    const answer = await patched;
    const toasts = await page.locator("[data-sonner-toast]").allInnerTexts();
    expect(answer?.status(), `PATCH after Activate; body style="${bodyStyle}"; pageerrors=${JSON.stringify(pageErrors)}; url=${page.url()}; toasts=${JSON.stringify(toasts)}; requests=${JSON.stringify(requests.slice(0, 15))}; button=${buttonHtml}`).toBe(200);
    // Reactivation is UNSPECIFIED in the sources, so the toast text is not asserted; the room state is (API and the row badge).
    await expect.poll(async () => (await roomOf(hotel, roomId)).active, { timeout: 30_000 }).toBe(true);
    await expect(row.getByText("Active", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect.poll(found).toBe(true);
    await guest.dispose();

    // A Pending Payment hold from today on blocks the deactivation (message from the backend in a toast).
    const { api } = await newUser(playwright, baseOf(info), "hd14");
    await holdRooms(api, hotel.id, day(40), day(42), [roomId]);
    const refused = await hotel.mod.patch(`/api/hotels/${hotel.id}/rooms/${roomId}`, { data: { active: false } });
    expect(refused.status()).toBe(409);
    const { message } = (await refused.json()) as { message: string };
    await row.getByRole("button", { name: "Deactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate room" }).click();
    await expect(page.getByText(message).first()).toBeVisible();
    expect((await roomOf(hotel, roomId)).active).toBe(true);
    await api.dispose();
  });
});

// HD-15. source: Excel HTL-06 "deletion is allowed only for rooms that have never been reserved"; GEN-03 "confirm before destructive
// actions". A hold is a reservation (Pending Payment), so the room that has one cannot be deleted; a fresh room can, after the
// confirmation ("Keep room" first).
test("HD-15 a room that was reserved cannot be deleted; a fresh room is deleted only after the confirmation", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd15", "one", async (hotel) => {
    const reservedId = hotel.rooms[0].id;
    const freshId = await addRoom(hotel, { ...ROOM, roomNumber: "FRESH" });
    const { api } = await newUser(playwright, baseOf(info), "hd15");
    await holdRooms(api, hotel.id, day(10), day(12), [reservedId]);

    await signInAs(page, hotel);
    await page.goto("/hotel/rooms");
    const reserved = page.getByRole("row").filter({ hasText: ROOM.roomNumber });
    await expect(reserved.getByRole("button", { name: "Delete" })).toBeDisabled();
    const refused = await hotel.mod.delete(`/api/hotels/${hotel.id}/rooms/${reservedId}`);
    expect(refused.status()).toBe(409);
    expect((await roomsOf(hotel)).some((r) => r.id === reservedId)).toBe(true);

    const fresh = page.getByRole("row").filter({ hasText: "FRESH" });
    await fresh.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Keep room" }).click();
    expect((await roomsOf(hotel)).some((r) => r.id === freshId)).toBe(true);
    await fresh.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete room" }).click();
    await expect(page.getByText("Room FRESH deleted")).toBeVisible();
    await expect.poll(async () => (await roomsOf(hotel)).some((r) => r.id === freshId)).toBe(false);
    await api.dispose();
  });
});

// HD-27. source: Excel GEN-05 + Q28 ANSWER 2026-12-02 "GEN-05 applies to list endpoints + UI lists only; UI must paginate the
// room list on screen" and the 10-per-page default of GEN-05. F-fe-hotel-dashboard-5 said the date-range lists were unpaginated;
// the page now pages them 10 at a time (?bookablePage=), so this pins the 11th range on page 2.
test("HD-27 eleven bookable ranges show 10 per page with a second page; the rooms list pages by 10 as well", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd27", "empty", async (hotel) => {
    const roomId = await addRoom(hotel, ROOM);
    for (let i = 0; i < 11; i++) {
      const res = await hotel.mod.post(`/api/hotels/${hotel.id}/rooms/${roomId}/availability`, { data: { from: day(2 + i * 4), to: day(3 + i * 4) } });
      expect(res.status(), `range ${i}`).toBe(201);
    }
    await signInAs(page, hotel);
    await page.goto(`/hotel/rooms/${roomId}`);
    const list = page.getByRole("list", { name: "Bookable dates", exact: true });
    await expect(list.getByRole("listitem")).toHaveCount(10);
    await page.getByRole("navigation", { name: "Bookable dates pages" }).getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/bookablePage=2/);
    await expect(list.getByRole("listitem")).toHaveCount(1);

    // 11 rooms: the list shows 10, page 2 shows the 11th (Q28).
    for (let n = 2; n <= 11; n++) await addRoom(hotel, { ...ROOM, roomNumber: `L${n}` });
    await page.goto("/hotel/rooms");
    await expect(page.getByRole("table", { name: "Rooms of your hotel" }).getByRole("row")).toHaveCount(11); // header + 10
    await page.goto("/hotel/rooms?page=2");
    await expect(page.getByRole("table", { name: "Rooms of your hotel" }).getByRole("row")).toHaveCount(2); // header + 1
  });
});
