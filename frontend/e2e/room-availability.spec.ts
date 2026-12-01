// P-44 Room availability (/hotel/rooms/[roomId]) against the real backend as the moderator of Demo Hotel Cairo
// (HTL-04, HTL-05, HTL-06). Read-only: nothing is changed. Needs the demo data (npm run seed:demo).
import { expect, test } from "@playwright/test";
import { loginAsDemo } from "./support/login";

const MODERATOR = "demo.hotel.cairo@yallaway.local";

// source: Excel HTL-04 actor Hotel Moderator; openapi GET /api/hotels/{id}/rooms (the hotel's rooms)
test("a room of the moderator's hotel answers 200 with its page", async ({ page }) => {
  await loginAsDemo(page, MODERATOR);
  const me = (await (await page.request.get("/api/auth/me")).json()) as { hotelId: string };
  const rooms = (await (await page.request.get(`/api/hotels/${me.hotelId}/rooms?page=1`)).json()) as {
    items: { id: string; roomNumber: string }[];
  };
  expect(rooms.items.length, "the demo hotel needs a room (npm run seed:demo)").toBeGreaterThan(0);
  const room = rooms.items[0];

  const response = await page.goto(`/hotel/rooms/${room.id}`);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: `Room ${room.roomNumber}` })).toBeVisible();
});

// source: Excel ACC-11 - unknown resources are rejected with 404; PDF section 3 "Hotel Moderator: manages exactly one
// assigned hotel": a room that is not in it is not found. Khaled decision 1 Dec 2026: a real HTTP 404 (Next.js 16
// docs, streaming guide "The HTTP contract"). The id is the openapi example id, which no seeded room has.
test("an unknown room id answers 404 with the not-found page", async ({ page }) => {
  await loginAsDemo(page, MODERATOR);
  const response = await page.goto("/hotel/rooms/665f1c2a9b1e8a00123400a1");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "We can’t find that page" })).toBeVisible();
});

// source: Excel ACC-11; Khaled decision 1 Dec 2026 - a malformed id shows the not-found page with a real HTTP 404
test("a malformed room id answers 404 with the not-found page", async ({ page }) => {
  await loginAsDemo(page, MODERATOR);
  const response = await page.goto("/hotel/rooms/not-a-room");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "We can’t find that page" })).toBeVisible();
});
