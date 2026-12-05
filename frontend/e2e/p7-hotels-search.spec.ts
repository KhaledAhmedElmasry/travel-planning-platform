// Phase 7 browser pass, area hotels: search (/hotels). Sources: Requirements UPDATED.xlsx HTL-11, HTL-12, GEN-02, GEN-04,
// GEN-05, GEN-15 (quoted in .claude/notes/full-audit/01a-mandatory-1.md). Read-only on Demo Hotel Riyadh / Cairo; the
// sort and paging tests create their own hotels in Frankfurt (desktop only) and deactivate them again.
// Scenario ids HT-xx come from .claude/notes/full-audit/07-browser/hotels.md.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { loginAsDemo } from "./support/login";
import { adminApi, createHotel, day, deactivate, type OwnHotel } from "./support/p7-hotels";

type Item = { id: string; name: string; cityId: string; countryCode: string; pricePerNight: number; freeRooms: number; averageRating: number; ratingCount: number };
type Found = { items: Item[]; total: number; totalPages: number; pageSize: number; currency: string };

const IN = day(10);
const OUT = day(12);
const results = (page: Page) => page.getByRole("region", { name: "Hotel search results" });
const query = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams);
const search = async (request: APIRequestContext, qs: string) => (await (await request.get(`/api/hotels/search?${qs}`)).json()) as Found;
const riyadh = (extra = "") => `city=riyadh&checkIn=${IN}&checkOut=${OUT}${extra}`;

/** The visible filter panel: beside the results on desktop, behind the Filters button on phones (GEN-16). */
async function openFilters(page: Page) {
  await expect(results(page)).toBeVisible();
  const button = page.getByRole("button", { name: "Filters" });
  if (!(await button.isVisible())) return page.getByRole("form", { name: "Filters" }).first();
  await button.click();
  return page.getByRole("dialog", { name: "Filters" });
}

for (const role of ["guest", "user"] as const) {
  // source: HTL-11 "search hotels by city ... list active hotels that have at least that many rooms free for the whole stay
  // whose combined maximum occupancy covers the guests"; actors Guest, Registered User
  test(`HT-01 a city search as a ${role} lists only free-enough hotels of that city`, async ({ page }) => {
    if (role === "user") await loginAsDemo(page, "demo.user@yallaway.local");
    const api = await search(page.request, riyadh("&guests=2&rooms=1"));
    expect(api.items.length).toBeGreaterThan(0);
    await page.goto(`/hotels?${riyadh("&guests=2&rooms=1")}`);
    await expect(results(page).getByRole("article")).toHaveCount(api.items.length);
    for (const hotel of api.items) {
      expect(hotel.cityId).toBe("riyadh");
      expect(hotel.freeRooms).toBeGreaterThanOrEqual(1);
      await expect(results(page).getByRole("article").filter({ hasText: hotel.name })).toBeVisible();
      // free for the whole stay and the occupancy covers 2 guests: checked on the hotel's own free-room list
      const rooms = (await (await page.request.get(`/api/hotels/${hotel.id}/rooms/available?checkIn=${IN}&checkOut=${OUT}&page=1`)).json()) as { items: { maxOccupancy: number }[] };
      expect(rooms.items.reduce((m, r) => Math.max(m, r.maxOccupancy), 0)).toBeGreaterThanOrEqual(2);
    }
  });
}

// source: HTL-11 "search hotels by city or country"
test("HT-02 a country search lists the hotels of that country", async ({ page }) => {
  const api = await search(page.request, `country=SA&checkIn=${IN}&checkOut=${OUT}&guests=1`);
  expect(api.items.length).toBeGreaterThan(0);
  await page.goto(`/hotels?country=SA&checkIn=${IN}&checkOut=${OUT}&guests=1`);
  await expect(results(page).getByRole("article")).toHaveCount(api.items.length);
  for (const hotel of api.items) expect(hotel.countryCode).toBe("SA");
});

// source: HTL-11 (all search fields needed; guests and rooms at least 1) + GEN-02 (validation); the form prevents invalid
// input (Search disabled, steppers stop at 1) instead of showing a message per field (F-fe-hotels-6: observation); the API
// answers 400 (openapi GET /api/hotels/search 400; status code not in source (Q0))
test("HT-03 the empty form cannot be submitted and the API refuses missing dates, guests 0 and rooms 0", async ({ page }) => {
  await page.goto("/hotels");
  await expect(results(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Search hotels" })).toBeDisabled();
  await page.getByRole("combobox", { name: /Destination/ }).click();
  await page.getByRole("option", { name: "Riyadh" }).click();
  await expect(page.getByRole("button", { name: "Search hotels" })).toBeDisabled(); // dates still missing
  await expect(page.getByRole("button", { name: "Fewer guests" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Fewer rooms" })).toBeDisabled();
  for (const qs of [`city=riyadh&guests=1`, riyadh("&guests=0"), riyadh("&guests=1&rooms=0"), `checkIn=${IN}&checkOut=${OUT}&guests=1`]) {
    expect((await page.request.get(`/api/hotels/search?${qs}`)).status(), qs).toBe(400);
  }
  // dates missing in the URL: no search is run
  await page.goto("/hotels?city=riyadh&guests=1");
  await expect(results(page)).toHaveCount(0);
});

// source: HTL-11 "Check-out must be after check-in" (equal and before both refused)
test("HT-05 check-out equal to or before check-in shows the backend's message", async ({ page }) => {
  for (const out of [IN, day(8)]) {
    const qs = `city=riyadh&checkIn=${IN}&checkOut=${out}&guests=1`;
    const res = await page.request.get(`/api/hotels/search?${qs}`);
    expect(res.status()).toBe(400);
    const { message } = (await res.json()) as { message: string };
    await page.goto(`/hotels?${qs}`);
    await expect(results(page).getByRole("alert")).toContainText(message);
  }
});

// source: HTL-11 "number of rooms (default 1)", "at least that many rooms free ... combined maximum occupancy covers the
// guests". Demo hotel rooms (seed-demo.ts ROOMS): occupancy 1, 2, 4, so 3 rooms hold at most 7 guests.
test("HT-06 rooms and guests decide which hotels are listed, rooms default to 1", async ({ page }) => {
  const free = (await (await page.request.get(`/api/hotels/${(await search(page.request, riyadh("&guests=1"))).items[0].id}/rooms/available?checkIn=${IN}&checkOut=${OUT}&page=1`)).json()) as { items: unknown[] };
  expect(free.items, "Demo Hotel Riyadh needs its 3 free rooms").toHaveLength(3);
  const cases: [string, boolean][] = [
    ["guests=4&rooms=1", true],
    ["guests=5&rooms=1", false], // no single room holds 5
    ["guests=5&rooms=2", true], // 4 + 2
    ["guests=7&rooms=3", true], // 4 + 2 + 1
    ["guests=9&rooms=3", false],
    ["guests=4&rooms=4", false], // only 3 rooms
  ];
  for (const [extra, listed] of cases) {
    const api = await search(page.request, riyadh(`&${extra}`));
    expect(api.items.some((h) => h.name === "Demo Hotel Riyadh"), extra).toBe(listed);
    await page.goto(`/hotels?${riyadh(`&${extra}`)}`);
    if (listed) await expect(results(page).getByRole("article").filter({ hasText: "Demo Hotel Riyadh" })).toBeVisible();
    else await expect(results(page).getByText("No hotels found")).toBeVisible();
  }
  // rooms omitted = 1
  const omitted = await search(page.request, riyadh("&guests=4"));
  expect(omitted.items.map((h) => h.id)).toEqual((await search(page.request, riyadh("&guests=4&rooms=1"))).items.map((h) => h.id));
  await page.goto(`/hotels?${riyadh("&guests=4")}`);
  await expect(page.getByRole("group", { name: "Rooms" }).locator("output")).toHaveText("1");
});

// source: HTL-12 "inclusive minimum and maximum price per night (price of the cheapest qualifying room)"; the price is the
// one the API reports for the hotel; typed in whole amounts, sent in cents (FilterPanel)
test("HT-07 min and max price at exactly the hotel's price include it, one unit beside excludes it", async ({ page }) => {
  const base = await search(page.request, riyadh("&guests=1"));
  const hotel = base.items.find((h) => h.name === "Demo Hotel Riyadh")!;
  const price = hotel.pricePerNight;
  expect(price % 100).toBe(0);
  await page.goto(`/hotels?${riyadh("&guests=1&rooms=1")}`);
  const filters = await openFilters(page);
  await filters.getByLabel(/^Min price/).fill(String(price / 100));
  await filters.getByLabel(/^Max price/).fill(String(price / 100));
  await filters.getByRole("button", { name: "Apply" }).click();
  await page.waitForURL(new RegExp(`minPrice=${price}`));
  expect(query(page)).toMatchObject({ minPrice: String(price), maxPrice: String(price) });
  await expect(results(page).getByRole("article").filter({ hasText: "Demo Hotel Riyadh" })).toBeVisible();
  const above = await search(page.request, riyadh(`&guests=1&minPrice=${price + 1}`));
  const below = await search(page.request, riyadh(`&guests=1&maxPrice=${price - 1}`));
  expect(above.items.some((h) => h.id === hotel.id)).toBe(false);
  expect(below.items.some((h) => h.id === hotel.id)).toBe(false);
});

// source: HTL-12 does not say what min > max does (01a-1 "UNSPECIFIED"); GEN-02 + GEN-16: the message stays under the field;
// FLT-15 sibling rule used by the panel. Not in source (Q0): the exact texts.
test("HT-08 min above max and a negative min show an error under the field and apply nothing", async ({ page }) => {
  await page.goto(`/hotels?${riyadh("&guests=1&rooms=1")}`);
  const filters = await openFilters(page);
  await filters.getByLabel(/^Min price/).fill("500");
  await filters.getByLabel(/^Max price/).fill("100");
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(filters.getByText("Max price must be at least the min price")).toBeVisible();
  expect(query(page).minPrice).toBeUndefined();
  await filters.getByLabel(/^Min price/).fill("-5");
  await filters.getByLabel(/^Max price/).fill("");
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(filters.getByText("Min price must be 0 or more")).toBeVisible();
  expect(query(page).minPrice).toBeUndefined();
  expect((await page.request.get(`/api/hotels/search?${riyadh("&guests=1&minPrice=500&maxPrice=100")}`)).status()).toBe(400);
  expect((await page.request.get(`/api/hotels/search?${riyadh("&guests=1&minPrice=-5")}`)).status()).toBe(400);
});

// source: same as above, via the URL: min > max reaches the API and its 400 message is shown
test("HT-08 a URL with min price above max price shows the backend's message", async ({ page }) => {
  const qs = riyadh("&guests=1&rooms=1&minPrice=50000&maxPrice=10000");
  const res = await page.request.get(`/api/hotels/search?${qs}`);
  expect(res.status()).toBe(400);
  const { message } = (await res.json()) as { message: string };
  await page.goto(`/hotels?${qs}`);
  await expect(results(page).getByRole("alert")).toContainText(message);
});

// source: GEN-02 / GEN-16 (understandable error, not silent). EXPECTED FAILURE (suspected bug F-fe-hotels-1): the page
// drops a negative minPrice from the URL (page.tsx parseParams keeps only values >= 0) and shows the unfiltered list.
test("HT-08 a URL with a negative min price is not silently dropped", async ({ page }) => {
  const qs = riyadh("&guests=1&rooms=1&minPrice=-500");
  expect((await page.request.get(`/api/hotels/search?${qs}`)).status()).toBe(400);
  await page.goto(`/hotels?${qs}`);
  await expect(results(page).getByRole("alert")).toBeVisible();
});

// source: HTL-12 "minimum average rating (1-5; unrated hotels are excluded when a rating filter is set)"
test("HT-09 a rating filter keeps rated hotels at or above it and excludes unrated ones", async ({ page }) => {
  // Demo Hotel Riyadh has no reviews (seed-demo.ts: reviews only for Cairo), Cairo has 2.
  const unrated = await search(page.request, riyadh("&guests=1"));
  expect(unrated.items.find((h) => h.name === "Demo Hotel Riyadh")?.ratingCount).toBe(0);
  await page.goto(`/hotels?${riyadh("&guests=1&rooms=1")}`);
  const filters = await openFilters(page);
  await filters.getByRole("combobox", { name: /Minimum rating/ }).click();
  await page.getByRole("option", { name: "1 or more" }).click();
  await filters.getByRole("button", { name: "Apply" }).click();
  await page.waitForURL(/minRating=1/);
  await expect(results(page).getByText("No hotels found")).toBeVisible();
  expect((await search(page.request, riyadh("&guests=1&minRating=1"))).items).toHaveLength(0);
  // Cairo: rated hotel included exactly when its average reaches the filter
  let cairo: { checkIn: string; checkOut: string; item: Item } | undefined;
  for (let s = 8; s < 70 && !cairo; s += 2) {
    const found = await search(page.request, `city=cairo&checkIn=${day(s)}&checkOut=${day(s + 2)}&guests=1`);
    const item = found.items.find((h) => h.name === "Demo Hotel Cairo");
    if (item) cairo = { checkIn: day(s), checkOut: day(s + 2), item };
  }
  expect(cairo, "Demo Hotel Cairo needs a free stay").toBeDefined();
  expect(cairo!.item.ratingCount).toBeGreaterThan(0);
  for (const min of [4, 5]) {
    await page.goto(`/hotels?city=cairo&checkIn=${cairo!.checkIn}&checkOut=${cairo!.checkOut}&guests=1&minRating=${min}`);
    const listed = cairo!.item.averageRating >= min;
    expect((await search(page.request, `city=cairo&checkIn=${cairo!.checkIn}&checkOut=${cairo!.checkOut}&guests=1&minRating=${min}`)).items.some((h) => h.id === cairo!.item.id)).toBe(listed);
    if (listed) await expect(results(page).getByRole("article").filter({ hasText: "Demo Hotel Cairo" })).toBeVisible();
    else await expect(results(page).getByText("No hotels found")).toBeVisible();
  }
  expect((await page.request.get(`/api/hotels/search?${riyadh("&guests=1&minRating=6")}`)).status()).toBe(400);
});

// source: GEN-15 / PAY-04 "currency shown with every amount" (#428): the platform currency is in the filter labels even
// when the search finds no hotel
test("HT-33 a zero-result search still shows the platform currency in the price filters", async ({ page }) => {
  const api = await search(page.request, riyadh("&guests=9&rooms=1"));
  expect(api.items).toHaveLength(0);
  expect(api.currency).toMatch(/^[A-Z]{3}$/);
  await page.goto(`/hotels?${riyadh("&guests=9&rooms=1")}`);
  await expect(results(page).getByText("No hotels found")).toBeVisible();
  const filters = await openFilters(page);
  await expect(filters.getByLabel(`Min price (${api.currency})`)).toBeVisible();
  await expect(filters.getByLabel(`Max price (${api.currency})`)).toBeVisible();
});

// ---- Own hotels in Frankfurt: 10 priced hotels + Demo Hotel Frankfurt = 11 (page size 10, GEN-05) ----
test.describe("Frankfurt crowd", () => {
  test.describe.configure({ mode: "serial" });
  let admin: APIRequestContext;
  const own: OwnHotel[] = [];

  test.beforeAll(async ({ playwright }, testInfo) => {
    if (testInfo.project.name === "mobile") return;
    test.setTimeout(240_000);
    const baseURL = testInfo.project.use.baseURL ?? "http://localhost:3001";
    admin = await adminApi(playwright, baseURL);
    for (let i = 0; i < 10; i++) {
      own.push(await createHotel(playwright, baseURL, admin, { tag: `crowd${i}`, cityId: "frankfurt", countryCode: "DE", rooms: [{ roomNumber: "1", type: "Single", beds: 1, maxOccupancy: 1, pricePerNight: 9000 + i * 500 }] }));
    }
  });
  test.afterAll(async () => {
    for (const h of own) await deactivate(admin, h.id).catch(() => undefined);
    await admin?.dispose();
  });

  const frankfurt = `city=frankfurt&checkIn=${IN}&checkOut=${OUT}&guests=1&rooms=1`;

  // source: HTL-12 "sort the results by that price"; filters kept (FilterPanel/SortSelect)
  test("HT-10 sorting by price orders the results both ways and keeps the search", async ({ page, isMobile }) => {
    test.skip(isMobile, "creates hotels on shared data: desktop only");
    const asc = await search(page.request, `${frankfurt}&sortBy=price&sortOrder=asc`);
    const prices = asc.items.map((h) => h.pricePerNight);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    const desc = await search(page.request, `${frankfurt}&sortBy=price&sortOrder=desc`);
    expect(desc.items.map((h) => h.pricePerNight)).toEqual([...desc.items.map((h) => h.pricePerNight)].sort((a, b) => b - a));
    await page.goto(`/hotels?${frankfurt}`);
    await expect(results(page).getByRole("article")).toHaveCount(asc.items.length);
    await page.getByRole("combobox", { name: "Sort by" }).click();
    await page.getByRole("option", { name: "Price: high to low" }).click();
    await page.waitForURL(/sortOrder=desc/);
    expect(query(page)).toMatchObject({ city: "frankfurt", checkIn: IN, checkOut: OUT, guests: "1", rooms: "1", sortBy: "price", sortOrder: "desc" });
    await expect(results(page).getByRole("article").first()).toContainText(desc.items[0].name);
    // sort by rating: order = the API order (all of them unrated, so the order itself is not provable: not in source (Q0))
    const rating = await search(page.request, `${frankfurt}&sortBy=rating&sortOrder=desc`);
    const ratings = rating.items.map((h) => h.averageRating);
    expect(ratings).toEqual([...ratings].sort((a, b) => b - a));
  });

  // source: GEN-05 "10 per page"
  test("HT-12 the hotel list has 10 per page and page 2 holds the rest", async ({ page, isMobile }) => {
    test.skip(isMobile, "creates hotels on shared data: desktop only");
    const p1 = await search(page.request, frankfurt);
    expect(p1.total).toBeGreaterThanOrEqual(11);
    expect(p1.pageSize).toBe(10);
    await page.goto(`/hotels?${frankfurt}`);
    await expect(results(page).getByRole("article")).toHaveCount(10);
    await page.goto(`/hotels?${frankfurt}&page=2`);
    await expect(results(page).getByRole("article")).toHaveCount(p1.total - 10);
    const p2 = (await (await page.request.get(`/api/hotels/search?${frankfurt}&page=2`)).json()) as Found;
    expect(p2.items.map((h) => h.id).filter((id) => p1.items.some((x) => x.id === id))).toEqual([]);
  });
});
