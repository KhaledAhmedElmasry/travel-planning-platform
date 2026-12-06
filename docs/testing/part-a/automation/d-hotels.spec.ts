// Section D: Hotels (main Tester A account). Searches read the demo hotels; bookings use own rooms in Demo Hotel Cairo.
import type { APIRequestContext, Page } from "@playwright/test";
import { test, expect, dayAt, loginMain, loginTraveler1, money } from "./fixtures";
import { makeRoom, holdRooms, paidStay, hotelBookUrl, payInUi, ACCEPT, cairoHotelId, type MyRoom } from "./tx";

const list = (page: Page) => page.getByRole("region", { name: "Hotel search results" });
type H = { id: string; name: string; averageRating: number; ratingCount: number; pricePerNight: number; freeRooms: number };
async function hsearch(request: APIRequestContext, q: string) {
  return (await (await request.get(`/api/hotels/search?${q}`)).json()) as { items: H[]; total: number; totalPages: number };
}
async function allHotels(request: APIRequestContext, q: string): Promise<H[]> {
  const out: H[] = [];
  for (let p = 1; ; p++) {
    const r = await hsearch(request, `${q}&page=${p}`);
    out.push(...r.items);
    if (p >= r.totalPages) return out;
  }
}
const IN = dayAt(70), OUT = dayAt(72);
const filters = async (page: Page) => {
  const btn = page.getByRole("button", { name: "Filters" });
  if (await btn.isVisible().catch(() => false)) await btn.click();
  return (await page.getByRole("dialog", { name: "Filters" }).isVisible().catch(() => false)) ? page.getByRole("dialog", { name: "Filters" }) : page.getByRole("form", { name: "Filters" }).first();
};
/** Hotel page -> Guests -> Summary -> Proceed to payment; returns the reservation id. */
async function bookToPayment(page: Page, rooms: MyRoom[]) {
  await page.goto(hotelBookUrl(rooms[0], rooms.map((r) => r.roomId)));
  await page.getByRole("button", { name: "Continue" }).click();
  const held = page.waitForResponse((r) => r.url().endsWith("/api/hotel-bookings") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Proceed to payment" }).click();
  const res = await held;
  expect(res.status(), await res.text()).toBe(201);
  await expect(page.getByRole("checkbox", { name: ACCEPT })).toBeVisible();
  return ((await res.json()) as { id: string }).id;
}

test("A-D01 search hotels by city or country, dates, guests and rooms", async ({ page, ev }) => {
  await loginMain(page);
  await page.goto(`/hotels?city=cairo&checkIn=${IN}&checkOut=${OUT}&guests=2&rooms=1`);
  await expect(list(page).getByRole("article").first()).toBeVisible();
  const byCity = await list(page).getByRole("article").count();
  await page.goto(`/hotels?country=EG&checkIn=${IN}&checkOut=${OUT}&guests=3&rooms=2`);
  await expect(list(page).getByRole("article").first()).toBeVisible();
  await expect(page.getByRole("group", { name: "Rooms" }).locator("output")).toHaveText("2");
  ev.note(`city Cairo, 2 guests, 1 room: ${byCity} on page 1; country EG, 3 guests, 2 rooms: ${await list(page).getByRole("article").count()} on page 1`);
});

test("A-D02 number of rooms is 1 by default", async ({ page }) => {
  await loginMain(page);
  await page.goto("/hotels");
  await expect(page.getByRole("group", { name: "Rooms" }).locator("output")).toHaveText("1");
  await expect(page.getByRole("button", { name: "Fewer rooms" })).toBeDisabled();
});

test("A-D03 a hotel is not listed when you ask for more rooms than it has free", async ({ page, ev }) => {
  await loginMain(page);
  const hotels = await allHotels(page.request, `city=riyadh&checkIn=${IN}&checkOut=${OUT}&guests=1`);
  const h = hotels.sort((a, b) => a.freeRooms - b.freeRooms)[0];
  await page.goto(`/hotels/${h.id}?checkIn=${IN}&checkOut=${OUT}`);
  const shown = (await page.getByRole("main").innerText()).match(/of (\d+)/);
  ev.note(`${h.name}: ${h.freeRooms} free rooms on ${IN}..${OUT} (page says "${shown?.[0] ?? "?"}")`);
  const withN = await allHotels(page.request, `city=riyadh&checkIn=${IN}&checkOut=${OUT}&guests=${h.freeRooms}&rooms=${h.freeRooms}`);
  const withMore = await allHotels(page.request, `city=riyadh&checkIn=${IN}&checkOut=${OUT}&guests=${h.freeRooms + 1}&rooms=${h.freeRooms + 1}`);
  expect(withN.some((x) => x.id === h.id), `listed for ${h.freeRooms} rooms`).toBe(true);
  expect(withMore.some((x) => x.id === h.id), `not listed for ${h.freeRooms + 1} rooms`).toBe(false);
  await page.goto(`/hotels?city=riyadh&checkIn=${IN}&checkOut=${OUT}&guests=${h.freeRooms + 1}&rooms=${h.freeRooms + 1}`);
  await expect(list(page).or(page.getByText("No hotels found")).first()).toBeVisible();
  await expect(page.getByRole("article").filter({ hasText: h.name })).toHaveCount(0);
  ev.note(`rooms=${h.freeRooms}: listed; rooms=${h.freeRooms + 1}: not listed`);
});

test("A-D04 1 room with more guests than the biggest room: hotel not listed", async ({ page, ev }) => {
  await loginMain(page);
  const hotels = await allHotels(page.request, `city=riyadh&checkIn=${IN}&checkOut=${OUT}&guests=1`);
  let pick: { h: H; max: number } | null = null;
  for (const h of hotels.slice(0, 6)) {
    const d = (await (await page.request.get(`/api/hotels/${h.id}?checkIn=${IN}&checkOut=${OUT}`)).json()) as { availableRooms?: { maxOccupancy: number }[] };
    const max = Math.max(...(d.availableRooms ?? []).map((r) => r.maxOccupancy));
    if (!pick || max < pick.max) pick = { h, max };
  }
  const { h, max } = pick!;
  const ok = await allHotels(page.request, `city=riyadh&checkIn=${IN}&checkOut=${OUT}&guests=${max}&rooms=1`);
  const over = await allHotels(page.request, `city=riyadh&checkIn=${IN}&checkOut=${OUT}&guests=${max + 1}&rooms=1`);
  expect(ok.some((x) => x.id === h.id)).toBe(true);
  expect(over.some((x) => x.id === h.id)).toBe(false);
  await page.goto(`/hotels?city=riyadh&checkIn=${IN}&checkOut=${OUT}&guests=${max + 1}&rooms=1`);
  await expect(page.getByRole("article").filter({ hasText: h.name })).toHaveCount(0);
  ev.note(`${h.name}: biggest room holds ${max}; ${max} guests listed, ${max + 1} guests not listed`);
});

test("A-D05 price per night filter; exact min or max price still listed", async ({ page, ev }) => {
  await loginMain(page);
  const hotels = (await allHotels(page.request, `city=dubai&checkIn=${IN}&checkOut=${OUT}&guests=1`)).sort((a, b) => a.pricePerNight - b.pricePerNight);
  const lo = hotels[1].pricePerNight, hi = hotels[3].pricePerNight;
  await page.goto(`/hotels?city=dubai&checkIn=${IN}&checkOut=${OUT}&guests=1`);
  const f = await filters(page);
  await f.getByLabel(/^Min price/).fill(String(lo / 100));
  await f.getByLabel(/^Max price/).fill(String(hi / 100));
  await f.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/minPrice=/);
  const expected = hotels.filter((h) => h.pricePerNight >= lo && h.pricePerNight <= hi);
  await expect(list(page).getByRole("article")).toHaveCount(Math.min(expected.length, 10));
  await expect(list(page).getByRole("article").filter({ hasText: hotels[1].name })).toBeVisible();
  await expect(list(page).getByRole("article").filter({ hasText: hotels[3].name })).toBeVisible();
  ev.note(`min ${money(lo)} = ${hotels[1].name}, max ${money(hi)} = ${hotels[3].name}: both listed, ${expected.length} in range`);
});

test("A-D06 minimum rating 4: only hotels rated 4+, unrated hotels hidden", async ({ page, ev }) => {
  await loginMain(page);
  const all = await allHotels(page.request, `city=cairo&checkIn=${IN}&checkOut=${OUT}&guests=1`);
  const filtered = await allHotels(page.request, `city=cairo&checkIn=${IN}&checkOut=${OUT}&guests=1&minRating=4`);
  expect(filtered.every((h) => h.ratingCount > 0 && h.averageRating >= 4)).toBe(true);
  await page.goto(`/hotels?city=cairo&checkIn=${IN}&checkOut=${OUT}&guests=1`);
  const f = await filters(page);
  await f.getByRole("combobox", { name: /Minimum rating/ }).click();
  await page.getByRole("option", { name: /^4/ }).click();
  await f.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/minRating=4/);
  await expect(list(page).getByRole("article")).toHaveCount(Math.min(filtered.length, 10));
  ev.note(`Cairo: ${all.length} hotels (${all.filter((h) => !h.ratingCount).length} unrated); minRating 4: ${filtered.length}, all rated >= 4`);
});

test("A-D07 sort by price and by rating changes the order", async ({ page, ev }) => {
  test.setTimeout(180_000);
  await loginMain(page);
  const q = `city=dubai&checkIn=${IN}&checkOut=${OUT}&guests=1`;
  await page.goto(`/hotels?${q}`);
  await expect(list(page).getByRole("article").first()).toBeVisible();
  const ui = async () => (await list(page).getByRole("article").getByRole("heading").allInnerTexts()).join(", ");
  const api = async (extra: string) => ((await (await page.request.get(`/api/hotels/search?${q}&rooms=1${extra}`)).json()) as { items: { name: string }[] }).items.map((h) => h.name).join(", ");
  const opts: [string, string][] = [["Price: high to low", "price&sortOrder=desc"], ["Rating: highest", "rating&sortOrder=desc"], ["Rating: lowest", "rating&sortOrder=asc"], ["Price: low to high", "price&sortOrder=asc"]];
  const got: string[] = [], bad: string[] = [];
  for (const [label, sort] of opts) {
    const want = await api(`&sortBy=${sort}`);
    const t0 = Date.now();
    await page.getByRole("combobox", { name: "Sort by" }).click();
    await page.getByRole("option", { name: label, exact: true }).click();
    const ok = await expect.poll(ui, { timeout: 20_000, intervals: [500] }).toBe(want).then(() => true, () => false);
    got.push(`${label}: ${ok ? `matches API after ${((Date.now() - t0) / 1000).toFixed(1)} s` : "MISMATCH"} [${want.slice(0, 70)}...]`);
    if (!ok) bad.push(label);
  }
  ev.note(got.join(" ; "));
  expect(bad).toEqual([]);
});

test("A-D08 check-out before check-in, or a past date, is refused with a message", async ({ page, ev }) => {
  await loginMain(page);
  await page.goto(`/hotels?city=cairo&checkIn=${dayAt(20)}&checkOut=${dayAt(18)}&guests=1`);
  const a = page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)")).first();
  await expect(a).toBeVisible();
  const m1 = (await a.innerText()).replace(/\s+/g, " ");
  await page.goto(`/hotels?city=cairo&checkIn=${dayAt(-3)}&checkOut=${dayAt(-1)}&guests=1`);
  await expect(a).toBeVisible();
  const m2 = (await a.innerText()).replace(/\s+/g, " ");
  // the date picker itself does not offer past days
  await page.goto("/hotels");
  await page.getByRole("button", { name: /date|check-in/i }).first().click();
  const disabled = await page.getByRole("grid").locator("button:disabled").count();
  ev.note(`check-out before check-in: "${m1}"; past dates: "${m2}"; calendar disables ${disabled} past day(s)`);
});

test("A-D09 hotel page with dates lists rooms with type, beds, max guests, price per night and stay total", async ({ page, ev }) => {
  await loginMain(page);
  const r = await makeRoom(page.request, 75, 3, { price: 8800, type: "Twin", beds: 2, maxOccupancy: 2 });
  await page.goto(`/hotels/${r.hotelId}?checkIn=${r.checkIn}&checkOut=${r.checkOut}`);
  const main = page.getByRole("main");
  await expect(main).toContainText(/Room \S+ · \w+/);
  await expect(main).toContainText(/\d+ beds? · up to \d+ guests?/);
  await expect(main).toContainText(/3 nights · \$[\d.,]+ per night/);
  await expect(main).toContainText(/Total stay/);
  ev.note(`each room shows e.g. "Room 101 · Single · 1 bed · up to 1 guest · 3 nights · $x per night · $y Total stay"`);
});

test("A-D10 book one room, pay 4242: confirmation with a reference", async ({ page, ev }) => {
  await loginMain(page);
  const r = await makeRoom(page.request, 76);
  await page.goto(`/hotels/${r.hotelId}?checkIn=${r.checkIn}&checkOut=${r.checkOut}`);
  await page.getByLabel(new RegExp(`Room ${r.roomNumber}`)).first().click();
  await page.getByRole("button", { name: "Book selected rooms" }).click();
  await expect(page).toHaveURL(/\/book\?/);
  await page.getByRole("button", { name: "Continue" }).click();
  const held = page.waitForResponse((x) => x.url().endsWith("/api/hotel-bookings") && x.request().method() === "POST");
  await page.getByRole("button", { name: "Proceed to payment" }).click();
  const id = ((await (await held).json()) as { id: string }).id;
  await payInUi(page);
  await expect(page).toHaveURL(new RegExp(`/checkout/hotel/${id}/done$`), { timeout: 90_000 });
  const ref = (await page.getByText("Booking reference:").locator("strong").innerText()).trim();
  ev.note(`room ${r.roomNumber} booked, reference ${ref}`);
});

test("A-D11 several rooms in one reservation", async ({ page, ev }) => {
  await loginMain(page);
  const a = await makeRoom(page.request, 78), b = await makeRoom(page.request, 78);
  const id = await bookToPayment(page, [a, b]);
  await payInUi(page);
  await expect(page).toHaveURL(new RegExp(`/checkout/hotel/${id}/done$`), { timeout: 90_000 });
  const det = (await (await page.request.get(`/api/hotel-bookings/${id}`)).json()) as { reference: string; rooms: { roomNumber: string }[] };
  expect(det.rooms.map((x) => x.roomNumber).sort()).toEqual([a.roomNumber, b.roomNumber].sort());
  await page.goto(`/bookings/hotels/${id}`);
  await expect(page.getByRole("main")).toContainText(a.roomNumber);
  await expect(page.getByRole("main")).toContainText(b.roomNumber);
  ev.note(`one reservation ${det.reference} with rooms ${a.roomNumber} and ${b.roomNumber}`);
});

test("A-D12 adults and children per room; over the maximum or no adult refused", async ({ page, ev }) => {
  await loginMain(page);
  const r = await makeRoom(page.request, 80, 2, { maxOccupancy: 3 });
  await page.goto(hotelBookUrl(r));
  const g = page.getByRole("group", { name: `Room ${r.roomNumber}` });
  await g.getByRole("button", { name: "More adults" }).click();
  await g.getByRole("button", { name: "More children" }).click();
  await g.getByLabel("Child 1 age").fill("6");
  await expect(g.getByRole("button", { name: "More children" })).toBeDisabled();
  ev.note(`2 adults + 1 child in a room for 3: "More children" is disabled; "More adults" is ${(await g.getByRole("button", { name: "More adults" }).isDisabled()) ? "disabled" : "still enabled"}`);
  if (await g.getByRole("button", { name: "More adults" }).isEnabled()) {
    await g.getByRole("button", { name: "More adults" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    const roomErr = g.getByRole("alert");
    await expect(roomErr).toBeVisible();
    ev.note(`3 adults + 1 child, Continue -> refused under the room: "${(await roomErr.innerText()).trim()}"`);
    await g.getByRole("button", { name: "Fewer adults" }).click();
  }
  const over = await page.request.post("/api/hotel-bookings", { data: { hotelId: r.hotelId, checkIn: r.checkIn, checkOut: r.checkOut, rooms: [{ roomId: r.roomId, adults: 3, childrenAges: [5] }] } });
  // no adult
  await g.getByRole("button", { name: "Fewer adults" }).click();
  await g.getByRole("button", { name: "Fewer adults" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "At least one adult is required." })).toBeVisible();
  ev.note(`max 3: steppers stop at 2 adults + 1 child; API with 4 guests -> ${over.status()}; 0 adults -> "At least one adult is required."`);
  expect(over.status()).toBe(400);
});

test("A-D13 child age must be 0 to 17; 18 or empty refused", async ({ page, ev }) => {
  await loginMain(page);
  const r = await makeRoom(page.request, 81);
  await page.goto(hotelBookUrl(r));
  const g = page.getByRole("group", { name: `Room ${r.roomNumber}` });
  await g.getByRole("button", { name: "More children" }).click();
  for (const age of ["18", ""]) {
    await g.getByLabel("Child 1 age").fill(age);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(g.getByText(/Enter an age from 0 to 17\.|Enter the age/)).toBeVisible();
  }
  ev.note(`18 and empty: "${(await g.getByText(/Enter an age|Enter the age/).first().innerText()).trim()}"`);
});

test("A-D14 total = nights x room price, added over all rooms", async ({ page, ev }) => {
  await loginMain(page);
  const a = await makeRoom(page.request, 83, 3, { price: 9100 }), b = await makeRoom(page.request, 83, 3, { price: 12500 });
  await page.goto(hotelBookUrl(a, [a.roomId, b.roomId]));
  await page.getByRole("button", { name: "Continue" }).click();
  const total = 3 * 9100 + 3 * 12500;
  await expect(page.getByRole("main")).toContainText(money(total));
  ev.note(`3 nights x ($91 + $125) = ${money(total)} shown in the summary`);
});

test("A-D15 before paying: hotel cancellation policy and check-in/out times, must be accepted", async ({ page, ev }) => {
  await loginMain(page);
  const r = await makeRoom(page.request, 85);
  await bookToPayment(page, [r]);
  const main = page.getByRole("main");
  await expect(main).toContainText(/Check-in from \d{2}:\d{2}/);
  await expect(main).toContainText(/14 days before check-in: 100% refund|refund/i);
  await expect(page.getByRole("checkbox", { name: ACCEPT })).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);
  ev.note("policy + check-in/out times shown; Pay hidden until the box is ticked");
});

test("A-D16 a timer shows the rooms are held for 10 minutes", async ({ page, ev }) => {
  await loginMain(page);
  const r = await makeRoom(page.request, 86);
  await bookToPayment(page, [r]);
  const t = page.getByText(/\b(9|10):\d{2}\b/).first();
  await expect(t).toBeVisible();
  await expect(page.getByRole("main")).toContainText(/held/i);
  ev.note(`timer "${(await t.innerText()).replace(/\s+/g, " ")}"`);
});

test("A-D17 a notification about the hotel booking appears in the bell", async ({ page, ev }) => {
  await loginMain(page);
  const r = await makeRoom(page.request, 87);
  const b = await paidStay(page.request, [r]);
  await page.goto("/home");
  await page.getByRole("button", { name: /^Notifications/ }).click();
  const panel = page.getByRole("dialog").or(page.getByRole("menu")).first();
  await expect(panel).toContainText(b.reference!);
  ev.note(`bell lists reservation ${b.reference}`);
});

test("A-D19 another user's request with a held room plus a free room is refused as a whole", async ({ page, browser, baseURL, ev }) => {
  await loginMain(page);
  const a = await makeRoom(page.request, 88), b = await makeRoom(page.request, 88);
  const mine = await holdRooms(page.request, [a]);
  expect(mine.status()).toBe(201);
  const ctx = await browser.newContext({ baseURL });
  const other = await ctx.newPage();
  await loginTraveler1(other);
  ev.use(other);
  await other.goto(hotelBookUrl(a, [a.roomId, b.roomId]));
  await other.waitForLoadState("networkidle");
  const cont = other.getByRole("button", { name: "Continue" });
  let msg: string;
  if (await cont.isVisible().catch(() => false)) {
    await cont.click();
    await other.getByRole("button", { name: "Proceed to payment" }).click();
    const alert = other.getByRole("alert").and(other.locator(":not(#__next-route-announcer__)")).first();
    await expect(alert).toBeVisible();
    msg = (await alert.innerText()).replace(/\s+/g, " ");
  } else {
    // the booking page already refuses the pair before any form is shown
    msg = "booking page shows: " + (await other.getByRole("main").innerText()).replace(/\s+/g, " ").slice(0, 200);
    const api = await other.request.post("/api/hotel-bookings", { data: { hotelId: a.hotelId, checkIn: a.checkIn, checkOut: a.checkOut, rooms: [a, b].map((r) => ({ roomId: r.roomId, adults: 1, childrenAges: [] })) } });
    msg += ` ; the same request through the API: ${api.status()} ${((await api.json()) as { message?: string }).message ?? ""}`;
    expect(api.ok()).toBe(false);
  }
  const avail = (await (await other.request.get(`/api/hotels/${b.hotelId}/rooms/available?checkIn=${b.checkIn}&checkOut=${b.checkOut}&page=1`)).json()) as { items: { id: string }[]; totalPages: number };
  let free = avail.items.some((x) => x.id === b.roomId);
  for (let p = 2; !free && p <= avail.totalPages; p++) free = ((await (await other.request.get(`/api/hotels/${b.hotelId}/rooms/available?checkIn=${b.checkIn}&checkOut=${b.checkOut}&page=${p}`)).json()) as { items: { id: string }[] }).items.some((x) => x.id === b.roomId);
  ev.note(`demo.traveler1 (separate browser) asked for ${a.roomNumber} (held by Tester A) + ${b.roomNumber}: "${msg}"; ${b.roomNumber} still free: ${free}`);
  expect(free).toBe(true);
});

test("A-D20 My bookings shows the reservation; details show rooms, dates, price, status", async ({ page, ev }) => {
  await loginMain(page);
  const r = await makeRoom(page.request, 89);
  const b = await paidStay(page.request, [r]);
  await page.goto("/bookings?type=hotels&tab=upcoming");
  await expect(page.getByRole("main")).toContainText(b.reference!);
  await page.goto(`/bookings/hotels/${b.id}`);
  const main = page.getByRole("main");
  await expect(main).toContainText(r.roomNumber);
  await expect(main).toContainText(money(b.totalAmount));
  await expect(main.getByText("Confirmed", { exact: true }).first()).toBeVisible();
  ev.note(`${b.reference}: listed; details show room ${r.roomNumber}, ${r.checkIn}..${r.checkOut}, ${money(b.totalAmount)}, Confirmed`);
});

test("A-D21 hotel reservations grouped Upcoming/Past/Cancelled; rows show ref, hotel, rooms, dates, guests, total, status", async ({ page, ev }) => {
  await loginMain(page);
  await page.goto("/bookings?type=hotels&tab=upcoming");
  for (const t of ["Upcoming", "Past", "Cancelled"]) await expect(page.getByRole("main").getByRole("link", { name: t, exact: true }).or(page.getByRole("tab", { name: t })).first()).toBeVisible();
  const r = await makeRoom(page.request, 59, 2);
  const b = await paidStay(page.request, [r]);
  let n = 1;
  for (let p = 1; p < 20; p++) {
    const j = (await (await page.request.get(`/api/hotel-bookings?group=upcoming&page=${p}`)).json()) as { items: { id: string }[]; totalPages: number };
    if (j.items.some((x) => x.id === b.id)) { n = p; break; }
    if (p >= j.totalPages) break;
  }
  await page.goto(`/bookings?type=hotels&tab=upcoming&page=${n}`);
  const card = page.getByRole("main").getByText(b.reference!).first().locator("xpath=ancestor::*[contains(@class,'rounded')][1]");
  await card.scrollIntoViewIfNeeded();
  const txt = (await card.innerText()).replace(/\s+/g, " ");
  ev.note(`card: "${txt}"`);
  await expect(card).toContainText(b.reference!);
  await expect(card).toContainText("Demo Hotel Cairo");
  await expect(card).toContainText(/room/i);
  await expect(card).toContainText(/\d{1,2} \w{3}/);
  await expect(card).toContainText(/guest|adult/i);
  await expect(card).toContainText(/\$/);
  await expect(card).toContainText("Confirmed");
  void cairoHotelId;
});
