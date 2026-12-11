// Phase 7 browser pass, area hotels: starting a booking (/hotels/[id]/book) and the hold. Sources: Requirements UPDATED.xlsx
// HTL-16, HTL-18, HTL-09, ACC-10, ACC-15, PAY-01 (quoted in .claude/notes/full-audit/01a-mandatory-1.md); 01d section 4
// (only a Registered User books). Scenario ids: 07-browser/hotels.md.
// Holds are made on Demo Hotel Tokyo (no other spec uses it) with demo.traveler3 and demo.traveler2, each test in its own
// date window so the tests never meet on a room: HT-17 from day 4, HT-19 from day 16, HT-24 from day 28, HT-25 from day 40;
// read-only tests use day 48. Holds expire by themselves after 10 minutes. Mutating tests run in the desktop project only.
import { expect, test, type Page } from "@playwright/test";
import { demoPassword, loginAsAdmin, loginAsDemo } from "./support/login";
import { fillTestCard } from "./support/bookings";
import { adminApi, createHotel, day, deactivate, demoStay, guestApi, holdBody } from "./support/p7-hotels";

const SKIP = "holds rooms on shared demo data: desktop project only";
const T3 = "demo.traveler3@yallaway.local";
const T2 = "demo.traveler2@yallaway.local";
const bookUrl = (s: { hotelId: string; checkIn: string; checkOut: string }, roomIds: string[]) => `/hotels/${s.hotelId}/book?checkIn=${s.checkIn}&checkOut=${s.checkOut}&roomIds=${roomIds.join(",")}`;
const base = (info: { project: { use: { baseURL?: string } } }) => info.project.use.baseURL ?? "http://localhost:3001";
const asPage = (request: unknown) => ({ request }) as unknown as Page;

// source: HTL-18 "held for 10 minutes ... if the payment does not succeed within the hold, the reservation becomes expired
// and the rooms are released" (openapi POST /api/hotel-bookings), PAY-01 payment only inside the hold. The browser clock is
// moved 11 minutes ahead (page.clock) so the screen shows the expired state; the backend side (status expired, rooms free
// again) needs the real 10 minutes: BLOCKED, see results-hotels.md.
test("HT-17 an expired hold shows the expired state with no way to accept or pay", async ({ page, isMobile }) => {
  test.skip(isMobile, SKIP);
  await loginAsDemo(page, T3);
  const stay = await demoStay(page.request, "tokyo", "Demo Hotel Tokyo", 4);
  const held = await page.request.post("/api/hotel-bookings", { data: holdBody(stay, [stay.rooms[0]]) });
  expect(held.status()).toBe(201);
  const booking = (await held.json()) as { id: string; status: string; holdExpiresAt: string };
  expect(booking.status).toBe("pending_payment");
  await page.clock.install({ time: new Date(Date.now() + 11 * 60_000) });
  await page.goto(`/checkout/hotel/${booking.id}`);
  await expect(page.getByText("Your hold has expired, so this booking can no longer be paid.")).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Search again" })).toHaveAttribute("href", "/hotels");
});

// source: ACC-10 "a guest who tries a restricted action is asked to log in and returns to it afterwards" (HTL-16 actor
// Registered User). Not in source (Q0): the login route names. The same rooms are on the page after logging in.
test("HT-18 a guest is sent to log in and comes back to the booking page with the same rooms", async ({ page }) => {
  const stay = await demoStay(page.request, "tokyo", "Demo Hotel Tokyo", 48, 2);
  const target = bookUrl(stay, [stay.rooms[0].id, stay.rooms[1].id]);
  await page.goto(target);
  await expect(page).toHaveURL(/\/login\?/);
  await page.getByLabel("Email").fill(T3);
  await page.getByLabel("Password", { exact: false }).first().fill(demoPassword());
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(new RegExp(`/hotels/${stay.hotelId}/book`), { timeout: 20_000 });
  expect(decodeURIComponent(page.url())).toContain(`roomIds=${stay.rooms[0].id},${stay.rooms[1].id}`);
  await expect(page.getByRole("group", { name: `Room ${stay.rooms[0].roomNumber}` })).toBeVisible();
  await expect(page.getByRole("group", { name: `Room ${stay.rooms[1].roomNumber}` })).toBeVisible();
});

// source: HTL-16 several rooms in one reservation; HTL-18 "held together for 10 minutes as one pending_payment reservation"
// (openapi POST /api/hotel-bookings); HTL-09 times shown in the summary
test("HT-19 two rooms go through Guests and Summary and are held as one pending reservation for 10 minutes", async ({ page, isMobile }) => {
  test.skip(isMobile, SKIP);
  await loginAsDemo(page, T3);
  const stay = await demoStay(page.request, "tokyo", "Demo Hotel Tokyo", 16, 2);
  const [a, b] = stay.rooms;
  await page.goto(bookUrl(stay, [a.id, b.id]));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator('li[aria-current="step"]')).toContainText("Summary");
  await expect(page.getByText(/Check-in from \d{2}:\d{2}; check-out by \d{2}:\d{2}\./)).toBeVisible();
  const before = Date.now();
  const hold = page.waitForResponse((r) => r.url().endsWith("/api/hotel-bookings") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Proceed to payment" }).click();
  const created = await hold;
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const api = (await (await page.request.get(`/api/hotel-bookings/${id}`)).json()) as { status: string; holdExpiresAt: string; rooms: { roomNumber: string }[] };
  expect(api.status).toBe("pending_payment");
  expect(api.rooms.map((r) => r.roomNumber).sort()).toEqual([a.roomNumber, b.roomNumber].sort());
  const left = new Date(api.holdExpiresAt).getTime() - before;
  expect(left).toBeGreaterThan(9 * 60_000);
  expect(left).toBeLessThan(10.5 * 60_000);
  await expect(page.getByRole("checkbox")).toBeVisible();
});

// source: HTL-16 "at least one adult", "no room's guests may exceed its maximum occupancy", children ages 0-17 (openapi POST
// /api/hotel-bookings 400). The form prevents too many guests (steppers stop at the maximum) and shows field messages;
// the API refuses the rest, and nothing is held. Message texts and the 400 code: not in source (Q0).
test("HT-20 the guest rules show field errors in the form and the API refuses them without holding anything", async ({ page }) => {
  await loginAsDemo(page, T3);
  const stay = await demoStay(page.request, "tokyo", "Demo Hotel Tokyo", 48, 3);
  const room = (n: string) => stay.rooms.find((r) => r.roomNumber === n)!;
  const posts: string[] = [];
  page.on("request", (r) => r.method() === "POST" && r.url().endsWith("/api/hotel-bookings") && posts.push(r.url()));

  // 0 adults (a child only) in the family room
  await page.goto(bookUrl(stay, [room("201").id]));
  const fam = page.getByRole("group", { name: "Room 201" });
  await fam.getByRole("button", { name: "More children" }).click();
  await fam.getByLabel("Child 1 age").fill("5");
  await fam.getByRole("button", { name: "Fewer adults" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "At least one adult is required." })).toBeVisible();
  // child age 18, then -1
  await fam.getByRole("button", { name: "More adults" }).click();
  for (const age of ["18", "-1"]) {
    await fam.getByLabel("Child 1 age").fill(age);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(fam.getByText("Enter an age from 0 to 17.")).toBeVisible();
  }
  // a single room (maximum 1 guest): no way to add a second guest
  await page.goto(bookUrl(stay, [room("101").id]));
  const single = page.getByRole("group", { name: "Room 101" });
  await expect(single.getByRole("button", { name: "More adults" })).toBeDisabled();
  await expect(single.getByRole("button", { name: "More children" })).toBeDisabled();
  expect(posts).toEqual([]);

  // the API refuses the same input and holds nothing
  const send = async (adults: number, childrenAges: number[], n = "101") => (await page.request.post("/api/hotel-bookings", { data: { ...holdBody(stay, [room(n)], adults), rooms: [{ roomId: room(n).id, adults, childrenAges }] } })).status();
  expect(await send(2, [])).toBe(400); // above max occupancy 1
  expect(await send(0, [], "102")).toBe(400); // nobody
  expect(await send(0, [5], "201")).toBe(400); // no adult
  expect(await send(1, [18], "201")).toBe(400);
  expect(await send(1, [-1], "201")).toBe(400);
  const free = (await (await page.request.get(`/api/hotels/${stay.hotelId}/rooms/available?checkIn=${stay.checkIn}&checkOut=${stay.checkOut}&page=1`)).json()) as { items: { roomNumber: string }[] };
  expect(free.items.map((r) => r.roomNumber).sort()).toEqual(["101", "102", "201"]);
});

// source: HTL-18 "Concurrent requests can never reserve the same room for the same night" (openapi POST /api/hotel-bookings);
// two users press Proceed to payment for the same room and dates at the same time. 409 is the documented status (Q0).
test("HT-24 two users holding the same room at the same time: exactly one hold succeeds", async ({ browser, playwright, isMobile }, info) => {
  test.skip(isMobile, SKIP);
  test.setTimeout(120_000);
  const url = base(info);
  const open = async (email: string) => {
    const ctx = await browser.newContext({ baseURL: url });
    const page = await ctx.newPage();
    await loginAsDemo(page, email);
    return { ctx, page };
  };
  const [u1, u2] = [await open(T3), await open(T2)];
  const mod = await guestApi(playwright, url);
  try {
    const stay = await demoStay(u1.page.request, "tokyo", "Demo Hotel Tokyo", 28);
    const room = stay.rooms[0];
    for (const { page } of [u1, u2]) {
      await page.goto(bookUrl(stay, [room.id]));
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByRole("button", { name: "Proceed to payment" })).toBeVisible();
    }
    const wait = ({ page }: typeof u1) => page.waitForResponse((r) => r.url().endsWith("/api/hotel-bookings") && r.request().method() === "POST");
    const [r1, r2] = [wait(u1), wait(u2)];
    await Promise.all([u1.page.getByRole("button", { name: "Proceed to payment" }).click(), u2.page.getByRole("button", { name: "Proceed to payment" }).click()]);
    const codes = [(await r1).status(), (await r2).status()];
    expect([...codes].sort()).toEqual([201, 409]);
    const loser = codes[0] === 409 ? u1 : u2;
    await expect(loser.page.getByRole("alert").getByRole("link", { name: "Back to the hotel" })).toBeVisible();
    // the hotel moderator sees one night of the room held (booked, no reference yet)
    await loginAsDemo(asPage(mod), "demo.hotel.tokyo@yallaway.local");
    const view = (await (await mod.get(`/api/hotels/${stay.hotelId}/availability?from=${stay.checkIn}&to=${stay.checkIn}`)).json()) as { items: { id: string; dates: { status: string }[] }[] };
    expect(view.items.find((r) => r.id === room.id)!.dates[0].status).toBe("booked");
  } finally {
    await mod.dispose();
    await Promise.all([u1.ctx.close(), u2.ctx.close()]);
  }
});

// source: HTL-18 "If any room overlaps ... the whole request is rejected and nothing is held"; the user opens the booking
// page for rooms A and B (both free), another user takes B, then the first presses Proceed to payment
test("HT-25 a hold with one room just taken is rejected as a whole and the free room stays free", async ({ page, playwright, isMobile }, info) => {
  test.skip(isMobile, SKIP);
  test.setTimeout(120_000);
  await loginAsDemo(page, T3);
  const stay = await demoStay(page.request, "tokyo", "Demo Hotel Tokyo", 40, 2);
  const [a, b] = stay.rooms;
  await page.goto(bookUrl(stay, [a.id, b.id]));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("button", { name: "Proceed to payment" })).toBeVisible();
  const rival = await guestApi(playwright, base(info));
  try {
    await loginAsDemo(asPage(rival), T2);
    expect((await rival.post("/api/hotel-bookings", { data: holdBody(stay, [b]) })).status()).toBe(201);
    const hold = page.waitForResponse((r) => r.url().endsWith("/api/hotel-bookings") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Proceed to payment" }).click();
    expect((await hold).status()).toBe(409);
    await expect(page.getByRole("alert").getByRole("link", { name: "Back to the hotel" })).toBeVisible();
    const free = (await (await page.request.get(`/api/hotels/${stay.hotelId}/rooms/available?checkIn=${stay.checkIn}&checkOut=${stay.checkOut}&page=1`)).json()) as { items: { id: string }[] };
    expect(free.items.map((r) => r.id)).toContain(a.id);
    expect(free.items.map((r) => r.id)).not.toContain(b.id);
  } finally {
    await rival.dispose();
  }
});

// source: 01d section 4 (only a Registered User books) + ACC-11 (403 for a role without access); /forbidden is the app's page
// for it. Status code 403 for the API: openapi POST /api/hotel-bookings ("registered users (role user)").
for (const [role, email] of [["admin", ""], ["airline moderator", "demo.airline@yallaway.local"], ["hotel moderator", "demo.hotel.cairo@yallaway.local"]] as const) {
  test(`HT-34 a ${role} opening the booking page is sent to /forbidden and cannot hold rooms`, async ({ page }) => {
    const stay = await demoStay(page.request, "tokyo", "Demo Hotel Tokyo", 48);
    if (email) await loginAsDemo(page, email);
    else await loginAsAdmin(page);
    await page.goto(bookUrl(stay, [stay.rooms[0].id]));
    await expect(page).toHaveURL(/\/forbidden/);
    expect((await page.request.post("/api/hotel-bookings", { data: holdBody(stay, [stay.rooms[0]]) })).status()).toBe(403);
  });
}

// source: ACC-15 "its existing Confirmed bookings remain valid" after the hotel is deactivated; PAY-01 pay with the Stripe test
// card, confirmed by the webhook (stripe listen must run). Own hotel and a cancelled booking at the end.
test("HT-28 a Confirmed stay stays valid after its hotel is deactivated", async ({ page, playwright, isMobile }, info) => {
  test.skip(isMobile, SKIP);
  test.setTimeout(240_000);
  const admin = await adminApi(playwright, base(info));
  const hotel = await createHotel(playwright, base(info), admin, { tag: "paid", cityId: "frankfurt", countryCode: "DE", rooms: [{ roomNumber: "P1", type: "Single", beds: 1, maxOccupancy: 1, pricePerNight: 9300 }], policies: true });
  await loginAsDemo(page, T3);
  let bookingId = "";
  try {
    const stay = { hotelId: hotel.id, checkIn: day(35), checkOut: day(37), rooms: [hotel.rooms[0]] };
    const held = await page.request.post("/api/hotel-bookings", { data: holdBody(stay, stay.rooms) });
    expect(held.status()).toBe(201);
    bookingId = ((await held.json()) as { id: string }).id;
    await page.goto(`/checkout/hotel/${bookingId}`);
    await page.getByRole("checkbox", { name: "I have read and accept these policies" }).click();
    await expect(page.locator("#payment-title")).toBeVisible();
    await fillTestCard(page);
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/checkout/hotel/${bookingId}/done$`), { timeout: 90_000 });
    await deactivate(admin, hotel.id);
    const after = (await (await page.request.get(`/api/hotel-bookings/${bookingId}`)).json()) as { status: string };
    expect(after.status).toBe("confirmed");
    await page.goto(`/bookings/hotels/${bookingId}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  } finally {
    if (bookingId) await page.request.post(`/api/hotel-bookings/${bookingId}/cancel`).catch(() => undefined);
    await deactivate(admin, hotel.id);
    await admin.dispose();
  }
});
