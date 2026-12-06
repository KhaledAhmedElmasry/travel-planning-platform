// Phase 7 browser pass, area hotel-dashboard: landing, navigation, profile, policies, access and the deactivated hotel. Sources:
// Requirements UPDATED.xlsx ACC-04, ACC-11, ACC-15, HTL-01, HTL-09, HTL-10, GEN-08, GEN-14 (01a-mandatory-1.md / -2.md), FLT-09 selection
// rule, decision 2026-12-04 (deactivated hotel: every page shows the notice except the reservations list). Scenario ids:
// 07-browser/hotel-dashboard.md (HD-xx). Mutating tests use their OWN hotel (admin creates it, deactivated again at the end); the
// read-only ones use Demo Hotel Cairo (demo.hotel.cairo, rooms bookable 60 days, npm run seed:demo).
import { expect, test } from "@playwright/test";
import { demoPassword, loginAsDemo } from "./support/login";
import { adminApi, day, guestApi, png } from "./support/p7-hotels";
import { baseOf, signInAs, withHotel } from "./support/p7-hotel-dashboard";
import { submitLogin } from "./support/p7-shell-auth";

const CAIRO = "demo.hotel.cairo@yallaway.local";

// Many page loads per test (production build, shared database): the default 30 s is too short.
test.describe.configure({ timeout: 120_000 });

// HD-01. source: Excel ACC-04 "land on their role's home page" (decision 23 Nov: HM -> /hotel); the hotel id of the account comes from
// GET /api/auth/me (ACC-13). Role landing alone is also EXISTING (p7-shell-auth-access.spec.ts SA-13, hotel moderator).
test("HD-01 the hotel moderator logs in through the form, lands on the hotel overview and /api/auth/me carries the hotel id", async ({ page }) => {
  await page.goto("/login");
  await submitLogin(page, CAIRO, demoPassword());
  await expect(page).toHaveURL(/\/hotel$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Hotel overview" })).toBeVisible();
  const me = (await (await page.request.get("/api/auth/me")).json()) as { role: string; hotelId: string };
  expect(me.role).toBe("hotel_moderator");
  expect(me.hotelId).toMatch(/^[0-9a-f]{24}$/);
});

// HD-02. source: Excel GEN-14 "consistent navigation", GEN-15 every link works. Each dashboard link opens its page (desktop sidebar
// "Dashboard", phone menu "Main"); the overview cards link to rooms and reservations.
test("HD-02 every hotel dashboard navigation link opens its page", async ({ page, isMobile }) => {
  await loginAsDemo(page, CAIRO);
  const pages: [string, string, RegExp][] = [
    ["My hotel", "My hotel", /\/hotel\/profile$/],
    ["Rooms", "Rooms", /\/hotel\/rooms$/],
    ["Availability", "Availability", /\/hotel\/availability$/],
    ["Policies", "Hotel policies", /\/hotel\/policies$/],
    ["Reservations", "Reservations", /\/hotel\/reservations$/],
    ["Reviews", "Reviews", /\/hotel\/reviews$/],
    ["Overview", "Hotel overview", /\/hotel$/],
  ];
  for (const [link, heading, url] of pages) {
    await page.goto(link === "Overview" ? "/hotel/rooms" : "/hotel");
    if (isMobile) {
      await page.getByRole("button", { name: "Open menu" }).click();
      await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: link, exact: true }).click();
    } else {
      await page.getByRole("navigation", { name: "Dashboard" }).getByRole("link", { name: link, exact: true }).click();
    }
    await expect(page).toHaveURL(url, { timeout: 15_000 });
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  }
  await page.goto("/hotel");
  await page.getByRole("main").getByRole("link", { name: /Rooms/ }).first().click();
  await expect(page).toHaveURL(/\/hotel\/rooms$/);
});

async function pickOtherCity(page: import("@playwright/test").Page, current: string) {
  const countries = (await (await page.request.get("/api/countries?page=1")).json()) as { items: { code: string; name: string }[] };
  for (const c of countries.items.filter((x) => x.code !== current)) {
    const cities = (await (await page.request.get(`/api/cities?country=${c.code}&page=1`)).json()) as { items: { cityId: string; name: string }[] };
    if (cities.items.length > 0) return { country: c, city: cities.items[0] };
  }
  throw new Error("no second country with a city");
}

// HD-03. source: Excel HTL-01 "a hotel moderator to edit their hotel's profile (name, address, city and country, description, photos,
// star class, amenities)" (01a-1 scenario 2: all saved). The saved values are read back from GET /api/hotels/:id and from the public
// hotel page. Labels are the form's own (not in source (Q0)).
test("HD-03 the moderator edits name, address, country and city, description, star class, amenities and adds a photo; the public page shows it", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd03", "one", async (hotel) => {
    await signInAs(page, hotel);
    const target = await pickOtherCity(page, "DE");
    await page.goto("/hotel/profile");
    await page.getByLabel("Hotel name").fill("P7 Renamed Hotel");
    await page.getByLabel("Address").fill("99 New Road");
    await page.getByLabel("Country").click();
    await page.getByRole("option", { name: target.country.name, exact: true }).click();
    await expect(page.getByLabel("City")).toBeEnabled();
    await page.getByLabel("City").click();
    await page.getByRole("option", { name: target.city.name, exact: true }).click();
    await page.getByLabel("Description").fill("Edited by the Phase 7 audit.");
    await page.getByRole("button", { name: "More star class" }).click();
    await page.getByRole("button", { name: "More star class" }).click();
    await page.getByLabel("Amenities", { exact: true }).fill("P7 Sauna");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.locator('input[type="file"]').setInputFiles(png(1));
    await expect(page.getByText("1 of 5")).toBeVisible();
    await page.getByRole("button", { name: "Save hotel" }).click();
    await expect(page.getByText("Hotel saved")).toBeVisible();

    await expect.poll(async () => (await (await hotel.mod.get(`/api/hotels/${hotel.id}`)).json()) as Record<string, unknown>).toMatchObject({
      name: "P7 Renamed Hotel",
      address: "99 New Road",
      countryCode: target.country.code,
      cityId: target.city.cityId,
      description: "Edited by the Phase 7 audit.",
      starRating: 5,
    });
    const saved = (await (await hotel.mod.get(`/api/hotels/${hotel.id}`)).json()) as { amenities: string[]; photos: unknown[] };
    expect(saved.amenities).toContain("P7 Sauna");
    expect(saved.photos).toHaveLength(1);
    // Public page (HTL-02): a guest sees the new name and description.
    await page.goto(`/hotels/${hotel.id}`);
    await expect(page.getByRole("heading", { level: 1, name: "P7 Renamed Hotel" })).toBeVisible();
    await expect(page.getByText("Edited by the Phase 7 audit.")).toBeVisible();
  });
});

// HD-04. source: Excel HTL-01 + GEN-08 "image-upload validation" (JPG/PNG, at most 5 MB each, at most 5 photos per hotel); star class
// range 1-5 is the form's own (not in source (Q0)). Screen: the uploader names each refused file; API: the same rules answer 400.
test("HD-04 a 6th photo, a 6 MB photo and a GIF are refused on screen and by the API; an empty name and star class 0 or 6 are refused", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd04", "one", async (hotel) => {
    await signInAs(page, hotel);
    await page.goto("/hotel/profile");
    await page.getByLabel("Hotel name").fill("");
    await page.getByRole("button", { name: "Save hotel" }).click();
    await expect(page.getByText("Enter the hotel name.").first()).toBeVisible();
    await page.getByLabel("Hotel name").fill(`P7 keeps its name`);

    const uploader = page.locator('input[type="file"]');
    await uploader.setInputFiles([png(1), png(2), png(3), png(4), png(5), png(6)]);
    await expect(page.getByText("Only 5 photos allowed; extra files were not added.")).toBeVisible();
    await expect(page.getByText("5 of 5")).toBeVisible();
    await page.getByRole("button", { name: "Discard changes" }).click();
    await page.getByLabel("Hotel name").fill("P7 second try");
    const big = Buffer.alloc(6 * 1024 * 1024);
    png(1).buffer.copy(big);
    await uploader.setInputFiles({ name: "big.png", mimeType: "image/png", buffer: big });
    await expect(page.getByText("big.png: larger than 5 MB.")).toBeVisible();
    await uploader.setInputFiles({ name: "x.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") });
    await expect(page.getByText("x.gif: only JPG or PNG images are allowed.")).toBeVisible();

    // The API refuses the same things (status 400 is not in the source: not in source (Q0)).
    const url = `/api/hotels/${hotel.id}`;
    const form = new FormData();
    for (const n of [1, 2, 3, 4, 5, 6]) form.append("photos", new Blob([png(n).buffer], { type: "image/png" }), `p7-${n}.png`);
    expect((await hotel.mod.patch(url, { multipart: form })).status()).toBe(400);
    expect((await hotel.mod.patch(url, { multipart: { photos: { name: "big.png", mimeType: "image/png", buffer: big } } })).status()).toBe(400);
    expect((await hotel.mod.patch(url, { multipart: { photos: { name: "x.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") } } })).status()).toBe(400);
    for (const starRating of ["0", "6"]) expect((await hotel.mod.patch(url, { multipart: { starRating } })).status(), `star ${starRating}`).toBe(400);
    const after = (await (await hotel.mod.get(url)).json()) as { photos: unknown[]; starRating: number };
    expect(after.photos).toHaveLength(0);
    expect(after.starRating).toBe(3);
  });
});

// HD-17. source: Excel HTL-09 "set the hotel's standard check-in and check-out times, shown on the hotel page and the booking
// summary" (01a-1 scenarios 1-3).
test("HD-17 saved check-in and check-out times appear on the hotel page and on the booking summary", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd17", "one", async (hotel) => {
    await signInAs(page, hotel);
    await page.goto("/hotel/policies");
    // A value typed before React has hydrated the form is put back to the saved one (run 2 and Q114: check-in sent as
    // 15:00): type both again until both fields keep the new values for half a second, then save.
    await expect(async () => {
      await page.getByLabel("Check-in time").fill("15:30");
      await page.getByLabel("Check-out time").fill("11:15");
      await page.waitForTimeout(500); // the values must still be there a moment later (hydration resets them once)
      await expect(page.getByLabel("Check-in time")).toHaveValue("15:30", { timeout: 1_000 });
      await expect(page.getByLabel("Check-out time")).toHaveValue("11:15", { timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    await page.getByRole("button", { name: "Save policies" }).click();
    await expect(page.getByText("Policies saved")).toBeVisible();
    const saved = (await (await hotel.mod.get(`/api/hotels/${hotel.id}`)).json()) as { checkInTime: string; checkOutTime: string };
    expect([saved.checkInTime, saved.checkOutTime]).toEqual(["15:30", "11:15"]);

    await page.goto(`/hotels/${hotel.id}`);
    await expect(page.getByText("Check-in: 15:30")).toBeVisible();
    await expect(page.getByText("Check-out: 11:15")).toBeVisible();
    // Booking summary: a Registered User opens the booking page of the hotel's room.
    await loginAsDemo(page, "demo.traveler1@yallaway.local");
    await page.goto(`/hotels/${hotel.id}/book?checkIn=${day(30)}&checkOut=${day(32)}&roomIds=${hotel.rooms[0].id}`);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.locator('li[aria-current="step"]')).toContainText("Summary");
    await expect(page.getByText("Check-in from 15:30; check-out by 11:15.")).toBeVisible();
  });
});

// HD-18. source: Excel HTL-10 "cancellation tiers, each with a unique days-before-check-in threshold (integer >=0) and a refund
// percentage (0-100%), applied with the same selection rule as FLT-09"; shown most days first (the editor's own order).
test("HD-18 valid tiers are saved and shown highest threshold first; a duplicate threshold, 101% and negative days are refused", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd18", "one", async (hotel) => {
    await signInAs(page, hotel);
    await page.goto("/hotel/policies");
    const addTier = async (days: string, pct: string) => {
      const n = await page.locator('[id^="tier-"][id$="-days"]').count();
      await page.getByRole("button", { name: "Add tier" }).click();
      await page.locator(`#tier-${n}-days`).fill(days);
      await page.locator(`#tier-${n}-pct`).fill(pct);
    };
    // createHotel saved one tier (7 days, 50%); add 30 days 100% and 2 days 0%.
    await addTier("30", "100");
    await addTier("2", "0");
    await page.getByRole("button", { name: "Save policies" }).click();
    await expect(page.getByText("Policies saved")).toBeVisible();
    await expect.poll(async () => ((await (await hotel.mod.get(`/api/hotels/${hotel.id}`)).json()) as { cancellationTiers: unknown[] }).cancellationTiers).toEqual([
      { daysBefore: 30, refundPercentage: 100 },
      { daysBefore: 7, refundPercentage: 50 },
      { daysBefore: 2, refundPercentage: 0 },
    ]);

    // Duplicate threshold.
    await addTier("7", "10");
    await page.getByRole("button", { name: "Save policies" }).click();
    await expect(page.getByText("Another tier already uses 7 days.")).toBeVisible();
    // 101% and negative days (replace the new row's values).
    const last = (await page.locator('[id^="tier-"][id$="-days"]').count()) - 1;
    await page.locator(`#tier-${last}-days`).fill("9");
    await page.locator(`#tier-${last}-pct`).fill("101");
    await page.getByRole("button", { name: "Save policies" }).click();
    await expect(page.getByText("Refund must be a whole number from 0 to 100%.")).toBeVisible();
    await page.locator(`#tier-${last}-pct`).fill("10");
    await page.locator(`#tier-${last}-days`).fill("-1");
    await page.getByRole("button", { name: "Save policies" }).click();
    await expect(page.getByText("Days must be a whole number, 0 or more.")).toBeVisible();

    // The same rules at the API (400, nothing saved).
    const put = (tiers: unknown[]) => hotel.mod.put(`/api/hotels/${hotel.id}/policies`, { data: { checkInTime: "15:00", checkOutTime: "11:00", cancellationTiers: tiers } });
    expect((await put([{ daysBefore: 7, refundPercentage: 10 }, { daysBefore: 7, refundPercentage: 20 }])).status()).toBe(400);
    expect((await put([{ daysBefore: 3, refundPercentage: 101 }])).status()).toBe(400);
    expect((await put([{ daysBefore: -1, refundPercentage: 10 }])).status()).toBe(400);
    const kept = (await (await hotel.mod.get(`/api/hotels/${hotel.id}`)).json()) as { cancellationTiers: unknown[] };
    expect(kept.cancellationTiers).toHaveLength(3);
  });
});

// HD-23. source: decision 2026-12-04 (STATE.md) "Block all pages, but keep reservations": every moderator page shows the deactivated
// notice except the reservations list, which shows "Your hotel is deactivated. You can still manage its existing reservations."
// (texts are the page's own). ACC-15: a deactivated hotel is hidden from search and cannot be booked. Whether the API also refuses
// writes of the moderator is NOT in the sources, so it is not asserted.
test("HD-23 a deactivated hotel shows the deactivated notice on every dashboard page except the reservations list, which keeps its notice", async ({ page, playwright }, info) => {
  await withHotel(playwright, info, "hd23", "one", async (hotel, admin) => {
    await signInAs(page, hotel);
    const res = await admin.patch(`/api/admin/providers/hotel/${hotel.id}/deactivate`, { data: { reason: "Phase 7 HD-23" } });
    expect([200, 409]).toContain(res.status()); // 409 would mean it was already deactivated
    const notice = page.getByRole("heading", { name: "Your hotel is deactivated" });
    for (const path of ["/hotel", "/hotel/profile", "/hotel/rooms", `/hotel/rooms/${hotel.rooms[0].id}`, "/hotel/availability", "/hotel/policies", "/hotel/reviews"]) {
      await page.goto(path);
      await expect(notice, path).toBeVisible();
    }
    await page.goto("/hotel/reservations");
    await expect(page.getByRole("status").filter({ hasText: "Your hotel is deactivated. You can still manage its existing reservations." })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No reservations yet" })).toBeVisible();
    // Hidden from search and not bookable (ACC-15).
    const guest = await guestApi(playwright, baseOf(info));
    const found = ((await (await guest.get(`/api/hotels/search?city=frankfurt&checkIn=${day(30)}&checkOut=${day(32)}&guests=1&pageSize=50`)).json()) as { items: { id: string }[] }).items.some((h) => h.id === hotel.id);
    expect(found).toBe(false);
    await guest.dispose();
  });
});

// HD-25. source: Excel ACC-11 "unauthorised requests rejected (403/404)", PDF section 3 "Hotel Moderator: manages exactly one assigned
// hotel", 01a-1 HTL-03..HTL-06 scenarios "another hotel's room -> denied".
test("HD-25 a moderator of another hotel gets the not-found page for a Cairo room and 403 from the room API", async ({ page, playwright }, info) => {
  const cairo = await guestApi(playwright, baseOf(info));
  expect((await cairo.post("/api/auth/login", { data: { email: CAIRO, password: demoPassword() } })).status()).toBe(200);
  const me = (await (await cairo.get("/api/auth/me")).json()) as { hotelId: string };
  const rooms = (await (await cairo.get(`/api/hotels/${me.hotelId}/rooms?page=1`)).json()) as { items: { id: string }[] };
  const cairoRoom = rooms.items[0].id;
  await cairo.dispose();

  await withHotel(playwright, info, "hd25", "one", async (hotel) => {
    await signInAs(page, hotel);
    const response = await page.goto(`/hotel/rooms/${cairoRoom}`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We can’t find that page" })).toBeVisible();
    const base = `/api/hotels/${me.hotelId}/rooms/${cairoRoom}`;
    expect((await hotel.mod.patch(base, { data: { beds: 9 } })).status()).toBe(403);
    expect((await hotel.mod.post(`${base}/availability`, { data: { from: day(100), to: day(101) } })).status()).toBe(403);
    expect((await hotel.mod.delete(base)).status()).toBe(403);
    expect((await hotel.mod.get(`/api/hotels/${me.hotelId}/reservations?page=1`)).status()).toBe(403);
  });
});

// HD-28. source: 01d section 4 role table + Excel ACC-11 "restrict access"; src/lib/server/session.ts: no session -> /resume-session ->
// /login?returnTo=<path>, wrong role -> /forbidden. API: GET reservations without session 401, other roles 403.
const HOTEL_ROUTES = ["/hotel", "/hotel/profile", "/hotel/rooms", "/hotel/availability", "/hotel/policies", "/hotel/reservations", "/hotel/reviews", "/hotel/rooms/665f1c2a9b1e8a00123400a1"];
test("HD-28 a guest is sent to log in and the user, admin and airline moderator to /forbidden on all hotel dashboard routes", async ({ page, playwright }, info) => {
  for (const path of HOTEL_ROUTES) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/login\?returnTo=/, { timeout: 20_000 });
    expect(decodeURIComponent(new URL(page.url()).searchParams.get("returnTo") ?? "")).toBe(path);
  }
  const guest = await guestApi(playwright, baseOf(info));
  const cairoApi = await guestApi(playwright, baseOf(info));
  expect((await cairoApi.post("/api/auth/login", { data: { email: CAIRO, password: demoPassword() } })).status()).toBe(200);
  const cairoId = ((await (await cairoApi.get("/api/auth/me")).json()) as { hotelId: string }).hotelId;
  await cairoApi.dispose();
  expect((await guest.get(`/api/hotels/${cairoId}/reservations?page=1`)).status()).toBe(401);
  await guest.dispose();

  const admin = await adminApi(playwright, baseOf(info));
  for (const who of ["user", "airline", "admin"] as const) {
    const ctx = await page.context().browser()!.newContext({ baseURL: baseOf(info) });
    const p = await ctx.newPage();
    if (who === "user") await loginAsDemo(p, "demo.user@yallaway.local");
    else if (who === "airline") await loginAsDemo(p, "demo.airline@yallaway.local");
    else await p.context().addCookies((await admin.storageState()).cookies);
    for (const path of HOTEL_ROUTES) {
      await p.goto(path);
      await expect(p, `${who} ${path}`).toHaveURL(/\/forbidden$/);
    }
    expect((await p.request.get(`/api/hotels/${cairoId}/reservations?page=1`)).status(), `${who} API`).toBe(403);
    await ctx.close();
  }
  await admin.dispose();
});
