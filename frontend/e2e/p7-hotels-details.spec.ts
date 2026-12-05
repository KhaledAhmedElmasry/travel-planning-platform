// Phase 7 browser pass, area hotels: hotel page (/hotels/[id]) and state changes that show on it. Sources:
// Requirements UPDATED.xlsx HTL-02, HTL-05, HTL-06, HTL-10, HTL-24, ACC-15, GEN-16 (quoted in
// .claude/notes/full-audit/01a-mandatory-1.md / -2.md; Q26 in 01-questions.md). Scenario ids: 07-browser/hotels.md.
// Tests that change data use hotels created by the test itself (Frankfurt, deactivated at the end), desktop only;
// the only shared record touched is one demo review of Demo Hotel Cairo (HT-30), hidden and unhidden again.
import { expect, test, type Page } from "@playwright/test";
import { loginAsAdmin, loginAsDemo } from "./support/login";
import { adminApi, createHotel, day, deactivate, demoStay, guestApi, png } from "./support/p7-hotels";

const SKIP = "creates or changes shared data: desktop project only";
const SINGLE = { roomNumber: "A1", type: "Single", beds: 1, maxOccupancy: 1, pricePerNight: 9100 };
const DOUBLE = { roomNumber: "B1", type: "Double", beds: 2, maxOccupancy: 2, pricePerNight: 12100 };
const roomLabel = (r: { roomNumber: string; type: string }) => `Room ${r.roomNumber} · ${r.type}`;
const base = (info: { project: { use: { baseURL?: string } } }) => info.project.use.baseURL ?? "http://localhost:3001";

// source: HTL-02 (public profile); Q-p7-ht-2: no source forbids a moderator of another hotel from opening a public page
test("HT-13 a hotel moderator can open another hotel's public page", async ({ page }) => {
  await loginAsDemo(page, "demo.hotel.cairo@yallaway.local");
  const tokyo = (await (await page.request.get(`/api/hotels/search?city=tokyo&checkIn=${day(10)}&checkOut=${day(12)}&guests=1`)).json()) as { items: { id: string; name: string }[] };
  const res = await page.goto(`/hotels/${tokyo.items[0].id}`);
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: tokyo.items[0].name })).toBeVisible();
});

// source: GEN-16 "loading, success, and error states"; Q-G26-2 / F-fe-hotels-8 (explicit Phase 7 check). On a slow network
// the click on a result must show some loading feedback while the hotel page renders on the server. EXPECTED FAILURE
// (suspected bug F-fe-hotels-8): there is no loading.tsx or pending indicator for /hotels/[id] (app/hotels/(search)/loading.tsx
// is only for the list). The test records what it saw as an annotation.
test("HT-22 a click on a hotel result shows loading feedback on a slow network", async ({ page, context }) => {
  await page.goto(`/hotels?city=riyadh&checkIn=${day(10)}&checkOut=${day(12)}&guests=1&rooms=1`);
  const card = page.getByRole("region", { name: "Hotel search results" }).getByRole("article").first();
  await expect(card).toBeVisible();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 3000, downloadThroughput: (50 * 1024) / 8, uploadThroughput: (50 * 1024) / 8 });
  await card.getByRole("link").click();
  const feedback = page.locator('[role="progressbar"], [aria-busy="true"], [data-slot="skeleton"], main [role="status"], [data-loading="true"]').first();
  await expect(page).toHaveURL(/\/hotels\?/); // the navigation is still pending
  try {
    await expect(feedback).toBeVisible({ timeout: 2500 });
    test.info().annotations.push({ type: "HT-22 observation", description: "loading feedback shown" });
  } catch (error) {
    test.info().annotations.push({ type: "HT-22 observation", description: "no loading feedback while the hotel page loaded" });
    throw error;
  } finally {
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  }
});

// source: GEN-16 "responsive across desktop, tablet, and mobile screen sizes"; MASTER.md breakpoints 375/768/1440;
// filters in a panel on small screens (Filters button), beside the results from 1024 px
test("HT-23 search results, hotel page with rooms and the booking page fit 375, 768 and 1440 px", async ({ page }) => {
  test.setTimeout(90_000);
  const stay = await demoStay(page.request, "tokyo", "Demo Hotel Tokyo", 48);
  await loginAsDemo(page, "demo.traveler3@yallaway.local");
  const paths = [
    `/hotels?city=tokyo&checkIn=${stay.checkIn}&checkOut=${stay.checkOut}&guests=1&rooms=1`,
    `/hotels/${stay.hotelId}?checkIn=${stay.checkIn}&checkOut=${stay.checkOut}`,
    `/hotels/${stay.hotelId}/book?checkIn=${stay.checkIn}&checkOut=${stay.checkOut}&roomIds=${stay.rooms[0].id}`,
  ];
  for (const width of [375, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of paths) {
      await page.goto(path);
      await expect(page.getByRole("main")).toBeVisible();
      await page.waitForTimeout(800);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path} at ${width}`).toBeLessThanOrEqual(0);
    }
    await page.goto(paths[0]);
    await expect(page.getByRole("region", { name: "Hotel search results" })).toBeVisible();
    if (width < 1024) await expect(page.getByRole("button", { name: "Filters" })).toBeVisible();
    else await expect(page.getByRole("form", { name: "Filters" }).first()).toBeVisible();
  }
});

// source: HTL-24 "average rating, number of ratings and reviews newest first, 10 per page (GEN-05)". Demo Hotel Cairo has
// only 2 reviews, so the second page cannot be reached from the UI (BLOCKED: a review needs a Completed stay and the
// booking API refuses past dates); the page size and the order are checked on the API and the screen.
test("HT-26 the reviews come newest first with the page size 10", async ({ page }) => {
  const stay = await demoStay(page.request, "cairo", "Demo Hotel Cairo", 8);
  const reviews = (await (await page.request.get(`/api/hotels/${stay.hotelId}/reviews?page=1`)).json()) as { items: { createdAt?: string; author: { name: string } }[]; pageSize: number; ratingCount: number };
  expect(reviews.pageSize).toBe(10);
  const stamps = reviews.items.map((r) => r.createdAt).filter(Boolean) as string[];
  expect(stamps).toEqual([...stamps].sort().reverse());
  await page.goto(`/hotels/${stay.hotelId}`);
  const cards = page.locator('section[aria-labelledby="hotel-reviews"] article');
  await expect(cards).toHaveCount(Math.min(10, reviews.items.length));
  await expect(cards.first()).toContainText(reviews.items[0].author.name);
});

// source: ACC-15 "A deactivated hotel ... is hidden from search and cannot be booked" (openapi PATCH
// /api/admin/providers/hotel/{id}/deactivate); status codes not in source (Q0)
test("HT-28 a deactivated hotel is hidden from search and cannot be booked", async ({ page, playwright, isMobile }, info) => {
  test.skip(isMobile, SKIP);
  test.setTimeout(120_000);
  const admin = await adminApi(playwright, base(info));
  const hotel = await createHotel(playwright, base(info), admin, { tag: "deact", cityId: "frankfurt", countryCode: "DE", rooms: [SINGLE] });
  const traveler = await guestApi(playwright, base(info));
  try {
    const qs = `city=frankfurt&checkIn=${day(30)}&checkOut=${day(32)}&guests=1`;
    const listed = async () => ((await (await page.request.get(`/api/hotels/search?${qs}&sortBy=price&sortOrder=desc`)).json()) as { items: { id: string }[] }).items.some((h) => h.id === hotel.id);
    expect(await listed()).toBe(true);
    await deactivate(admin, hotel.id);
    expect(await listed()).toBe(false);
    await page.goto(`/hotels?${qs}&sortBy=price&sortOrder=desc`);
    await expect(page.getByRole("region", { name: "Hotel search results" })).toBeVisible();
    await expect(page.getByRole("article").filter({ hasText: hotel.name })).toHaveCount(0);
    await loginAsDemo({ request: traveler } as unknown as Page, "demo.traveler3@yallaway.local");
    const hold = await traveler.post("/api/hotel-bookings", { data: { hotelId: hotel.id, checkIn: day(30), checkOut: day(32), rooms: [{ roomId: hotel.rooms[0].id, adults: 1, childrenAges: [] }] } });
    expect(hold.status(), "hold on a deactivated hotel").toBeGreaterThanOrEqual(400);
    expect(hold.status()).toBeLessThan(500);
  } finally {
    await deactivate(admin, hotel.id);
    await Promise.all([admin.dispose(), traveler.dispose()]);
  }
});

// source: HTL-05 "remove ... bookable dates" / HTL-06 "deactivate a room, block dates" -> not listed for those dates
// (HTL-11 "rooms ... blocked, deactivated ... are not free"; HTL-15 lists the free rooms)
test("HT-29 a deactivated room and blocked dates disappear from the hotel page and the search", async ({ page, playwright, isMobile }, info) => {
  test.skip(isMobile, SKIP);
  test.setTimeout(120_000);
  const admin = await adminApi(playwright, base(info));
  const hotel = await createHotel(playwright, base(info), admin, { tag: "rooms", cityId: "frankfurt", countryCode: "DE", rooms: [SINGLE, DOUBLE] });
  const [a, b] = hotel.rooms;
  const [checkIn, checkOut] = [day(20), day(22)];
  const free = async () => ((await (await page.request.get(`/api/hotels/${hotel.id}/rooms/available?checkIn=${checkIn}&checkOut=${checkOut}&page=1`)).json()) as { items: { roomNumber: string }[] }).items.map((r) => r.roomNumber);
  const inSearch = async () => ((await (await page.request.get(`/api/hotels/search?city=frankfurt&checkIn=${checkIn}&checkOut=${checkOut}&guests=1&sortBy=price&sortOrder=desc`)).json()) as { items: { id: string }[] }).items.some((h) => h.id === hotel.id);
  try {
    expect((await free()).sort()).toEqual(["A1", "B1"]);
    await page.goto(`/hotels/${hotel.id}?checkIn=${checkIn}&checkOut=${checkOut}`);
    await expect(page.getByLabel(roomLabel(SINGLE))).toBeVisible();
    await expect(page.getByLabel(roomLabel(DOUBLE))).toBeVisible();

    expect((await hotel.mod.patch(`/api/hotels/${hotel.id}/rooms/${a.id}`, { data: { active: false } })).status()).toBe(200);
    expect(await free()).toEqual(["B1"]);
    await page.reload();
    await expect(page.getByLabel(roomLabel(DOUBLE))).toBeVisible();
    await expect(page.getByLabel(roomLabel(SINGLE))).toHaveCount(0);

    const block = await hotel.mod.patch(`/api/hotels/${hotel.id}/rooms/${b.id}/availability`, { data: { action: "block", from: checkIn, to: day(21) } });
    expect(block.status(), "block dates").toBe(200);
    expect(await free()).toEqual([]);
    expect(await inSearch()).toBe(false);
    await page.reload();
    await expect(page.getByLabel(roomLabel(DOUBLE))).toHaveCount(0);

    const unblock = await hotel.mod.patch(`/api/hotels/${hotel.id}/rooms/${b.id}/availability`, { data: { action: "unblock", from: checkIn, to: day(21) } });
    expect(unblock.status(), "unblock dates").toBe(200);
    expect(await free()).toEqual(["B1"]);
    expect(await inSearch()).toBe(true);
  } finally {
    await deactivate(admin, hotel.id);
    await admin.dispose();
  }
});

// source: Q26 (01-questions.md) "hidden reviews are excluded from the average"; HTL-24; openapi PATCH /api/admin/content/{type}/{id}/hide.
// SHARED DATA: hides one demo review of Demo Hotel Cairo for a few seconds and unhides it; run this test alone
// (--grep HT-30) if hotel-details.spec.ts shows the Cairo reviews in the same run.
test("HT-30 a hidden review leaves the average and the count, and comes back when unhidden", async ({ page, playwright, isMobile }, info) => {
  test.skip(isMobile, SKIP);
  const stay = await demoStay(page.request, "cairo", "Demo Hotel Cairo", 8);
  // GEN-10: admins still see hidden reviews, so the list is read as a guest (own context, no cookies).
  const guest = await playwright.request.newContext({ baseURL: base(info) });
  const read = async () => (await (await guest.get(`/api/hotels/${stay.hotelId}/reviews?page=1`)).json()) as { items: { id: string; rating: number }[]; averageRating: number; ratingCount: number };
  const before = await read();
  expect(before.ratingCount).toBeGreaterThanOrEqual(2);
  const target = before.items[0];
  await loginAsAdmin(page);
  let hidden = false;
  try {
    expect((await page.request.patch(`/api/admin/content/review/${target.id}/hide`, { data: { reason: "Phase 7 audit" } })).status()).toBe(200);
    hidden = true;
    const during = await read();
    expect(during.ratingCount).toBe(before.ratingCount - 1);
    expect(during.items.some((r) => r.id === target.id)).toBe(false);
    const rest = before.items.filter((r) => r.id !== target.id).map((r) => r.rating);
    expect(during.averageRating).toBeCloseTo(rest.reduce((s, n) => s + n, 0) / rest.length, 1);
    await page.goto(`/hotels/${stay.hotelId}`);
    await expect(page.locator('section[aria-labelledby="hotel-reviews"]')).toContainText(`${during.averageRating.toFixed(1)} average from ${during.ratingCount} rating`);
  } finally {
    if (hidden) await page.request.patch(`/api/admin/content/review/${target.id}/unhide`);
  }
  const after = await read();
  expect(after.ratingCount).toBe(before.ratingCount);
  expect(after.averageRating).toBeCloseTo(before.averageRating, 5);
  await guest.dispose();
});

// source: HTL-02 "photos" (up to 5 per hotel, GEN-08): every photo of a hotel with 5 photos can be reached
test("HT-31 a hotel with 5 photos shows all 5", async ({ page, playwright, isMobile }, info) => {
  test.skip(isMobile, SKIP);
  test.setTimeout(120_000);
  const admin = await adminApi(playwright, base(info));
  const hotel = await createHotel(playwright, base(info), admin, { tag: "photos", cityId: "frankfurt", countryCode: "DE", rooms: [SINGLE] });
  try {
    for (let n = 1; n <= 5; n++) expect((await hotel.mod.patch(`/api/hotels/${hotel.id}`, { multipart: { photos: png(n) } })).status(), `photo ${n}`).toBe(200);
    const api = (await (await page.request.get(`/api/hotels/${hotel.id}`)).json()) as { photos: { url: string }[] };
    expect(api.photos).toHaveLength(5);
    await page.goto(`/hotels/${hotel.id}`);
    await expect(page.getByRole("img", { name: new RegExp(`^${hotel.name} photo \\d$`) })).toHaveCount(5);
    for (let n = 1; n <= 5; n++) await expect(page.getByRole("img", { name: `${hotel.name} photo ${n}` })).toBeAttached();
  } finally {
    await deactivate(admin, hotel.id);
    await admin.dispose();
  }
});

// source: HTL-02 "cancellation policy" + HTL-10 (tiers); with no tier the policy is "no refund" (FLT-09 rule, 0% if none
// applies); F-fe-hotels-4: the page must say something explicit
test("HT-32 a hotel without cancellation tiers says so on its page", async ({ page, playwright, isMobile }, info) => {
  test.skip(isMobile, SKIP);
  test.setTimeout(120_000);
  const admin = await adminApi(playwright, base(info));
  const hotel = await createHotel(playwright, base(info), admin, { tag: "notiers", cityId: "frankfurt", countryCode: "DE", rooms: [SINGLE] });
  try {
    const api = (await (await page.request.get(`/api/hotels/${hotel.id}`)).json()) as { cancellationTiers: unknown[] };
    expect(api.cancellationTiers).toEqual([]);
    await page.goto(`/hotels/${hotel.id}`);
    await expect(page.getByRole("heading", { level: 3, name: "Cancellation policy" })).toBeVisible();
    await expect(page.getByText("No refund on cancellation.")).toBeVisible();
  } finally {
    await deactivate(admin, hotel.id);
    await admin.dispose();
  }
});
