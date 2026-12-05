// The hotel moderator's pages against the real backend as the moderator of Demo Hotel Dubai (demo.hotel.dubai): the
// profile, policies, rooms (add, edit, delete), room dates (remove, unblock) and the read-only
// availability overview (HTL-01, HTL-03, HTL-05, HTL-06, HTL-08, HTL-09, HTL-10). Needs the demo data
// (npm run seed:demo). Tests that change data restore it (profile, policies) or use a room they create and delete.
// Demo Hotel Dubai is used by no other spec, and the tests change data, so they do not run in the mobile project:
// both projects run at the same time against the same hotel.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { loginAsDemo } from "./support/login";

const MODERATOR = "demo.hotel.dubai@yallaway.local";

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, "changes the data of one shared demo hotel: runs in the desktop project only");
});

type Tier = { daysBefore: number; refundPercentage: number };
type Hotel = {
  id: string;
  name: string;
  address: string;
  description: string;
  amenities: string[];
  checkInTime: string;
  checkOutTime: string;
  cancellationTiers: Tier[];
};
type Room = {
  id: string;
  roomNumber: string;
  type: string;
  beds: number;
  maxOccupancy: number;
  pricePerNight: number;
  active: boolean;
  availableRanges: { from: string; to: string }[];
  blockedRanges: { from: string; to: string }[];
};

async function hotelOf(page: Page): Promise<Hotel> {
  await loginAsDemo(page, MODERATOR);
  const me = (await (await page.request.get("/api/auth/me")).json()) as { hotelId: string };
  return reloadHotel(page.request, me.hotelId);
}

async function reloadHotel(request: APIRequestContext, id: string): Promise<Hotel> {
  return (await (await request.get(`/api/hotels/${id}`)).json()) as Hotel;
}

async function rooms(request: APIRequestContext, hotelId: string): Promise<Room[]> {
  const res = await request.get(`/api/hotels/${hotelId}/rooms?page=1`);
  return ((await res.json()) as { items: Room[] }).items;
}

/** A calendar day `offset` days from now, "YYYY-MM-DD". */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

// source: Excel HTL-01 "a hotel moderator to edit their hotel's profile (name, address, city and country, description,
// photos, star class, amenities)"
test("shows the hotel's profile and saves a new description and a new amenity", async ({ page }) => {
  const hotel = await hotelOf(page);
  // The amenity list cannot be saved empty (the backend reads an empty list as "not changed"), so start from one amenity.
  const base = ["Free Wi-Fi"];
  expect((await page.request.patch(`/api/hotels/${hotel.id}`, { multipart: { amenities: base.join(",") } })).status()).toBe(200);
  await page.goto("/hotel/profile");
  await expect(page.getByLabel("Hotel name")).toHaveValue(hotel.name);
  await expect(page.getByLabel("Address")).toHaveValue(hotel.address);
  await expect(page.getByLabel("Description")).toHaveValue(hotel.description);
  await expect(page.getByRole("list", { name: "Amenities of the hotel" })).toContainText("Free Wi-Fi");

  const description = `${hotel.description} (edited)`;
  try {
    await page.getByLabel("Description").fill(description);
    await page.getByLabel("Amenities", { exact: true }).fill("E2E Sauna");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("list", { name: "Amenities of the hotel" })).toContainText("E2E Sauna");
    await page.getByRole("button", { name: "Save hotel" }).click();
    await expect(page.getByText("Hotel saved")).toBeVisible();
    const saved = await reloadHotel(page.request, hotel.id);
    expect(saved.description).toBe(description);
    expect(saved.amenities).toEqual(["Free Wi-Fi", "E2E Sauna"]);
  } finally {
    await page.request.patch(`/api/hotels/${hotel.id}`, { multipart: { description: hotel.description, amenities: base.join(",") } });
  }
  const restored = await reloadHotel(page.request, hotel.id);
  expect(restored.description).toBe(hotel.description);
  expect(restored.amenities).toEqual(base);
});

// source: Excel HTL-01 name, address and description are part of the profile; the messages are the form's own (not in source (Q0))
test("names what is missing when the name is emptied, and saves nothing", async ({ page }) => {
  const hotel = await hotelOf(page);
  await page.goto("/hotel/profile");
  await page.getByLabel("Hotel name").fill("");
  await page.getByRole("button", { name: "Save hotel" }).click();
  await expect(page.getByText("Enter the hotel name.").first()).toBeVisible();
  expect((await reloadHotel(page.request, hotel.id)).name).toBe(hotel.name);
});

// source: Excel HTL-09 "set check-in and check-out times"; HTL-10 "cancellation policy tiers, each with days before
// check-in and a refund percentage"
test("shows the policies and saves new times and a new tier", async ({ page }) => {
  const hotel = await hotelOf(page);
  await page.goto("/hotel/policies");
  await expect(page.getByLabel("Check-in time")).toHaveValue(hotel.checkInTime);
  await expect(page.getByLabel("Check-out time")).toHaveValue(hotel.checkOutTime);
  for (const [i, tier] of hotel.cancellationTiers.entries()) {
    await expect(page.locator(`#tier-${i}-days`)).toHaveValue(String(tier.daysBefore));
    await expect(page.locator(`#tier-${i}-pct`)).toHaveValue(String(tier.refundPercentage));
  }

  const next = hotel.cancellationTiers.length;
  try {
    await page.getByLabel("Check-in time").fill("15:30");
    await page.getByLabel("Check-out time").fill("11:15");
    await page.getByRole("button", { name: "Add tier" }).click();
    await page.locator(`#tier-${next}-days`).fill("1234");
    await page.locator(`#tier-${next}-pct`).fill("12");
    await page.getByRole("button", { name: "Save policies" }).click();
    await expect(page.getByText("Policies saved")).toBeVisible();
    const saved = await reloadHotel(page.request, hotel.id);
    expect(saved.checkInTime).toBe("15:30");
    expect(saved.checkOutTime).toBe("11:15");
    expect(saved.cancellationTiers).toContainEqual({ daysBefore: 1234, refundPercentage: 12 });
    expect(saved.cancellationTiers).toHaveLength(next + 1);
  } finally {
    await page.request.put(`/api/hotels/${hotel.id}/policies`, {
      data: { checkInTime: hotel.checkInTime, checkOutTime: hotel.checkOutTime, cancellationTiers: hotel.cancellationTiers },
    });
  }
  const restored = await reloadHotel(page.request, hotel.id);
  expect(restored).toMatchObject({ checkInTime: hotel.checkInTime, checkOutTime: hotel.checkOutTime });
  expect(restored.cancellationTiers).toEqual(hotel.cancellationTiers);
});

// source: Excel HTL-03 "add a room ... with a room number/name unique within the hotel, type, number of beds, maximum
// occupancy (>=1) and price per night (>0)"; HTL-05 "edit a room's beds, occupancy, price"; the button texts and
// messages are the pages' own (not in source (Q0))
test("adds a room, refuses a duplicate number, edits beds, occupancy and price, then deletes it", async ({ page }) => {
  const hotel = await hotelOf(page);
  const number = `E2E-${Date.now().toString(36)}`;
  await page.goto("/hotel/rooms");
  try {
    await page.getByRole("button", { name: "Add room" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Room number or name").fill(number);
    await dialog.getByLabel("Room type").fill("E2E Suite");
    await dialog.getByLabel("Beds").fill("2");
    await dialog.getByLabel("Maximum guests").fill("3");
    await dialog.getByLabel(/^Price per night/).fill("123.45");
    await dialog.getByRole("button", { name: "Add room" }).click();
    await expect(page.getByText("Room added. Add bookable dates so guests can book it.")).toBeVisible();
    const added = (await rooms(page.request, hotel.id)).find((r) => r.roomNumber === number);
    expect(added).toMatchObject({ type: "E2E Suite", beds: 2, maxOccupancy: 3, pricePerNight: 12345 });
    const row = page.getByRole("row").filter({ hasText: number });
    await expect(row).toBeVisible();

    // The same number again in the same hotel is refused with the backend's message at the number field.
    const duplicate = await page.request.post(`/api/hotels/${hotel.id}/rooms`, {
      data: { roomNumber: number, type: "E2E Suite", beds: 1, maxOccupancy: 1, pricePerNight: 100 },
    });
    expect(duplicate.status()).toBe(409);
    const { message } = (await duplicate.json()) as { message: string };
    await page.getByRole("button", { name: "Add room" }).first().click();
    const again = page.getByRole("dialog");
    await again.getByLabel("Room number or name").fill(number);
    await again.getByLabel("Room type").fill("E2E Suite");
    await again.getByLabel("Beds").fill("1");
    await again.getByLabel("Maximum guests").fill("1");
    await again.getByLabel(/^Price per night/).fill("1.00");
    await again.getByRole("button", { name: "Add room" }).click();
    await expect(again).toContainText(message);
    expect((await rooms(page.request, hotel.id)).filter((r) => r.roomNumber === number)).toHaveLength(1);
    await again.getByRole("button", { name: "Cancel" }).click();

    await row.getByRole("button", { name: "Edit" }).click();
    const edit = page.getByRole("dialog");
    await edit.getByLabel("Beds").fill("4");
    await edit.getByLabel("Maximum guests").fill("5");
    await edit.getByLabel(/^Price per night/).fill("200.00");
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Room saved")).toBeVisible();
    expect((await rooms(page.request, hotel.id)).find((r) => r.roomNumber === number)).toMatchObject({
      beds: 4,
      maxOccupancy: 5,
      pricePerNight: 20000,
    });

    // Delete asks first; the room is gone after the confirmation.
    await row.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Keep room" }).click();
    expect((await rooms(page.request, hotel.id)).some((r) => r.roomNumber === number)).toBe(true);
    await row.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete room" }).click();
    await expect(page.getByText(`Room ${number} deleted`)).toBeVisible();
    expect((await rooms(page.request, hotel.id)).some((r) => r.roomNumber === number)).toBe(false);
  } finally {
    const left = (await rooms(page.request, hotel.id)).find((r) => r.roomNumber === number);
    if (left) await page.request.delete(`/api/hotels/${hotel.id}/rooms/${left.id}`);
  }
});

// source: Excel HTL-03 "occupancy (>=1)" and "price per night (>0)": the form names what is wrong and sends nothing
test("refuses a room with no occupancy and no price", async ({ page }) => {
  const hotel = await hotelOf(page);
  const before = (await rooms(page.request, hotel.id)).length;
  await page.goto("/hotel/rooms");
  await page.getByRole("button", { name: "Add room" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Room number or name").fill("E2E-INVALID");
  await dialog.getByLabel("Room type").fill("E2E Suite");
  await dialog.getByLabel("Beds").fill("1");
  await dialog.getByLabel("Maximum guests").fill("0");
  await dialog.getByLabel(/^Price per night/).fill("0");
  await dialog.getByRole("button", { name: "Add room" }).click();
  await expect(dialog.getByText("Enter a whole number, 1 or more.").first()).toBeVisible();
  await expect(dialog.getByText("Enter an amount above 0, with at most 2 decimals.").first()).toBeVisible();
  expect((await rooms(page.request, hotel.id)).length).toBe(before);
});

// source: Excel HTL-05 "availability cannot be removed ..." (removing free dates works) and HTL-06 "block and unblock
// dates"; the list texts are the page's own (not in source (Q0)). The room and its dates are created through the API
// (the date picker is not driven here), the buttons of the two lists are.
test("lists a room's bookable and blocked dates, unblocks the blocked ones and removes the bookable ones", async ({ page }) => {
  const hotel = await hotelOf(page);
  const number = `E2E-D${Date.now().toString(36)}`;
  const create = await page.request.post(`/api/hotels/${hotel.id}/rooms`, {
    data: { roomNumber: number, type: "E2E Dates", beds: 1, maxOccupancy: 1, pricePerNight: 5000 },
  });
  expect(create.status(), "create room").toBe(201);
  const roomId = ((await create.json()) as { id: string }).id;
  const url = `/api/hotels/${hotel.id}/rooms/${roomId}/availability`;
  try {
    expect((await page.request.post(url, { data: { from: day(200), to: day(204) } })).status()).toBe(201);
    expect((await page.request.patch(url, { data: { action: "block", from: day(201), to: day(201) } })).status()).toBe(200);
    await page.goto(`/hotel/rooms/${roomId}`);
    await expect(page.getByRole("heading", { level: 1, name: `Room ${number}` })).toBeVisible();
    const blocked = page.getByRole("list", { name: "Blocked dates", exact: true });
    await expect(blocked.getByRole("listitem")).toHaveCount(1);
    await expect(blocked).toContainText("1 night");
    await expect(page.getByRole("list", { name: "Bookable dates", exact: true }).getByRole("listitem").first()).toContainText("nights");

    await blocked.getByRole("button", { name: "Unblock" }).click();
    await expect(page.getByText("Dates unblocked")).toBeVisible();
    await expect(page.getByText("No blocked dates.")).toBeVisible();
    expect((await rooms(page.request, hotel.id)).find((r) => r.id === roomId)?.blockedRanges).toEqual([]);

    const bookable = page.getByRole("list", { name: "Bookable dates", exact: true });
    await bookable.getByRole("button", { name: "Remove" }).first().click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Keep dates" }).click();
    expect((await rooms(page.request, hotel.id)).find((r) => r.id === roomId)?.availableRanges.length).toBeGreaterThan(0);
    await bookable.getByRole("button", { name: "Remove" }).first().click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove dates" }).click();
    await expect(page.getByText("Bookable dates removed")).toBeVisible();
    expect((await rooms(page.request, hotel.id)).find((r) => r.id === roomId)?.availableRanges).toEqual([]);
  } finally {
    await page.request.delete(`/api/hotels/${hotel.id}/rooms/${roomId}`);
  }
});

// source: Excel HTL-08 "view every room's status by night" for the hotel moderator
test("the availability overview lists every room of the hotel", async ({ page }) => {
  const hotel = await hotelOf(page);
  await page.goto("/hotel/availability");
  await expect(page.getByRole("heading", { level: 1, name: "Availability" })).toBeVisible();
  // The 3 rooms every demo hotel gets (backend/src/database/seed-demo.ts ROOMS).
  for (const number of ["101", "102", "201"]) await expect(page.getByText(`Room ${number}`, { exact: true }).first()).toBeVisible();
});
