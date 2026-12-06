// Phase 7 browser pass, area admin: providers (/admin/providers). Sources: Requirements UPDATED.xlsx ACC-15 ("deactivate and
// reactivate a hotel or airline. A deactivated provider's listings are hidden from search and cannot be booked; existing
// Confirmed bookings remain valid. Affected parties receive an in-app notification"), FLT-01 / HTL-01 (admin creates the
// profile), GEN-03, GEN-08; quoted in .claude/notes/full-audit/01a-mandatory-1.md / -2.md. Scenario ids: 07-browser/admin.md.
// Desktop only. Every test creates its own hotels / airlines / accounts and deactivates them again at the end.
import { expect, test, type Page } from "@playwright/test";
import { loginAsAdmin } from "./support/login";
import { payByApi } from "./support/p7-bookings";
import { adminApi, createHotel, day, png } from "./support/p7-hotels";
import { bareAirline, bareHotel, baseOf, deactivateProvider, newModerator, newUser, notificationsWith, stamp, tempPassword, type Paged } from "./support/p7-admin";

type ProviderRow = { id: string; name: string; active: boolean; moderators: { email: string }[] };
const providersTable = (page: Page) => page.getByRole("table", { name: "Providers" });
const SINGLE = { roomNumber: "A1", type: "Single", beds: 1, maxOccupancy: 1, pricePerNight: 9100 };

async function openProviders(page: Page, type: "airline" | "hotel", name: string): Promise<void> {
  await page.goto(`/admin/providers?type=${type}&search=${encodeURIComponent(name)}`);
}

// AD-18. source: ACC-15 (admin manages hotels and airlines); the table columns and filters are components (Q0, not in source).
test("AD-18 the providers page lists airlines and hotels with moderator and status and filters them", async ({ page, playwright, baseURL }) => {
  test.setTimeout(120_000);
  const admin = await adminApi(playwright, baseOf(baseURL));
  const airline = await bareAirline(admin, "ad18");
  const lone = await bareAirline(admin, "ad18lone");
  const mod = await newModerator(admin, "airline_moderator", airline.id, "ad18");
  const hotel = await bareHotel(admin, "ad18");
  try {
    await loginAsAdmin(page);
    await openProviders(page, "airline", airline.name);
    const row = providersTable(page).locator("tbody tr").filter({ hasText: airline.name });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(airline.code);
    await expect(row).toContainText(mod.email);
    await expect(row).toContainText("Active");

    // Moderator filter: "No moderator" shows the lone airline, "Has moderator" the other one
    await openProviders(page, "airline", "P7 AD ad18");
    await page.getByRole("combobox", { name: "Moderator" }).click();
    await page.getByRole("option", { name: "No moderator" }).click();
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page).toHaveURL(/hasModerator=false/);
    await expect(providersTable(page).locator("tbody tr").filter({ hasText: lone.name })).toHaveCount(1);
    await expect(providersTable(page).locator("tbody tr").filter({ hasText: airline.name })).toHaveCount(0);

    // Status filter: a deactivated airline shows under Inactive only
    await deactivateProvider(admin, "airline", lone.id);
    await page.goto(`/admin/providers?type=airline&search=${encodeURIComponent(lone.name)}&active=false`);
    await expect(providersTable(page).locator("tbody tr").filter({ hasText: lone.name })).toContainText("Deactivated");
    await page.goto(`/admin/providers?type=airline&search=${encodeURIComponent(lone.name)}&active=true`);
    await expect(page.getByRole("heading", { name: "No providers match these filters" })).toBeVisible();

    // hotels: the type switch lists the hotel; API agrees
    await openProviders(page, "hotel", hotel.name);
    await expect(providersTable(page).locator("tbody tr").filter({ hasText: hotel.name })).toContainText("None");
    const api = (await (await admin.get(`/api/admin/providers?type=hotel&search=${encodeURIComponent(hotel.name)}`)).json()) as Paged<ProviderRow>;
    expect(api.items.map((p) => p.id)).toEqual([hotel.id]);
  } finally {
    await Promise.all([deactivateProvider(admin, "airline", airline.id), deactivateProvider(admin, "hotel", hotel.id)]);
    await admin.dispose();
  }
});

// AD-19 + AD-20 (hotel). source: ACC-15 as quoted above; GEN-03 (confirm); GEN-01 notification; decision 2026-12-04 (moderator
// pages stay reachable, see the airline/hotel areas). Status codes of the refused hold: not in source (Q0).
test("AD-19 / AD-20 deactivating a hotel (cancel, then confirm) hides it, blocks booking, keeps the Confirmed booking and notifies; reactivating restores it", async ({ page, playwright, baseURL }) => {
  test.setTimeout(240_000);
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const hotel = await createHotel(playwright, base, admin, { tag: "ad19", cityId: "frankfurt", countryCode: "DE", rooms: [SINGLE], policies: true });
  const traveler = await newUser(playwright, base, "ad19");
  const stay = { hotelId: hotel.id, checkIn: day(40), checkOut: day(42), rooms: [{ roomId: hotel.rooms[0].id, adults: 1, childrenAges: [] as number[] }] };
  // the search uses a window the booking does not touch (its only room is taken on the booked dates, so it would not be listed there)
  const listed = async () => {
    const res = await traveler.api.get(`/api/hotels/search?city=frankfurt&checkIn=${day(60)}&checkOut=${day(62)}&guests=1&sortBy=price&sortOrder=desc`);
    return ((await res.json()) as { items: { id: string }[] }).items.some((h) => h.id === hotel.id);
  };
  try {
    const held = await traveler.api.post("/api/hotel-bookings", { data: stay });
    expect(held.status(), "hold").toBe(201);
    const booking = await payByApi(traveler.api, "hotel", ((await held.json()) as { id: string }).id);
    expect(booking.status).toBe("confirmed");
    expect(await listed()).toBe(true);

    await loginAsAdmin(page);
    await openProviders(page, "hotel", hotel.name);
    const row = providersTable(page).locator("tbody tr").filter({ hasText: hotel.name });
    await row.getByRole("button", { name: "Deactivate" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Deactivate this provider?");
    await dialog.getByRole("button", { name: "Go back" }).click();
    await expect(dialog).toBeHidden();
    expect(await listed(), "cancelling changes nothing").toBe(true);
    await row.getByRole("button", { name: "Deactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate provider" }).click();
    await expect(row).toContainText("Deactivated", { timeout: 15_000 });

    expect(await listed(), "hidden from search").toBe(false);
    const hold = await traveler.api.post("/api/hotel-bookings", { data: { ...stay, checkIn: day(50), checkOut: day(52) } });
    expect(hold.ok(), "cannot be booked").toBe(false);
    expect(hold.status()).toBe(404); // not in source (Q0): backend/src/hotel-bookings/hotel-bookings.service.ts:217-219 NotFoundException for an inactive hotel
    const still = await traveler.api.get(`/api/hotel-bookings/${booking.id}`);
    expect(((await still.json()) as { status: string }).status, "the Confirmed booking stays valid").toBe("confirmed");
    await expect.poll(async () => (await notificationsWith(hotel.mod, "Hotel Deactivated")).map((n) => n.title)).toEqual(["Hotel Deactivated"]);
    await expect.poll(async () => (await notificationsWith(traveler.api, "Hotel deactivated")).map((n) => n.title)).toEqual(["Hotel deactivated"]);

    // AD-20
    await row.getByRole("button", { name: "Reactivate" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("Reactivate this provider?");
    await page.getByRole("alertdialog").getByRole("button", { name: "Reactivate provider" }).click();
    await expect(row).toContainText("Active", { timeout: 15_000 });
    expect(await listed(), "listed again").toBe(true);
    await expect.poll(async () => (await notificationsWith(hotel.mod, "Hotel Reactivated")).map((n) => n.title)).toEqual(["Hotel Reactivated"]);
    const back = (await (await admin.get(`/api/admin/providers?type=hotel&search=${encodeURIComponent(hotel.name)}`)).json()) as Paged<ProviderRow>;
    expect(back.items.map((p) => [p.id, p.active])).toEqual([[hotel.id, true]]);
  } finally {
    await deactivateProvider(admin, "hotel", hotel.id);
    await Promise.all([traveler.api.dispose(), hotel.mod.dispose(), admin.dispose()]);
  }
});

// AD-19 + AD-20 (airline). source: ACC-15; the airline's flights hidden from search is covered by the flights area (FL-33).
test("AD-19 / AD-20 deactivating and reactivating an airline from the page notifies its moderator and flips the status", async ({ page, playwright, baseURL }) => {
  test.setTimeout(120_000);
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const airline = await bareAirline(admin, "ad19a");
  const mod = await newModerator(admin, "airline_moderator", airline.id, "ad19a");
  const modApi = await playwright.request.newContext({ baseURL: base });
  const status = async () => {
    const res = await admin.get(`/api/admin/providers?type=airline&search=${encodeURIComponent(airline.name)}`);
    return ((await res.json()) as Paged<ProviderRow>).items.map((p) => [p.id, p.active]);
  };
  try {
    expect((await modApi.post("/api/auth/login", { data: { email: mod.email, password: mod.password } })).status()).toBe(200);
    // a temporary password blocks every other endpoint (403) until it is changed, so the moderator changes it first (ACC-13)
    const next = tempPassword();
    expect((await modApi.patch("/api/auth/change-password", { data: { currentPassword: mod.password, newPassword: next } })).status()).toBe(200);
    expect((await modApi.post("/api/auth/login", { data: { email: mod.email, password: next } })).status()).toBe(200);
    await loginAsAdmin(page);
    await openProviders(page, "airline", airline.name);
    const row = providersTable(page).locator("tbody tr").filter({ hasText: airline.name });
    await row.getByRole("button", { name: "Deactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate provider" }).click();
    await expect(row).toContainText("Deactivated", { timeout: 15_000 });
    expect(await status()).toEqual([[airline.id, false]]);
    await expect.poll(async () => (await notificationsWith(modApi, "Airline Deactivated")).map((n) => n.title)).toEqual(["Airline Deactivated"]);
    await row.getByRole("button", { name: "Reactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Reactivate provider" }).click();
    await expect(row).toContainText("Active", { timeout: 15_000 });
    expect(await status()).toEqual([[airline.id, true]]);
    await expect.poll(async () => (await notificationsWith(modApi, "Airline Reactivated")).map((n) => n.title)).toEqual(["Airline Reactivated"]);
  } finally {
    await deactivateProvider(admin, "airline", airline.id);
    await Promise.all([modApi.dispose(), admin.dispose()]);
  }
});

// AD-21. source: FLT-01 / HTL-01 (admin creates the airline / hotel profile), GEN-08 (one logo, JPG or PNG, up to 5 MB).
// The hotel dialog is not driven (country/city lists are components); the hotel is created through POST /api/hotels.
test("AD-21 an admin creates an airline from the dialog (invalid code refused, logo accepted) and the API enforces the logo rule", async ({ page, playwright, baseURL }) => {
  const admin = await adminApi(playwright, baseOf(baseURL));
  const name = `P7 AD21 ${stamp()}`;
  let code = "";
  try {
    await loginAsAdmin(page);
    await page.goto("/admin/providers");
    await page.getByRole("button", { name: "Create airline" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('input[name="name"]').fill(name);
    await dialog.locator('input[name="code"]').fill("ab1"); // lowercase: invalid
    await dialog.getByRole("button", { name: "Create airline" }).click();
    await expect(dialog.getByText("Use 2 or 3 uppercase letters or numbers.").first()).toBeVisible();
    const missing = await admin.get(`/api/admin/providers?type=airline&search=${encodeURIComponent(name)}`);
    expect(((await missing.json()) as Paged<ProviderRow>).total, "nothing created").toBe(0);

    code = `Z${Math.floor(Math.random() * 90 + 10)}`;
    await dialog.locator('input[name="code"]').fill(code);
    await dialog.locator('input[type="file"]').setInputFiles(png(1));
    await dialog.getByRole("button", { name: "Create airline" }).click();
    await expect(page.getByText("Airline created.")).toBeVisible();
    const created = (await (await admin.get(`/api/admin/providers?type=airline&search=${encodeURIComponent(name)}`)).json()) as Paged<ProviderRow & { code: string }>;
    expect(created.items.map((p) => [p.name, p.code, p.active])).toEqual([[name, code, true]]);
    const id = created.items[0].id;
    const profile = (await (await admin.get(`/api/airlines/${id}`)).json()) as { logoUrl?: string; logo?: string };
    expect(profile.logoUrl ?? profile.logo, "the logo was stored").toMatch(/\S/);
    await deactivateProvider(admin, "airline", id);

    // GEN-08 on the API: a file over 5 MB and a non-JPG/PNG file are refused (status codes: not in source, Q0)
    const big = await admin.post("/api/airlines", { multipart: { name: `${name} big`, code: "ZB9", logo: { name: "big.png", mimeType: "image/png", buffer: Buffer.concat([png(1).buffer, Buffer.alloc(5 * 1024 * 1024 + 10)]) } } });
    expect(big.ok(), "logo over 5 MB").toBe(false);
    const gif = await admin.post("/api/airlines", { multipart: { name: `${name} gif`, code: "ZG9", logo: { name: "x.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") } } });
    expect(gif.ok(), "logo that is not JPG or PNG").toBe(false);
    // HTL-01: the hotel profile through the API (invalid city refused)
    const badCity = await admin.post("/api/hotels", { multipart: { name: `${name} hotel`, address: "1 Audit Street", cityId: "no-such-city", countryCode: "DE", description: "x", starRating: "3" } });
    expect(badCity.ok(), "unknown city").toBe(false);
    const hotel = await bareHotel(admin, "ad21");
    await deactivateProvider(admin, "hotel", hotel.id);
  } finally {
    await admin.dispose();
  }
});
