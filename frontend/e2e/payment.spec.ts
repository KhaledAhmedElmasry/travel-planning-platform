// P-16 against the real backend. A real card payment needs the Stripe publishable key and a held
// booking on the shared db, so here: access rules only (ACC-10, ACC-11).
import { expect, test } from "@playwright/test";
import { DEMO_USER, OTHER_USER, demoFlight, freeStay, holdFlight, holdHotel } from "./support/bookings";
import { loginAsDemo } from "./support/login";

// source: Excel ACC-10 - a guest who tries a restricted action goes to login and comes back
test("a guest who opens the payment page is sent to log in", async ({ page }) => {
  await page.goto("/checkout/flight/665f1c2a9b1e8a00123400a1");

  await expect(page).toHaveURL(/\/login\?returnTo=%2Fcheckout%2Fflight%2F665f1c2a9b1e8a00123400a1$/);
});

// source: Excel ACC-11 - bookings are visible to their owner only (404 otherwise)
test("a booking that is not the user's answers 404", async ({ page }) => {
  await loginAsDemo(page, "demo.user@yallaway.local");
  const res = await page.goto("/checkout/flight/665f1c2a9b1e8a00123400a1");

  expect(res?.status()).toBe(404);
});

// source: route /checkout/[type]/... only for flight or hotel bookings
test("an unknown booking type answers 404", async ({ page }) => {
  await loginAsDemo(page, "demo.user@yallaway.local");
  const res = await page.goto("/checkout/cruise/665f1c2a9b1e8a00123400a1");

  expect(res?.status()).toBe(404);
});

// source: Excel ACC-11 - unknown resources answer 404; a malformed id shows the not-found page, as on P-13, P-18 and
// P-25 (Khaled decision 1 Dec 2026). The backend's 400 for it: not in source (Q0), the same on every id route.
for (const path of [
  "/checkout/flight/not-an-id",
  "/checkout/hotel/not-an-id/done",
  "/bookings/flights/not-an-id",
  "/bookings/hotels/not-an-id",
]) {
  test(`a malformed booking id answers 404 with the not-found page: ${path}`, async ({ page }) => {
    await loginAsDemo(page, "demo.user@yallaway.local");
    const res = await page.goto(path);

    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We can’t find that page" })).toBeVisible();
  });
}

// The tests below make REAL holds on the shared database (one Pending Payment booking each, expiring by itself after
// 10 minutes: FLT-22, HTL-18), so they run in the desktop project only.
const SKIP_MOBILE = "makes a real hold on the shared demo data: desktop project only";
const ACCEPT = "I have read and accept these policies";

// source: Excel ACC-11 - bookings are visible to their owner only; unknown or foreign resources answer 404.
// F-t-payments-bookings-26: the earlier tests above use an id that no booking has; this one uses a REAL booking of
// demo.user and opens it as another user.
test("a real booking of another user answers 404 on the payment, confirmation and details pages", async ({ page, isMobile }) => {
  test.skip(isMobile, SKIP_MOBILE);
  await loginAsDemo(page, DEMO_USER);
  const booking = await holdFlight(page.request, await demoFlight(page.request));

  // The owner sees the payment page (the control: the id is a real booking).
  const own = await page.goto(`/checkout/flight/${booking.id}`);
  expect(own?.status()).toBe(200);

  await loginAsDemo(page, OTHER_USER);
  for (const path of [`/checkout/flight/${booking.id}`, `/checkout/flight/${booking.id}/done`, `/bookings/flights/${booking.id}`]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }
});

// source: Excel ACC-10 - a guest goes to login and comes back (here with a real booking id)
test("a guest who opens the payment page of a real booking is sent to log in", async ({ page, isMobile }) => {
  test.skip(isMobile, SKIP_MOBILE);
  await loginAsDemo(page, DEMO_USER);
  const booking = await holdFlight(page.request, await demoFlight(page.request));
  await page.context().clearCookies();

  await page.goto(`/checkout/flight/${booking.id}`);

  await expect(page).toHaveURL((url) => url.pathname === "/login" && url.searchParams.get("returnTo") === `/checkout/flight/${booking.id}`);
});

// source: Excel PAY-02 "Before payment, the system shall show the provider's policies (airline: cancellation and
// baggage policies ...) and require an acceptance checkbox. Payment is blocked until accepted" (F-t-payments-bookings-12).
// The 400 of the blocked POST /api/payments: not in source (Q0), the same in the system tests.
test("flight: the card form and Pay appear only after the policies are accepted", async ({ page, isMobile }) => {
  test.skip(isMobile, SKIP_MOBILE);
  await loginAsDemo(page, DEMO_USER);
  const booking = await holdFlight(page.request, await demoFlight(page.request));
  await page.goto(`/checkout/flight/${booking.id}`);

  const checkbox = page.getByRole("checkbox", { name: ACCEPT });
  await expect(page.getByRole("heading", { name: /policies$/ })).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  await expect(page.locator("#payment-title")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);
  await expect(page.locator('iframe[title="Secure card payment input frame"]')).toHaveCount(0);
  expect((await page.request.post("/api/payments", { data: { bookingType: "flight", bookingId: booking.id } })).status()).toBe(400);

  await checkbox.click();

  await expect(checkbox).toBeChecked();
  await expect(checkbox).toBeDisabled();
  await expect(page.locator("#payment-title")).toBeVisible();
  await expect(page.getByRole("button", { name: "Pay", exact: true })).toBeVisible();
});

// source: Excel PAY-02 (hotel: "cancellation policy and check-in/check-out times"), same blocking rule
test("hotel: the card form and Pay appear only after the policies are accepted", async ({ page, isMobile }) => {
  test.skip(isMobile, SKIP_MOBILE);
  await loginAsDemo(page, DEMO_USER);
  // The first free stay; the journey spec (bookings-journey.spec.ts) takes the last one.
  const stay = await freeStay(page.request, "Demo Hotel Dubai", "dubai");
  const booking = await holdHotel(page.request, stay);
  await page.goto(`/checkout/hotel/${booking.id}`);

  const checkbox = page.getByRole("checkbox", { name: ACCEPT });
  await expect(page.getByRole("heading", { name: "Demo Hotel Dubai policies" })).toBeVisible();
  await expect(page.getByText(/Check-in from \d{2}:\d{2}, check-out until \d{2}:\d{2}/)).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  await expect(page.locator("#payment-title")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);
  expect((await page.request.post("/api/payments", { data: { bookingType: "hotel", bookingId: booking.id } })).status()).toBe(400);

  await checkbox.click();

  await expect(checkbox).toBeChecked();
  await expect(page.locator("#payment-title")).toBeVisible();
  await expect(page.getByRole("button", { name: "Pay", exact: true })).toBeVisible();
});
