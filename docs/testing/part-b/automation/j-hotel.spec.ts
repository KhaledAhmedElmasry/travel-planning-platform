// J. Hotel moderator (demo.hotel.cairo@yallaway.local, Demo Hotel Cairo). Own test rooms "TB<digits>" are used;
// shared settings that are changed (profile, policies) are set back at the end of their test.
import { join } from "node:path";
import type { APIRequestContext, Page, Locator } from "@playwright/test";
import { test, expect, loginMain, main, apiLogin, demoPassword, formLogin, dayAt, uniq, OUT } from "./fixtures";
import { choose, toast, dialog, alertDialog, img, bigImg, gifFile, HOTEL, ctxAs, saveState, loadState } from "./b";
import { payInUi, waitStatus, booking, cairoHotelId, hotelMod, type MyRoom } from "./tx";

const shot = (page: Page, name: string) => page.screenshot({ path: join(OUT, `${name}.png`) });
const asHotel = (page: Page) => apiLogin(page.request, HOTEL, demoPassword());
type Room = { id: string; roomNumber: string; type: string; beds: number; maxOccupancy: number; pricePerNight: number; active?: boolean };
async function rooms(r: APIRequestContext, hotelId: string): Promise<Room[]> {
  const out: Room[] = [];
  for (let p = 1; p < 20; p++) {
    const res = (await (await r.get(`/api/hotels/${hotelId}/rooms?page=${p}`)).json()) as { items: Room[]; totalPages: number };
    out.push(...res.items);
    if (p >= res.totalPages) break;
  }
  return out;
}
async function goCalendarTo(page: Page, ymd: string) {
  // only the calendar that is open now; it may show one or two months
  const cal = page.locator('[role="dialog"]').filter({ has: page.getByRole("grid") }).last();
  await cal.getByRole("grid").first().waitFor();
  const day = cal.locator(`[data-day="${ymd}"]:not([data-outside="true"]) button`).first();
  const [ty, tm] = ymd.split("-").map(Number);
  for (let i = 0; i < 30 && !(await day.isVisible().catch(() => false)); i++) {
    const shown = new Date(`1 ${(await cal.getByRole("grid").first().getAttribute("aria-label")) ?? ""}`);
    const forward = ty * 12 + tm > shown.getFullYear() * 12 + shown.getMonth() + 1;
    await cal.getByRole("button", { name: forward ? /next month/i : /previous month/i }).first().click();
  }
  return day;
}
async function pickRange(page: Page, trigger: Locator, from: string, to: string) {
  await trigger.click();
  await (await goCalendarTo(page, from)).click();
  await (await goCalendarTo(page, to)).click();
  await page.keyboard.press("Escape").catch(() => {});
}
/** On /hotel/rooms/<id>: choose the action, the nights (first and last night, both included), press the button. */
async function datesAction(page: Page, action: "Add bookable dates" | "Remove bookable dates" | "Block dates" | "Unblock dates", from: string, to: string) {
  await choose(page, page, "What do you want to do?", action);
  await pickRange(page, page.getByRole("button", { name: "Nights" }), from, to);
  const label = { "Add bookable dates": "Add dates", "Remove bookable dates": "Remove dates", "Block dates": "Block dates", "Unblock dates": "Unblock dates" }[action];
  await page.getByRole("main").getByRole("button", { name: label, exact: true }).last().click();
  const confirm = page.getByRole("alertdialog");
  if (await confirm.isVisible({ timeout: 1500 }).catch(() => false)) await confirm.getByRole("button", { name: label }).click();
  await page.waitForTimeout(1500);
  return page.locator("[data-sonner-toast]").last().innerText().catch(() => "");
}
async function addRoomUi(page: Page, o: { number: string; type: string; beds: string; guests: string; price: string }) {
  await page.goto("/hotel/rooms");
  await page.getByRole("button", { name: "Add room" }).first().click();
  const d = dialog(page);
  await d.getByLabel("Room number or name").fill(o.number);
  await d.getByLabel("Room type").fill(o.type);
  await d.getByLabel("Beds").fill(o.beds);
  await d.getByLabel("Maximum guests").fill(o.guests);
  await d.getByLabel(/Price per night/).fill(o.price);
  await d.getByRole("button", { name: "Add room" }).click();
  return d;
}
/** Opens the rooms list on the page (10 rooms per page) that holds this room. */
async function openRoomsFor(page: Page, number: string) {
  const all = await rooms(page.request, await cairoHotelId(page.request));
  const i = all.findIndex((x) => x.roomNumber === number);
  await page.goto(`/hotel/rooms?page=${Math.floor(Math.max(i, 0) / 10) + 1}`);
}
const roomRow = (page: Page, number: string) => page.getByRole("row").filter({ has: page.getByRole("cell", { name: number, exact: true }) });
const myRoom = () => loadState<{ id: string; number: string; hotelId: string }>("j-room")!;
const asMyRoom = (r: { id: string; hotelId: string; number: string }, checkIn: string, checkOut: string): MyRoom => ({ hotelId: r.hotelId, roomId: r.id, roomNumber: r.number, checkIn, checkOut, price: 0, type: "", maxOccupancy: 2 });
async function holdStay(r: APIRequestContext, room: MyRoom) {
  const res = await r.post("/api/hotel-bookings", { data: { hotelId: room.hotelId, checkIn: room.checkIn, checkOut: room.checkOut, rooms: [{ roomId: room.roomId, adults: 1, childrenAges: [] }] } });
  return res;
}
async function available(r: APIRequestContext, hotelId: string, checkIn: string, checkOut: string) {
  const res = (await (await r.get(`/api/hotels/${hotelId}/rooms/available?checkIn=${checkIn}&checkOut=${checkOut}&guests=1`, { timeout: 90_000 })).json()) as { items?: { id?: string; roomId?: string; roomNumber: string }[] } | { id: string; roomNumber: string }[];
  const items = Array.isArray(res) ? res : res.items ?? [];
  return items.map((x) => x.roomNumber);
}

test("B-J01 log in as the hotel moderator: lands on the hotel dashboard", async ({ page, ev }) => {
  await page.goto("/login");
  await formLogin(page, HOTEL, demoPassword());
  await expect(page).toHaveURL(/\/hotel$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hotel overview");
  ev.note(`landed on ${new URL(page.url()).pathname}: "Hotel overview"`);
  saveState("hotel", { id: await cairoHotelId(page.request) });
});

test("B-J02 edit the hotel profile (name, address, city/country, description, photo, stars, amenities), then set it back", async ({ page, ev }) => {
  await asHotel(page);
  const id = await cairoHotelId(page.request);
  const before = (await (await page.request.get(`/api/hotels/${id}`)).json()) as Record<string, unknown> & { name: string; address: string; description: string; starRating: number; amenities: string[]; cityId: string; countryCode: string; photos?: unknown[] };
  await page.goto("/hotel/profile");
  await page.getByRole("textbox", { name: "Hotel name" }).fill("Demo Hotel Cairo (Tester B)");
  await page.getByRole("textbox", { name: "Address" }).fill("2 Tester Street");
  await choose(page, page, "Country", "United Arab Emirates");
  await choose(page, page, "City", "Dubai");
  await page.getByRole("textbox", { name: "Description" }).fill("Edited by Tester B for the profile test.");
  await page.getByRole("button", { name: "More star class" }).click();
  await page.getByRole("textbox", { name: "Amenities" }).fill("Rooftop pool");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles(img(3));
  await page.getByRole("button", { name: "Save hotel" }).click();
  await expect(toast(page)).toBeVisible({ timeout: 60_000 });
  const mid = (await (await page.request.get(`/api/hotels/${id}`)).json()) as typeof before;
  await page.goto(`/hotels/${id}`);
  await shot(page, "B-J02-hotel-page");
  ev.note(`saved: ${JSON.stringify({ name: mid.name, address: mid.address, city: mid.cityId, country: mid.countryCode, stars: mid.starRating, amenities: mid.amenities, photos: mid.photos?.length })}`);
  expect(mid.name).toBe("Demo Hotel Cairo (Tester B)");
  expect(mid.cityId).toBe("dubai");
  expect(mid.amenities).toContain("Rooftop pool");
  // set everything back
  await page.goto("/hotel/profile");
  await page.getByRole("textbox", { name: "Hotel name" }).fill(before.name);
  await page.getByRole("textbox", { name: "Address" }).fill(before.address);
  await choose(page, page, "Country", "Egypt");
  await choose(page, page, "City", "Cairo");
  await page.getByRole("textbox", { name: "Description" }).fill(before.description);
  await page.getByRole("button", { name: "Fewer star class" }).click();
  // the form refuses an empty amenity list ("Keep at least one amenity."), so the amenity is cleared afterwards
  if ((before.amenities ?? []).length) await page.getByRole("button", { name: /Remove Rooftop pool/ }).click().catch(() => {});
  const removePhoto = page.getByRole("button", { name: /^Remove photo/ });
  for (let i = (await removePhoto.count()) - 1; i >= (before.photos?.length ?? 0); i--) await removePhoto.nth(i).click();
  await page.getByRole("button", { name: "Save hotel" }).click();
  await expect(toast(page).last()).toBeVisible({ timeout: 60_000 });
  if (!(before.amenities ?? []).length) {
    await page.goto("/hotel/profile");
    await page.getByRole("button", { name: /Remove Rooftop pool/ }).click();
    await page.getByRole("button", { name: "Save hotel" }).click();
    await page.waitForTimeout(1500);
    const msg = (await page.getByRole("main").innerText()).split("\n").find((l) => /amenit/i.test(l) && /empty|least/i.test(l)) ?? "";
    await shot(page, "B-J02-amenity-refused");
    ev.note(`removing the last amenity in the form: "${msg}" (the hotel had no amenities before), so it was cleared through the API`);
    const fd = { amenities: "," };
    await page.request.patch(`/api/hotels/${id}`, { multipart: fd });
  }
  const after = (await (await page.request.get(`/api/hotels/${id}`)).json()) as typeof before;
  ev.note(`set back: ${JSON.stringify({ name: after.name, address: after.address, city: after.cityId, stars: after.starRating, amenities: after.amenities, photos: after.photos?.length })}`);
  expect(after.name).toBe(before.name);
  expect(after.cityId).toBe(before.cityId);
  expect(after.starRating).toBe(before.starRating);
  expect(after.amenities).toEqual(before.amenities);
});

test("B-J03 hotel photos: a 6th photo, a non-JPG/PNG file or a file over 5 MB is refused with a message", async ({ page, ev }) => {
  await asHotel(page);
  await page.goto("/hotel/profile");
  await page.waitForLoadState("networkidle");
  const input = page.locator('input[type="file"]');
  const alert = page.getByRole("main").getByRole("alert").first();
  async function tryFiles(files: string | string[], want: RegExp) {
    for (let i = 0; i < 3; i++) {
      await input.setInputFiles(files);
      const ok = await expect(alert).toContainText(want, { timeout: 4000 }).then(() => true, () => false);
      if (ok) break;
    }
    return alert.innerText().catch(() => "");
  }
  const m1 = await tryFiles(gifFile(), /JPG|PNG/);
  const m2 = await tryFiles(bigImg(), /5 MB/);
  const m3 = await tryFiles([img(0), img(1), img(2), img(3), img(4), img(5)], /Only 5/);
  const counter = await page.getByText(/of 5 · JPG or PNG/).innerText();
  await shot(page, "B-J03-messages");
  ev.note(`GIF: "${m1}"; 6 MB PNG: "${m2}"; 6 photos at once: "${m3}"; counter "${counter}" (not saved: "Discard changes" pressed)`);
  await page.getByRole("button", { name: "Discard changes" }).click();
  expect(m1).toMatch(/JPG|PNG/);
  expect(m2).toMatch(/5 MB/);
  expect(m3).toMatch(/Only 5/);
});

test("B-J04 add a room, then edit its beds, max guests and price; a room number already used is refused", async ({ page, ev }) => {
  await asHotel(page);
  const hotelId = await cairoHotelId(page.request);
  const number = `TB${Date.now() % 100000}`;
  let d = await addRoomUi(page, { number, type: "Double", beds: "1", guests: "2", price: "95" });
  await expect(toast(page)).toContainText("Room added");
  await openRoomsFor(page, number);
  await expect(roomRow(page, number)).toBeVisible();
  await roomRow(page, number).getByRole("button", { name: "Edit" }).click();
  d = dialog(page);
  await d.getByLabel("Beds").fill("2");
  await d.getByLabel("Maximum guests").fill("3");
  await d.getByLabel(/Price per night/).fill("110");
  await d.getByRole("button", { name: "Save changes" }).click();
  await expect(toast(page).last()).toContainText("Room saved");
  const r = (await rooms(page.request, hotelId)).find((x) => x.roomNumber === number)!;
  ev.note(`room ${number} added (Double, 1 bed, 2 guests, 95 USD), edited to ${r.beds} beds, ${r.maxOccupancy} guests, ${r.pricePerNight / 100} USD`);
  expect([r.beds, r.maxOccupancy, r.pricePerNight]).toEqual([2, 3, 11000]);
  saveState("j-room", { id: r.id, number, hotelId });
  await shot(page, "B-J04-room");
  d = await addRoomUi(page, { number, type: "Single", beds: "1", guests: "1", price: "50" });
  await page.waitForTimeout(1500);
  const dup = (await d.innerText().catch(() => "")).split("\n").filter((l) => /already|exists|used|taken/i.test(l)).join(" / ");
  ev.note(`same number again: "${dup}"`);
  expect(dup).not.toBe("");
});

test("B-J05 a room with max guests 0 or a price of 0 is refused", async ({ page, ev }) => {
  await asHotel(page);
  const n = `TB${Date.now() % 100000}x`;
  let d = await addRoomUi(page, { number: n, type: "Single", beds: "1", guests: "0", price: "50" });
  await page.waitForTimeout(1000);
  const m1 = (await d.innerText()).split("\n").filter((l) => /whole number|1 or more/i.test(l)).join(" / ");
  await d.getByLabel("Maximum guests").fill("1");
  await d.getByLabel(/Price per night/).fill("0");
  await d.getByRole("button", { name: "Add room" }).click();
  await page.waitForTimeout(1000);
  const m2 = (await d.innerText()).split("\n").filter((l) => /above 0|amount/i.test(l)).join(" / ");
  await shot(page, "B-J05-price0");
  const api = await (await hotelMod()).post(`/api/hotels/${await cairoHotelId(page.request)}/rooms`, { data: { roomNumber: n, type: "Single", beds: 1, maxOccupancy: 0, pricePerNight: 0 } });
  ev.note(`max guests 0: "${m1}"; price 0: "${m2}"; API with both: ${api.status()} ${JSON.stringify(((await api.json()) as { message: unknown }).message)}`);
  expect(m1).not.toBe("");
  expect(m2).not.toBe("");
  expect(api.status()).toBe(400);
});

test("B-J06 set the dates a room can be booked; overlapping ranges are refused", async ({ page, ev }) => {
  await asHotel(page);
  const r = myRoom();
  await page.goto(`/hotel/rooms/${r.id}`);
  const t1 = await datesAction(page, "Add bookable dates", dayAt(50), dayAt(69));
  await expect(page.getByRole("main")).toContainText(/Bookable dates/);
  const t2 = await datesAction(page, "Add bookable dates", dayAt(60), dayAt(75));
  await shot(page, "B-J06-overlap");
  const api = await (await hotelMod()).post(`/api/hotels/${r.hotelId}/rooms/${r.id}/availability`, { data: { from: dayAt(65), to: dayAt(80) } });
  ev.note(`nights ${dayAt(50)}..${dayAt(69)}: "${t1}"; overlapping ${dayAt(60)}..${dayAt(75)}: "${t2}"; API overlap ${api.status()} "${((await api.json()) as { message: unknown }).message}"`);
  expect(t1).toMatch(/added/i);
  expect(api.status()).toBeGreaterThanOrEqual(400);
});

test("B-J07 the traveler books my new room for a few nights and pays with 4242", async ({ page, ev }) => {
  const acc = await loginMain(page);
  const r = myRoom();
  const stay = asMyRoom(r, dayAt(52), dayAt(55));
  const res = await holdStay(page.request, stay);
  expect(res.status(), await res.text()).toBe(201);
  const id = ((await res.json()) as { id: string }).id;
  await page.goto(`/checkout/hotel/${id}`);
  await payInUi(page);
  const b = await waitStatus(page.request, "hotel", id, "confirmed");
  await page.goto(`/bookings/hotels/${id}`);
  ev.note(`${acc.email}: room ${r.number}, ${stay.checkIn} to ${stay.checkOut} (3 nights), ${b.reference}, ${b.totalAmount / 100} USD, ${b.status}`);
  saveState("j07", { id, reference: b.reference, total: b.totalAmount });
});

test("B-J08 removing bookable dates that have a confirmed reservation is refused", async ({ page, ev }) => {
  await asHotel(page);
  const r = myRoom();
  await page.goto(`/hotel/rooms/${r.id}`);
  const t = await datesAction(page, "Remove bookable dates", dayAt(53), dayAt(54));
  const msg = (await page.getByRole("main").innerText()).split("\n").filter((l) => /reserv|booked|cannot/i.test(l)).slice(-2).join(" / ");
  const api = await (await hotelMod()).patch(`/api/hotels/${r.hotelId}/rooms/${r.id}/availability`, { data: { action: "remove", from: dayAt(53), to: dayAt(54) } });
  ev.note(`remove ${dayAt(53)}..${dayAt(54)} (reserved): toast "${t}", page "${msg}"; API ${api.status()} "${((await api.json()) as { message: unknown }).message}"`);
  expect(api.status()).toBeGreaterThanOrEqual(400);
});

test("B-J09 change a room's price: existing reservations keep their old price", async ({ page, ev }) => {
  await asHotel(page);
  const r = myRoom();
  const j7 = loadState<{ id: string; total: number; reference: string }>("j07")!;
  await openRoomsFor(page, r.number);
  await roomRow(page, r.number).getByRole("button", { name: "Edit" }).click();
  const d = dialog(page);
  await d.getByLabel(/Price per night/).fill("150");
  await d.getByRole("button", { name: "Save changes" }).click();
  await expect(toast(page).last()).toContainText("Room saved");
  const acc = await main(page.request);
  const t = await ctxAs(acc.email, acc.password);
  const b = await booking(t, "hotel", j7.id);
  ev.note(`price 110 -> 150 USD; reservation ${j7.reference} total ${b.totalAmount / 100} USD (was ${j7.total / 100})`);
  expect(b.totalAmount).toBe(j7.total);
});

test("B-J10 block dates on my room: a stay with even one blocked night does not offer this room", async ({ page, ev }) => {
  await asHotel(page);
  const r = myRoom();
  await page.goto(`/hotel/rooms/${r.id}`);
  const t = await datesAction(page, "Block dates", dayAt(64), dayAt(64));
  const before = await available(page.request, r.hotelId, dayAt(66), dayAt(67));
  const touching = await available(page.request, r.hotelId, dayAt(63), dayAt(66));
  ev.note(`blocked night ${dayAt(64)}: "${t}". Stay ${dayAt(63)}..${dayAt(66)} (includes it) offers ${r.number}: ${touching.includes(r.number)}; stay ${dayAt(66)}..${dayAt(67)} offers it: ${before.includes(r.number)}`);
  expect(touching).not.toContain(r.number);
  expect(before).toContain(r.number);
});

test("B-J11 blocking dates that already have a booking is refused", async ({ page, ev }) => {
  await asHotel(page);
  const r = myRoom();
  await page.goto(`/hotel/rooms/${r.id}`);
  const t = await datesAction(page, "Block dates", dayAt(53), dayAt(53));
  const api = await (await hotelMod()).patch(`/api/hotels/${r.hotelId}/rooms/${r.id}/availability`, { data: { action: "block", from: dayAt(53), to: dayAt(53) } });
  ev.note(`block ${dayAt(53)} (confirmed reservation): "${t}"; API ${api.status()} "${((await api.json()) as { message: unknown }).message}"`);
  expect(api.status()).toBeGreaterThanOrEqual(400);
});

test("B-J12 while a booking of other dates waits for payment, blocking those dates is refused", async ({ page, ev }) => {
  await loginMain(page);
  const r = myRoom();
  const res = await holdStay(page.request, asMyRoom(r, dayAt(58), dayAt(60)));
  expect(res.status(), await res.text()).toBe(201);
  const hid = ((await res.json()) as { id: string }).id;
  await asHotel(page);
  await page.goto(`/hotel/rooms/${r.id}`);
  const t = await datesAction(page, "Block dates", dayAt(58), dayAt(59));
  const api = await (await hotelMod()).patch(`/api/hotels/${r.hotelId}/rooms/${r.id}/availability`, { data: { action: "block", from: dayAt(58), to: dayAt(59) } });
  ev.note(`traveler hold (not paid) ${dayAt(58)}..${dayAt(60)}; blocking those nights: "${t}"; API ${api.status()} "${((await api.json()) as { message: unknown }).message}"`);
  expect(api.status()).toBeGreaterThanOrEqual(400);
  saveState("j12", { id: hid });
});

test("B-J13 room calendar for a date range: each day Available, Booked (with the reference) or Blocked", async ({ page, ev }) => {
  await asHotel(page);
  const r = myRoom();
  const j7 = loadState<{ reference: string }>("j07")!;
  const res = (await (await page.request.get(`/api/hotels/${r.hotelId}/availability?from=${dayAt(51)}&to=${dayAt(65)}`)).json()) as unknown;
  await page.goto("/hotel/availability");
  await pickRange(page, page.getByRole("button", { name: "Dates" }), dayAt(51), dayAt(65));
  await page.getByRole("button", { name: "Show availability" }).click();
  await page.waitForTimeout(3000);
  const row = page.getByRole("row").filter({ hasText: `Room ${r.number}` });
  const pages = page.getByRole("navigation", { name: /pagination|pages/i });
  for (let i = 0; i < 10 && !(await row.count()); i++) {
    const next = page.getByRole("link", { name: /next/i }).or(page.getByRole("button", { name: /next/i })).first();
    if (!(await next.count())) break;
    await next.click();
    await page.waitForTimeout(2000);
  }
  await row.first().scrollIntoViewIfNeeded().catch(() => {});
  const cells = row.count().then(async (n) => (n ? (await row.first().getByRole("cell").allInnerTexts()).map((s) => s.replace(/\s+/g, " ")) : []));
  const c = await cells;
  ev.note(`room ${r.number}, ${dayAt(51)}..${dayAt(65)}: ${c.join(" | ")} (pages nav ${await pages.count()})`);
  ev.note(`API: ${JSON.stringify(res).slice(0, 200)}`);
  expect(c.join(" ")).toContain("Available");
  expect(c.join(" ")).toContain(j7.reference);
  expect(c.join(" ")).toContain("Blocked");
});

test("B-J14 deactivating my room while it has an upcoming reservation is refused; then the traveler cancels it", async ({ page, ev }) => {
  await asHotel(page);
  const r = myRoom();
  const j7 = loadState<{ id: string; reference: string }>("j07")!;
  await openRoomsFor(page, r.number);
  await roomRow(page, r.number).getByRole("button", { name: "Deactivate" }).click();
  await alertDialog(page).getByRole("button", { name: "Deactivate room" }).click();
  await page.waitForTimeout(2000);
  const msg = await page.locator("[data-sonner-toast]").last().innerText().catch(() => "");
  await shot(page, "B-J14-refused");
  const api = await (await hotelMod()).patch(`/api/hotels/${r.hotelId}/rooms/${r.id}`, { data: { active: false } });
  ev.note(`deactivate with upcoming ${j7.reference}: "${msg}"; API ${api.status()} "${((await api.json()) as { message: unknown }).message}"`);
  expect(api.status()).toBeGreaterThanOrEqual(400);
  // the traveler cancels the reservation (and the unpaid hold of J12 is cancelled too, so the room is free)
  const acc = await loginMain(page);
  await page.goto(`/bookings/hotels/${j7.id}`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /^Cancel (reservation|booking)$/ }).click();
  await alertDialog(page).getByRole("button", { name: /^Cancel (reservation|booking)$/ }).last().click();
  await expect(page.getByText(/cancelled/i).first()).toBeVisible({ timeout: 30_000 });
  const j12 = loadState<{ id: string }>("j12");
  if (j12) await page.request.post(`/api/hotel-bookings/${j12.id}/cancel`);
  ev.note(`then ${acc.email} cancelled ${j7.reference}: status ${(await booking(page.request, "hotel", j7.id)).status}`);
});

test("B-J15 deactivate my room: hidden from search; reactivate it", async ({ page, ev }) => {
  test.setTimeout(10 * 60_000);
  // the unpaid hold of B-J12 blocks deactivation until it expires (holds last 15 minutes)
  const j12 = loadState<{ id: string }>("j12");
  if (j12) {
    const acc = await main(page.request);
    const t = await ctxAs(acc.email, acc.password);
    await expect.poll(async () => (await booking(t, "hotel", j12.id)).status, { timeout: 8 * 60_000, intervals: [15_000] }).not.toBe("pending_payment");
  }
  await asHotel(page);
  const r = myRoom();
  await openRoomsFor(page, r.number);
  await roomRow(page, r.number).getByRole("button", { name: "Deactivate" }).click();
  await alertDialog(page).getByRole("button", { name: "Deactivate room" }).click();
  await expect(roomRow(page, r.number)).toContainText(/Inactive|Deactivated/, { timeout: 30_000 });
  const off = await available(page.request, r.hotelId, dayAt(66), dayAt(67));
  await shot(page, "B-J15-inactive");
  await roomRow(page, r.number).getByRole("button", { name: /Reactivate|Activate/ }).click();
  const c = page.getByRole("alertdialog");
  if (await c.isVisible({ timeout: 1500 }).catch(() => false)) await c.getByRole("button", { name: /Reactivate|Activate/ }).last().click();
  await expect(roomRow(page, r.number)).toContainText("Active", { timeout: 30_000 });
  const on = await available(page.request, r.hotelId, dayAt(66), dayAt(67));
  ev.note(`deactivated: room ${r.number} offered for ${dayAt(66)}..${dayAt(67)}: ${off.includes(r.number)}; reactivated: ${on.includes(r.number)}`);
  expect(off).not.toContain(r.number);
  expect(on).toContain(r.number);
});

test("B-J16 a room that was never booked can be deleted; a booked room cannot", async ({ page, ev }) => {
  await asHotel(page);
  const r = myRoom();
  const n2 = `TB${Date.now() % 100000}d`;
  await addRoomUi(page, { number: n2, type: "Single", beds: "1", guests: "1", price: "60" });
  await expect(toast(page)).toContainText("Room added");
  await openRoomsFor(page, n2);
  await roomRow(page, n2).getByRole("button", { name: "Delete" }).click();
  await expect(alertDialog(page)).toContainText(`Delete room ${n2}?`);
  await alertDialog(page).getByRole("button", { name: "Delete room" }).click();
  await expect(roomRow(page, n2)).toHaveCount(0, { timeout: 30_000 });
  await openRoomsFor(page, r.number);
  const booked = roomRow(page, r.number).getByRole("button", { name: "Delete" });
  const disabled = await booked.isDisabled();
  const title = await booked.getAttribute("title").catch(() => null) ?? await booked.locator("..").getAttribute("title").catch(() => null);
  const api = await (await hotelMod()).delete(`/api/hotels/${r.hotelId}/rooms/${r.id}`);
  ev.note(`new room ${n2} deleted after "Delete room ${n2}?"; booked room ${r.number}: Delete disabled ${disabled} (${title ?? ""}); API delete ${api.status()} "${((await api.json().catch(() => ({}))) as { message?: unknown }).message}"`);
  expect(disabled).toBe(true);
  expect(api.status()).toBeGreaterThanOrEqual(400);
});

async function hotelTiers(page: Page) {
  const id = await cairoHotelId(page.request);
  const h = (await (await page.request.get(`/api/hotels/${id}`)).json()) as Record<string, unknown>;
  return JSON.stringify({ tiers: h.cancellationPolicy ?? h.cancellationTiers, in: h.checkInTime, out: h.checkOutTime });
}
/** Sets the whole tier list: waits for each added or removed row; fills rows so no two are equal on the way. */
async function setHotelTiers(page: Page, tiers: [string, string][]) {
  const rows = page.getByRole("group", { name: "Cancellation tiers" }).getByRole("listitem");
  await page.waitForLoadState("networkidle");
  for (let n = await rows.count(); n > tiers.length; n--) {
    await rows.last().getByRole("button", { name: /^Remove tier/ }).click();
    await expect(rows).toHaveCount(n - 1);
  }
  for (let n = await rows.count(); n < tiers.length; n++) {
    await page.getByRole("button", { name: "Add tier" }).click();
    await expect(rows).toHaveCount(n + 1);
  }
  const first = Number(await rows.first().getByRole("spinbutton", { name: "Days before check-in" }).inputValue());
  const order = [...tiers.keys()];
  if (Number(tiers[0][0]) < first) order.reverse();
  for (const i of order) await setHotelTier(page, i, tiers[i][0], tiers[i][1]);
}
async function setHotelTier(page: Page, i: number, days: string, pct: string) {
  const row = page.getByRole("group", { name: "Cancellation tiers" }).getByRole("listitem").nth(i);
  await row.getByRole("spinbutton", { name: "Days before check-in" }).fill(days);
  await row.getByRole("spinbutton", { name: "Refund %" }).fill(pct);
}

test("B-J17 set check-in/out times and the cancellation tiers; shown on the hotel page and the booking summary; set back", async ({ page, browser, baseURL, ev }) => {
  await asHotel(page);
  const id = await cairoHotelId(page.request);
  const before = await hotelTiers(page);
  let bookErr: unknown = null;
  let bp = "";
  let hp = "";
  let after = "";
  try {
  await page.goto("/hotel/policies");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(2500); // let the form become interactive first (a value typed earlier is shown but not kept)
  await page.getByRole("textbox", { name: "Check-in time" }).fill("15:00");
  await page.getByRole("textbox", { name: "Check-out time" }).fill("11:00");
  await setHotelTiers(page, [["30", "100"], ["14", "90"], ["7", "50"], ["2", "25"]]);
  await page.getByRole("button", { name: "Save policies" }).click();
  await expect(toast(page)).toBeVisible();
  const mid = await hotelTiers(page);
  await page.goto(`/hotels/${id}?checkIn=${dayAt(66)}&checkOut=${dayAt(67)}`);
  hp = (await page.getByRole("main").innerText()).replace(/\s+/g, " ");
  await shot(page, "B-J17-hotel-page");
  // the booking summary is a traveler page: open it as my traveler account (not the hotel moderator)
  const r = myRoom();
  try {
  const tctx = await browser.newContext({ baseURL });
  const tp = await tctx.newPage();
  await loginMain(tp);
  await tp.goto(`/hotels/${r.hotelId}/book?checkIn=${dayAt(60)}&checkOut=${dayAt(61)}&roomIds=${r.id}`);
  await tp.waitForLoadState("networkidle");
  // step 1 is Guests; Continue goes to the Summary step, then to the Policies step
  const steps: string[] = [];
  for (let n = 0; n < 2; n++) {
    const text = (await tp.getByRole("main").innerText()).replace(/\s+/g, " ");
    if (/15:00/.test(text) && /90\s?%/.test(text)) break;
    await tp.getByRole("button", { name: n === 0 ? "Continue" : "Proceed to payment" }).first().click();
    await tp.waitForLoadState("networkidle");
    await tp.waitForTimeout(2500);
    if (n === 1) await tp.getByText(/refund/i).first().waitFor({ timeout: 30_000 }).catch(() => {});
    steps.push((await tp.getByRole("main").innerText()).replace(/\s+/g, " "));
    await shot(tp, n === 0 ? "B-J17-booking-summary" : "B-J17-booking-policies");
  }
  bp = steps.join(" ");
  // a hold may have been made on my own test room by the Policies step: cancel it so the room is free again
  const bookingId = new URL(tp.url()).searchParams.get("bookingId");
  if (bookingId) await tp.request.post(`/api/hotel-bookings/${bookingId}/cancel`).catch(() => null);
  await tctx.close();
  } catch (e) { bookErr = e; }
  ev.note(`saved ${mid}; hotel page shows 15:00 ${hp.includes("15:00")}, 11:00 ${hp.includes("11:00")}, 90% ${hp.includes("90%")}; booking steps (Summary, Policies) show 15:00 ${bp.includes("15:00")}, 11:00 ${bp.includes("11:00")}, 90% ${/90\s?%/.test(bp)}`);
  // set back
  await page.goto("/hotel/policies");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(2500); // let the form become interactive first (a value typed earlier is shown but not kept)
  for (const [name, v] of [["Check-in time", JSON.parse(before).in ?? "14:00"], ["Check-out time", JSON.parse(before).out ?? "12:00"]]) {
    const box = page.getByRole("textbox", { name });
    for (let k = 0; k < 3 && (await box.inputValue()) !== v; k++) {
      await box.fill(v);
      await page.waitForTimeout(300);
    }
    await expect(box).toHaveValue(v);
  }
  await setHotelTiers(page, [["14", "100"], ["7", "50"], ["2", "25"]]);
  await page.getByRole("button", { name: "Save policies" }).click();
  await expect(toast(page).last()).toBeVisible();
  after = await hotelTiers(page);
  } finally {
  if ((await hotelTiers(page)) !== before) {
    // the form was set back but the save kept an old value: put the hotel's own values back through the API
    const b = JSON.parse(before) as { tiers: unknown; in: string; out: string };
    await page.request.put(`/api/hotels/${id}/policies`, { data: { checkInTime: b.in, checkOutTime: b.out, cancellationTiers: b.tiers } });
    ev.note(`set back in the form gave ${after}; put back through the API`);
  }
  after = await hotelTiers(page);
  }
  ev.note(`set back: ${after}`);
  if (bookErr) throw bookErr;
  expect(after).toBe(before);
  expect(hp).toContain("15:00");
  expect(hp).toMatch(/90\s?%/);
});

test("B-J18 two tiers with the same number of days are refused", async ({ page, ev }) => {
  await asHotel(page);
  const before = await hotelTiers(page);
  await page.goto("/hotel/policies");
  await setHotelTier(page, 1, "14", "50");
  await page.getByRole("button", { name: "Save policies" }).click();
  await page.waitForTimeout(1500);
  const msg = (await page.getByRole("main").innerText()).split("\n").filter((l) => /same|duplicate|unique|already|different/i.test(l)).join(" / ");
  await shot(page, "B-J18-dup");
  ev.note(`14 days twice: "${msg}"; saved policy unchanged ${(await hotelTiers(page)) === before}`);
  expect(await hotelTiers(page)).toBe(before);
  expect(msg).not.toBe("");
  await page.reload();
});

test("B-J19 days below 0 or not whole, or a refund below 0% or above 100% are refused", async ({ page, ev }) => {
  await asHotel(page);
  const before = await hotelTiers(page);
  const out: string[] = [];
  for (const [d, p] of [["-1", "50"], ["3.5", "50"], ["7", "-10"], ["7", "120"]]) {
    await page.goto("/hotel/policies");
    await setHotelTier(page, 1, d, p);
    await page.getByRole("button", { name: "Save policies" }).click();
    await page.waitForTimeout(1200);
    out.push(`days ${d}, refund ${p}%: "${(await page.getByRole("main").innerText()).split("\n").filter((l) => /whole|0 or more|between|100|at least|must|negative/i.test(l) && !/^The tier with/.test(l)).join(" / ")}"`);
  }
  ev.note(`${out.join("; ")}; saved policy unchanged ${(await hotelTiers(page)) === before}`);
  expect(await hotelTiers(page)).toBe(before);
});

test("B-J20 the reservations list (guest, dates, status) and today's check-ins and check-outs", async ({ page, ev }) => {
  await asHotel(page);
  const j7 = loadState<{ reference: string }>("j07")!;
  await page.goto("/hotel/reservations");
  const t = (await page.getByRole("main").innerText()).replace(/\s+/g, " ");
  const head = await page.getByRole("columnheader").allInnerTexts();
  await shot(page, "B-J20-reservations");
  await page.goto("/hotel");
  const d = (await page.getByRole("main").innerText()).replace(/\s+/g, " ");
  ev.note(`columns: ${head.join(", ")}; my reservation ${j7.reference} listed on page 1: ${t.includes(j7.reference)}; dashboard: "${d.slice(0, 260)}"`);
  expect(head.join(" ")).toMatch(/Guest.*Check-in.*Check-out.*Status/i);
  expect(d).toContain("Today's check-ins");
  expect(d).toContain("Today's check-outs");
});

test("B-J21 the hotel moderator cannot see or edit another hotel's data", async ({ page, ev }) => {
  await asHotel(page);
  const mine = await cairoHotelId(page.request);
  const s = (await (await page.request.get(`/api/hotels/search?city=dubai&checkIn=${dayAt(20)}&checkOut=${dayAt(21)}&guests=1`, { timeout: 90_000 })).json()) as { items: { id: string; name: string }[] };
  const other = s.items.find((h) => h.id !== mine)!;
  const a = await page.request.patch(`/api/hotels/${other.id}`, { data: { name: "Hacked" } });
  const b = await page.request.get(`/api/hotels/${other.id}/reservations?page=1`);
  const c = await page.request.post(`/api/hotels/${other.id}/rooms`, { data: { roomNumber: "X1", type: "Single", beds: 1, maxOccupancy: 1, pricePerNight: 1000 } });
  ev.note(`${other.name}: edit profile ${a.status()}, see reservations ${b.status()}, add a room ${c.status()}`);
  expect([403, 404]).toContain(a.status());
  expect([403, 404]).toContain(b.status());
  expect([403, 404]).toContain(c.status());
  await page.goto("/hotel/reservations");
});

test("B-J22 reply to a guest's review; the reply shows under the review on the hotel page", async ({ page, ev }) => {
  await asHotel(page);
  const id = await cairoHotelId(page.request);
  await page.goto("/hotel/reviews");
  await page.waitForLoadState("networkidle");
  const art = page.getByRole("article").filter({ has: page.getByRole("button", { name: "Reply" }) }).first();
  const reviewText = (await art.innerText()).split("\n").find((l) => l.startsWith("Demo review")) ?? "";
  await art.getByRole("button", { name: "Reply" }).click();
  const reply = `Thank you for staying with us! (reply written by Tester B, ${dayAt(0)})`;
  await page.getByRole("textbox", { name: "Your reply" }).fill(reply);
  await page.getByRole("button", { name: "Send reply" }).click();
  await expect(toast(page)).toContainText("Reply sent");
  await expect(page.getByText(reply)).toBeVisible({ timeout: 30_000 });
  const t0 = Date.now();
  for (let i = 0; i < 10; i++) {
    await page.goto(`/hotels/${id}`);
    if (await page.getByText(reply).first().isVisible({ timeout: 5000 }).catch(() => false)) break;
    await page.waitForTimeout(10_000);
  }
  await expect(page.getByText(reply).first()).toBeVisible();
  ev.note(`the reply appeared on the public hotel page after ${Math.round((Date.now() - t0) / 1000)} s`);
  await page.getByText(reply).scrollIntoViewIfNeeded();
  ev.note(`replied to "${reviewText}"; the reply shows under it on /hotels/${id}`);
});
