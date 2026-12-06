// P-18 Hotel details (/hotels/[id]) against the real backend, read-only (nothing is held or written) except the photo and amenity test, which
// sets a photo and amenities on Demo Hotel New York and removes the photo again.
// Needs the demo data (npm run seed:demo). Dates are looked up first: the demo rooms are open only in their
// availability ranges and other runs may hold rooms, so the dates are scanned instead of fixed.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { loginAsDemo } from "./support/login";

type Room = { id: string; roomNumber: string; type: string; beds: number; maxOccupancy: number; pricePerNight: number; nights: number; totalPrice: number; currency: string };

// The 3 rooms every demo hotel gets (backend/src/database/seed-demo.ts ROOMS).
const SEED_ROOMS: Record<string, Pick<Room, "type" | "beds" | "maxOccupancy" | "pricePerNight">> = {
  "101": { type: "Single", beds: 1, maxOccupancy: 1, pricePerNight: 8000 },
  "102": { type: "Double", beds: 2, maxOccupancy: 2, pricePerNight: 12000 },
  "201": { type: "Family", beds: 3, maxOccupancy: 4, pricePerNight: 20000 },
};

/** Integer cents of the platform currency (PAY-04, openapi) as <Price> shows them (src/lib/format.ts formatCents). */
const money = (cents: number, currency: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(cents / 100);

const day =(offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** Demo Hotel Cairo and the first 2-night stay in the next 120 days with at least `count` free rooms (HTL-15). */
async function freeStay(request: APIRequestContext, count: number) {
  for (let start = 7; start < 120; start += 2) {
    const [checkIn, checkOut] = [day(start), day(start + 2)];
    const search = await request.get(`/api/hotels/search?city=cairo&checkIn=${checkIn}&checkOut=${checkOut}&guests=1`);
    const hotel = ((await search.json()) as { items: { id: string; name: string }[] }).items.find((h) => h.name === "Demo Hotel Cairo");
    if (!hotel) continue;
    const res = await request.get(`/api/hotels/${hotel.id}/rooms/available?checkIn=${checkIn}&checkOut=${checkOut}&page=1`);
    const rooms = ((await res.json()) as { items: Room[] }).items;
    if (rooms.length >= count) return { hotelId: hotel.id, checkIn, checkOut, rooms };
  }
  throw new Error(`Demo Hotel Cairo has no 2-night stay with ${count} free rooms in the next 120 days: run npm run seed:demo`);
}

// source: Excel HTL-15 - with dates, the free rooms of the hotel are listed
test("lists every free room for the dates", async ({ page }) => {
  const { hotelId, checkIn, checkOut, rooms } = await freeStay(page.request, 1);
  await page.goto(`/hotels/${hotelId}?checkIn=${checkIn}&checkOut=${checkOut}`);
  for (const room of rooms.slice(0, 10)) await expect(page.getByLabel(`Room ${room.roomNumber} · ${room.type}`)).toBeVisible();
});

// source: Excel HTL-15 - each free room shows type, beds, maximum occupancy, price per night and total stay price;
// openapi GET /api/hotels/{id}/rooms/available - totalPrice = pricePerNight x nights, in cents (PAY-04);
// values: the demo rooms of seed-demo.ts ROOMS
test("each free room shows type, beds, max occupancy, price per night and total stay price", async ({ page }) => {
  const { hotelId, checkIn, checkOut, rooms } = await freeStay(page.request, 1);
  await page.goto(`/hotels/${hotelId}?checkIn=${checkIn}&checkOut=${checkOut}`);
  await expect(page.getByText(`Rooms for ${checkIn} to ${checkOut}.`)).toBeVisible();
  for (const room of rooms) {
    expect(room).toMatchObject({ ...SEED_ROOMS[room.roomNumber], nights: 2, totalPrice: SEED_ROOMS[room.roomNumber].pricePerNight * 2 });
    const card = page.locator("article").filter({ hasText: `Room ${room.roomNumber} · ${room.type}` });
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
    await expect(card).toContainText(`${plural(room.beds, "bed")} · up to ${plural(room.maxOccupancy, "guest")}`);
    await expect(card).toContainText(`2 nights · ${money(room.pricePerNight, room.currency)} per night`);
    await expect(card).toContainText(`${money(room.totalPrice, room.currency)}${room.currency}Total stay`);
  }
});

// source: team leader 26 Nov (P-18) - several rooms are ticked, "Book selected rooms" opens P-19 with
// /hotels/{id}/book?checkIn=&checkOut=&roomIds=id1,id2 in list order; HTL-16 one or more rooms of one hotel
test("Book selected rooms is disabled until a room is ticked, then opens P-19 with the rooms in list order", async ({ page }) => {
  const { hotelId, checkIn, checkOut, rooms } = await freeStay(page.request, 2);
  await page.goto(`/hotels/${hotelId}?checkIn=${checkIn}&checkOut=${checkOut}`);
  const book = page.getByRole("button", { name: "Book selected rooms" });
  await expect(book).toBeDisabled();
  await page.getByLabel(`Room ${rooms[1].roomNumber} · ${rooms[1].type}`).click();
  await page.getByLabel(`Room ${rooms[0].roomNumber} · ${rooms[0].type}`).click();
  await book.click();
  // A guest is then sent to log in (ACC-10); the P-19 link is kept either way.
  await page.waitForURL(/\/(hotels\/.+\/book|login)/);
  const target = new URL(page.url()).pathname === "/login" ? new URL(page.url()).searchParams.get("returnTo")! : page.url().replace(/^https?:\/\/[^/]+/, "");
  expect(decodeURIComponent(target)).toBe(`/hotels/${hotelId}/book?checkIn=${checkIn}&checkOut=${checkOut}&roomIds=${rooms[0].id},${rooms[1].id}`);
});

// source: Excel GEN-16 - errors are understandable; team leader 26 Nov: a 400 on the dates shows the backend message
test("check-out before check-in shows the backend's message", async ({ page }) => {
  const { hotelId, checkIn, checkOut } = await freeStay(page.request, 1);
  const res = await page.request.get(`/api/hotels/${hotelId}/rooms/available?checkIn=${checkOut}&checkOut=${checkIn}&page=1`);
  expect(res.status()).toBe(400);
  const { message } = (await res.json()) as { message: string };
  await page.goto(`/hotels/${hotelId}?checkIn=${checkOut}&checkOut=${checkIn}`);
  await expect(page.getByRole("alert").filter({ hasText: "We couldn't load the rooms for these dates" })).toContainText(message);
});

// source: Excel HTL-02 - the hotel profile is public; without dates there are no rooms to list (HTL-15 needs dates)
test("without dates the page links to hotel search", async ({ page }) => {
  const { hotelId } = await freeStay(page.request, 1);
  await page.goto(`/hotels/${hotelId}`);
  await expect(page.getByRole("heading", { level: 1, name: "Demo Hotel Cairo" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Search hotels" })).toHaveAttribute("href", "/hotels");
});

// source: Excel HTL-02 - the details page shows the hotel profile, check-in and check-out times (HTL-09), cancellation
// policy (HTL-10) and average rating; openapi GET /api/hotels/{id} 200; Excel GEN-12 + Mock Data cities/countries -
// city "cairo" is Cairo, country EG is Egypt; values: Demo Hotel Cairo in seed-demo.ts (address, description,
// starRating 4, policies 14:00 / 12:00, TIERS)
test("shows the hotel profile, times, cancellation policy and rating", async ({ page }) => {
  const { hotelId } = await freeStay(page.request, 1);
  const hotel = (await (await page.request.get(`/api/hotels/${hotelId}`)).json()) as { averageRating: number; ratingCount: number };
  await page.goto(`/hotels/${hotelId}`);
  await expect(page.getByRole("heading", { level: 1, name: "Demo Hotel Cairo" })).toBeVisible();
  await expect(page.getByText("1 Demo Street · Cairo, Egypt")).toBeVisible();
  await expect(page.getByText("Demo data: a hotel in Cairo for testing the platform.")).toBeVisible();
  await expect(page.getByText("4-star hotel")).toBeVisible();
  await expect(page.getByText("Check-in: 14:00")).toBeVisible();
  await expect(page.getByText("Check-out: 12:00")).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "Cancellation policy" })).toBeVisible();
  for (const tier of ["14 days before check-in: 100% refund", "7 days before check-in: 50% refund", "2 days before check-in: 25% refund"])
    await expect(page.getByText(tier)).toBeVisible();
  await expect(page.getByLabel(`${hotel.averageRating} out of 5 stars`)).toContainText(`${hotel.averageRating.toFixed(1)}(${hotel.ratingCount} ratings)`);
});

// source: Excel HTL-24 - average rating, number of ratings and reviews newest first (openapi GET /api/hotels/{id}/reviews
// lists them in that order); Excel GEN-04 + team leader 26 Nov - an empty list says "No reviews yet"
test("the reviews section shows the rating summary and the reviews in API order, or No reviews yet", async ({ page }) => {
  const { hotelId } = await freeStay(page.request, 1);
  const reviews = (await (await page.request.get(`/api/hotels/${hotelId}/reviews?page=1`)).json()) as {
    items: { author: { name: string } }[];
    averageRating: number;
    ratingCount: number;
  };
  await page.goto(`/hotels/${hotelId}`);
  const section = page.locator('section[aria-labelledby="hotel-reviews"]');
  await expect(section).toContainText(`${reviews.averageRating.toFixed(1)} average from ${reviews.ratingCount} ratings.`);
  // Demo Hotel Cairo has the seeded demo reviews, so the list is always shown here (the empty list is the next test).
  expect(reviews.items.length, "Demo Hotel Cairo needs its demo reviews (npm run seed:demo)").toBeGreaterThan(0);
  await expect(section.getByText("No reviews yet")).toHaveCount(0);
  await expect(section.locator("article")).toContainText(reviews.items.map((r) => r.author.name));
});

/** Demo Hotel New York: no other spec uses it and it has no demo reviews, photos or amenities (seed-demo.ts). */
async function newYorkHotel(page: Page): Promise<{ id: string; name: string }> {
  await loginAsDemo(page, "demo.hotel.new_york@yallaway.local");
  const me = (await (await page.request.get("/api/auth/me")).json()) as { hotelId: string };
  return (await (await page.request.get(`/api/hotels/${me.hotelId}`)).json()) as { id: string; name: string };
}

// source: Excel GEN-04 + team leader 26 Nov - an empty list says "No reviews yet" (HTL-24: the reviews of the hotel);
// the empty state of the P-18 reviews section is checked on a hotel that has no reviews, not inside an `if`
test("a hotel without reviews says No reviews yet in the reviews section", async ({ page }) => {
  const hotel = await newYorkHotel(page);
  const reviews = (await (await page.request.get(`/api/hotels/${hotel.id}/reviews?page=1`)).json()) as { items: unknown[] };
  expect(reviews.items, "Demo Hotel New York must have no reviews").toHaveLength(0);
  await page.goto(`/hotels/${hotel.id}`);
  const section = page.locator('section[aria-labelledby="hotel-reviews"]');
  await expect(section.getByText("No reviews yet")).toBeVisible();
  await expect(section.locator("article")).toHaveCount(0);
});

// source: Excel HTL-02 "a hotel details page showing the hotel profile, photos, amenities, ..."; HTL-01 photos and
// amenities are part of the profile. The photos (a 1x1 PNG, GEN-08: JPG or PNG) and the amenities are set through the
// moderator's API first; the photos are removed again, the amenity list cannot be emptied (the backend reads an empty
// list as "not changed"), so the same two amenities are set on every run.
test("shows the hotel's photos and amenities", async ({ page, isMobile }) => {
  test.skip(isMobile, "adds and removes a photo of one shared demo hotel: runs in the desktop project only");
  const hotel = await newYorkHotel(page);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const photo = (n: number) => ({ name: `e2e-${n}.png`, mimeType: "image/png", buffer: png });
  const update = await page.request.patch(`/api/hotels/${hotel.id}`, {
    multipart: { amenities: "Free Wi-Fi,Rooftop pool", photos: photo(1) },
  });
  expect(update.status(), "set photo and amenities").toBe(200);
  const added = (await (await page.request.get(`/api/hotels/${hotel.id}`)).json()) as { photos: { id: string; url: string }[] };
  try {
    expect(added.photos).toHaveLength(1);
    await page.goto(`/hotels/${hotel.id}`);
    const image = page.getByRole("img", { name: `${hotel.name} photo 1` });
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute("src", added.photos[0].url);
    const amenities = page.getByRole("list", { name: "Amenities", exact: true });
    await expect(amenities.getByRole("listitem")).toHaveText(["Free Wi-Fi", "Rooftop pool"]);
  } finally {
    await page.request.patch(`/api/hotels/${hotel.id}`, { multipart: { removePhotoIds: added.photos.map((p) => p.id).join(",") } });
  }
  const after = (await (await page.request.get(`/api/hotels/${hotel.id}`)).json()) as { photos: unknown[] };
  expect(after.photos).toHaveLength(0);
  await page.goto(`/hotels/${hotel.id}`);
  await expect(page.getByText(`No photos available for ${hotel.name}`)).toBeAttached();
});

// source: Excel HTL-24 - reviews newest first, each with its rating (HTL-23: 1-5) and text; team leader 1 Dec - demo
// reviews of Demo Hotel Cairo from completed stays; values: seed-demo.ts REVIEWS (traveler1 reviewed first, so it is
// listed after traveler2)
test("shows the seeded review cards newest first with author, rating and text", async ({ page }) => {
  const { hotelId } = await freeStay(page.request, 1);
  await page.goto(`/hotels/${hotelId}`);
  const cards = page.locator('section[aria-labelledby="hotel-reviews"] article');
  const two = cards.filter({ hasText: "Demo Traveler Two" });
  const one = cards.filter({ hasText: "Demo Traveler One" });
  await expect(two).toHaveCount(1);
  await expect(one).toHaveCount(1);
  await expect(two.getByRole("img", { name: "Rated 4 out of 5" })).toBeVisible();
  await expect(two).toContainText("Demo review: a good stay, and breakfast could start earlier.");
  await expect(one.getByRole("img", { name: "Rated 5 out of 5" })).toBeVisible();
  await expect(one).toContainText("Demo review: quiet rooms and a friendly front desk.");
  const authors = await cards.allTextContents();
  const at = (name: string) => authors.findIndex((text) => text.includes(name));
  expect(at("Demo Traveler Two")).toBeLessThan(at("Demo Traveler One"));
});

// source: Excel ACC-11 - unknown resources are rejected with 404; openapi GET /api/hotels/{id} 404 "Hotel not found";
// the id is the openapi example id, which no seeded hotel has. Team leader 1 Dec: a real HTTP 404, not a streamed 200
// (Next.js 16 docs, loading.js "Status codes": notFound() before streaming starts returns 404, with the noindex tag).
test("an unknown hotel id answers 404 with the not-found page", async ({ page }) => {
  const id = "665f1c2a9b1e8a00123400a1";
  expect((await page.request.get(`/api/hotels/${id}`)).status()).toBe(404);
  const response = await page.goto(`/hotels/${id}`);
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "We can’t find that page" })).toBeVisible();
  await expect(page.locator('meta[name="robots"][content="noindex"]').first()).toBeAttached();
  await expect(page.getByRole("heading", { name: "Available rooms" })).toHaveCount(0);
});

// source: Excel ACC-11 - unknown resources are rejected with 404; team leader 1 Dec: a malformed id (the backend
// answers 400 for it) shows the not-found page, not the error page
// The backend's 400 for a malformed id: not in source (Q0), the same on every id route (openapi Id parameter).
test("a malformed hotel id answers 404 with the not-found page", async ({ page }) => {
  expect((await page.request.get("/api/hotels/not-a-hotel")).status()).toBe(400);
  const response = await page.goto("/hotels/not-a-hotel");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "We can’t find that page" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Available rooms" })).toHaveCount(0);
});

// source: Excel GEN-16 - responsive on desktop and mobile
test("no horizontal overflow at 375 px", async ({ page }) => {
  const { hotelId, checkIn, checkOut } = await freeStay(page.request, 1);
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`/hotels/${hotelId}?checkIn=${checkIn}&checkOut=${checkOut}`);
  await expect(page.getByRole("button", { name: "Book selected rooms" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
