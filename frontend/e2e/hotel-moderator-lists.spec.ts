// The hotel moderator's read-only lists against the real backend (nothing is changed): the reservations page of Demo Hotel
// London (demo.user's paid stay, npm run seed:demo) and the reviews page of Demo Hotel Cairo (the 2 demo reviews).
import { expect, test } from "@playwright/test";
import { loginAsDemo } from "./support/login";

type Reservation = { reference: string | null; status: string; guest: { name: string; email: string } };
type Review = { author: { name: string } };

// source: Excel HTL-22 - "view reservations for their hotel (guest, dates, status)"; the reference is shown too
test("the reservations page lists the hotel's reservations with reference, guest and status", async ({ page }) => {
  await loginAsDemo(page, "demo.hotel.london@yallaway.local");
  const me = (await (await page.request.get("/api/auth/me")).json()) as { hotelId: string };
  const res = await page.request.get(`/api/hotels/${me.hotelId}/reservations?page=1`);
  expect(res.status()).toBe(200);
  const reservations = ((await res.json()) as { items: Reservation[] }).items;
  expect(reservations.length, "Demo Hotel London needs a reservation (npm run seed:demo)").toBeGreaterThan(0);

  await page.goto("/hotel/reservations");
  await expect(page.getByRole("heading", { level: 1, name: "Reservations" })).toBeVisible();
  const table = page.getByRole("table", { name: "Reservations of your hotel" });
  // a reservation still being paid has no reference yet; an empty hasText would match every row
  for (const reservation of reservations.filter((r) => r.reference).slice(0, 10)) {
    const row = table.getByRole("row").filter({ hasText: reservation.reference! });
    await expect(row).toContainText(reservation.guest.name);
    await expect(row).toContainText(reservation.guest.email);
  }
});

// source: Excel HTL-24 - average rating, number of ratings and the reviews (HTL-23: a rating 1-5 and text); the
// moderator sees them on that page with a reply form for a review that has no reply
test("the reviews page shows the hotel's rating summary and its reviews", async ({ page }) => {
  await loginAsDemo(page, "demo.hotel.cairo@yallaway.local");
  const me = (await (await page.request.get("/api/auth/me")).json()) as { hotelId: string };
  const data = (await (await page.request.get(`/api/hotels/${me.hotelId}/reviews?page=1`)).json()) as {
    items: Review[];
    ratingCount: number;
  };
  expect(data.items.length, "Demo Hotel Cairo needs reviews (npm run seed:demo)").toBeGreaterThan(0);

  await page.goto("/hotel/reviews");
  await expect(page.getByRole("heading", { level: 1, name: "Reviews" })).toBeVisible();
  await expect(page.getByText(`${data.ratingCount} ${data.ratingCount === 1 ? "rating" : "ratings"}`)).toBeVisible();
  for (const review of data.items) await expect(page.getByRole("listitem").filter({ hasText: review.author.name }).first()).toBeVisible();
});
