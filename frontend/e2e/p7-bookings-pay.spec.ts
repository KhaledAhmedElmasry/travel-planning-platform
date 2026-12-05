// Phase 7, area bookings-checkout-payments: the payment page with real Stripe test cards (PAY-01, PAY-02, PAY-04, FLT-23,
// HTL-17). One NEW account (audit.pay.<ts>@example.test). The webhook confirms the booking: `stripe listen` must run;
// each wait allows 90 s. Cards: 4242 success, 0002 decline, 9995 insufficient funds, 3184 3DS (Stripe documented test cards).
// Desktop only: real holds and payments on the shared demo data.
import { expect, test, type Page } from "@playwright/test";
import {
  SKIP_MOBILE, acceptPolicies, details, fillCard, holdOne, newTraveler, notificationsMentioning, openFlight, stayFrom,
  stripeIntent, waitForStatus,
} from "./support/p7-bookings";
import { holdHotel } from "./support/bookings";

test.skip(({ isMobile }) => isMobile, SKIP_MOBILE);
test.describe.configure({ mode: "serial" });

let email = "";
test.beforeAll(async ({ request }) => {
  email = await newTraveler(request, "pay");
});
test.beforeEach(async ({ page }) => {
  const { loginAs } = await import("./support/p7-bookings");
  await loginAs(page.request, email);
});

let flightSkip = 4; // flights LHR -> DXB from day 30; each test takes its own
const nextFlight = (page: Page) => openFlight(page.request, "LHR", "DXB", 30, flightSkip++);
let stayStart = 90;
async function holdStay(page: Page) {
  const stay = await stayFrom(page.request, "Demo Hotel London", "london", stayStart);
  stayStart += 6;
  return { stay, held: await holdHotel(page.request, stay) };
}
const payButton = (page: Page) => page.getByRole("button", { name: "Pay", exact: true });

/** Completes or fails Stripe's 3-D Secure test challenge (it opens in nested frames; every frame is searched). */
async function threeDs(page: Page, action: "Complete" | "Fail") {
  await expect
    .poll(async () => {
      for (const f of page.frames()) {
        const b = f.getByRole("button", { name: action === "Complete" ? /^Complete/i : /^Fail/i });
        if (await b.count()) { await b.first().click(); return true; }
      }
      return false;
    }, { timeout: 30_000 })
    .toBe(true);
}

// source: Excel PAY-02 "show the provider's policies and require an acceptance checkbox ... the acceptance with a
// timestamp is stored"; existing proof of the blocked Pay button: payment.spec.ts:44 (flight), :73 (hotel)
test("BK-13 accepting the policies stores policiesAcceptedAt on the booking and shows cancellation + baggage / check-in times", async ({ page }) => {
  test.setTimeout(120_000); // creates its own flight, room and availability through the moderators
  const held = await holdOne(page.request, await nextFlight(page));
  expect((await details(page.request, "flight", held.id)).policiesAcceptedAt).toBeNull();
  await page.goto(`/checkout/flight/${held.id}`);
  await expect(page.getByRole("heading", { name: "Cancellation" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Baggage" })).toBeVisible();
  await expect(payButton(page)).toHaveCount(0);
  await acceptPolicies(page);
  await expect.poll(async () => (await details(page.request, "flight", held.id)).policiesAcceptedAt).not.toBeNull();
  const { held: hotel } = await holdStay(page);
  await page.goto(`/checkout/hotel/${hotel.id}`);
  await expect(page.getByRole("heading", { name: "Cancellation" })).toBeVisible();
  await expect(page.getByText(/Check-in from \d{2}:\d{2}, check-out until \d{2}:\d{2}/)).toBeVisible();
  await acceptPolicies(page);
  await expect.poll(async () => (await details(page.request, "hotel", hotel.id)).policiesAcceptedAt).not.toBeNull();
});

// source: Excel PAY-01 "card data goes to Stripe only; the booking is confirmed only after the backend verifies the
// payment" + FLT-23 reference, confirmation page, notification, e-ticket; PAY-04 amount = booking total in platform currency
test("BK-07 BK-16 BK-18 pay a flight with 4242: card data only to Stripe, confirmed only after the webhook, amount = total", async ({ page }) => {
  test.setTimeout(180_000);
  const held = await holdOne(page.request, await nextFlight(page));
  const bodies: { host: string; body: string }[] = [];
  page.on("request", (r) => bodies.push({ host: new URL(r.url()).host, body: r.postData() ?? "" }));
  await page.goto(`/checkout/flight/${held.id}`);
  await acceptPolicies(page);
  // PAY-04: the displayed total equals the booking total
  const before = await details(page.request, "flight", held.id);
  await expect(page.locator("#payment-title")).toContainText((before.totalAmount / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }));
  await fillCard(page, "4242424242424242");
  await payButton(page).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/flight/${held.id}/done$`), { timeout: 90_000 });
  // the done page shows Confirmed only after the backend has it
  const paid = await details(page.request, "flight", held.id);
  expect(paid.status).toBe("confirmed");
  await expect(page.getByRole("heading", { name: "Booking confirmed" })).toBeVisible();
  await expect(page.getByText("Booking reference:").locator("strong")).toHaveText(paid.reference!);
  expect(paid.payment?.status).toBe("succeeded");
  // BK-16 (Q29): no card number or CVC to our own origin; Stripe hosts got requests
  const ours = bodies.filter((b) => b.host === new URL(page.url()).host || b.host.endsWith("localhost:3001"));
  for (const b of ours) expect(decodeURIComponent(b.body).replace(/\D/g, "")).not.toContain("4242424242424242");
  expect(bodies.some((b) => b.host.endsWith("stripe.com") || b.host.endsWith("stripe.network"))).toBe(true);
  // BK-18 (PAY-04): booking total == payment amount == Stripe PaymentIntent amount, same currency
  const intent = await stripeIntent(paid.payment!.stripePaymentId);
  expect(paid.payment!.amount).toBe(paid.totalAmount);
  expect(intent.amount).toBe(paid.totalAmount);
  expect(intent.currency.toUpperCase()).toBe(paid.currency.toUpperCase());
  // FLT-23: a notification with the booking details
  await expect.poll(async () => (await notificationsMentioning(page.request, paid.reference!)).some((n) => n.title === "Flight booking confirmed")).toBe(true);
  // BK-08: the e-ticket downloads as a PDF in the browser and over the API; logged out it is refused
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download e-ticket (PDF)" }).click()]);
  expect(download.suggestedFilename()).toBe(`e-ticket-${paid.reference}.pdf`);
  const ticket = await page.request.get(`/api/flight-bookings/${held.id}/e-ticket`);
  expect(ticket.headers()["content-type"]).toContain("application/pdf");
  await page.reload(); // still served after a page reload (session kept)
  expect((await page.request.get(`/api/flight-bookings/${held.id}/e-ticket`)).status()).toBe(200);
  await page.context().clearCookies();
  expect((await page.request.get(`/api/flight-bookings/${held.id}/e-ticket`)).status()).toBe(401);
});

// source: Excel GEN-16 / GEN-17 consistent styles, readable at 375 and 1440 (screenshots are optional evidence)
test("BK-09 the confirmation page fits 375 and 1440 wide with the reference and next steps visible", async ({ page }) => {
  const list = ((await (await page.request.get("/api/flight-bookings?group=upcoming")).json()) as { items: { id: string; status: string }[] }).items;
  const done = list.find((b) => b.status === "confirmed")!;
  expect(done, "BK-07 pays one booking first").toBeTruthy();
  for (const [width, height] of [[375, 812], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.goto(`/checkout/flight/${done.id}/done`);
    await expect(page.getByText("Booking reference:")).toBeVisible();
    await expect(page.getByRole("link", { name: "Booking details" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "My bookings" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

// source: Excel PAY-01 failed payment: error shown, booking stays Pending Payment, retry while the hold lasts
// (F-fe-bookings-checkout-1, -10)
test("BK-10 decline 0002 shows an inline error, the booking stays Pending Payment, retry with 4242 works (also after a reload)", async ({ page }) => {
  test.setTimeout(240_000);
  const held = await holdOne(page.request, await nextFlight(page));
  await page.goto(`/checkout/flight/${held.id}`);
  await acceptPolicies(page);
  await fillCard(page, "4000000000000002");
  await payButton(page).click();
  const alert = page.getByRole("alert").filter({ hasText: /declined/i });
  await expect(alert).toBeVisible({ timeout: 60_000 });
  await expect(alert).not.toContainText("/api/");
  await expect.poll(async () => (await details(page.request, "flight", held.id)).payment?.status, { timeout: 60_000 }).toBe("failed");
  expect((await details(page.request, "flight", held.id)).status).toBe("pending_payment");
  // retry on the same page right after the decline
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await page.reload();
  await expect(page.locator("#payment-title")).toBeVisible(); // policies already accepted: card form again
  await fillCard(page, "4242424242424242");
  await payButton(page).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/flight/${held.id}/done$`), { timeout: 90_000 });
  expect((await details(page.request, "flight", held.id)).status).toBe("confirmed");
});

test("BK-10 retry on the same page (no reload) right after a decline", async ({ page }) => {
  test.setTimeout(240_000);
  const held = await holdOne(page.request, await nextFlight(page));
  await page.goto(`/checkout/flight/${held.id}`);
  await acceptPolicies(page);
  await fillCard(page, "4000000000000002");
  await payButton(page).click();
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible({ timeout: 60_000 });
  await fillCard(page, "4242424242424242");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/flight/${held.id}/done$`), { timeout: 90_000 });
  await expect(page.getByRole("alert").filter({ hasText: /409|\/api\// })).toHaveCount(0);
});

// source: Excel HTL-17 "After successful payment set the reservation (all its rooms) to Confirmed, generate a unique
// booking reference, show a confirmation page"; GEN-01 notification
test("BK-14 pay a hotel reservation with 4242: Confirmed, unique reference, notification", async ({ page }) => {
  test.setTimeout(180_000);
  const { held, stay } = await holdStay(page);
  await page.goto(`/checkout/hotel/${held.id}`);
  await acceptPolicies(page);
  await fillCard(page, "4242424242424242");
  await payButton(page).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/hotel/${held.id}/done$`), { timeout: 90_000 });
  const paid = await details(page.request, "hotel", held.id);
  expect(paid.status).toBe("confirmed");
  await expect(page.getByText("Booking reference:").locator("strong")).toHaveText(paid.reference!);
  await expect(page.getByText(`Room ${stay.rooms[0].roomNumber} · ${stay.rooms[0].type}`)).toBeVisible();
  expect(paid.payment!.amount).toBe(paid.totalAmount); // PAY-04
  await expect.poll(async () => (await notificationsMentioning(page.request, paid.reference!)).some((n) => n.title === "Hotel reservation confirmed")).toBe(true);
});

// source: Excel PAY-01 failed payment; Stripe test card 4000 0000 0000 9995 = insufficient funds
test("BK-15 hotel decline with 9995 shows insufficient funds and the reservation stays Pending Payment", async ({ page }) => {
  test.setTimeout(180_000);
  const { held } = await holdStay(page);
  await page.goto(`/checkout/hotel/${held.id}`);
  await acceptPolicies(page);
  await fillCard(page, "4000000000009995");
  await payButton(page).click();
  await expect(page.getByRole("alert").filter({ hasText: /insufficient funds/i })).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await details(page.request, "hotel", held.id)).payment?.status, { timeout: 60_000 }).toBe("failed");
  expect((await details(page.request, "hotel", held.id)).status).toBe("pending_payment");
});

// source: Excel PAY-01 + Stripe test cards 4000 0027 6000 3184 (3DS). The challenge frames are found by searching every
// frame for the Complete / Fail button (selector guessed).
test("BK-11 3DS card 3184: Complete confirms the reservation", async ({ page }) => {
  test.setTimeout(240_000);
  const { held } = await holdStay(page);
  await page.goto(`/checkout/hotel/${held.id}`);
  await acceptPolicies(page);
  await fillCard(page, "4000002760003184");
  await payButton(page).click();
  await threeDs(page, "Complete");
  await expect(page).toHaveURL(new RegExp(`/checkout/hotel/${held.id}/done$`), { timeout: 90_000 });
  expect((await details(page.request, "hotel", held.id)).status).toBe("confirmed");
});

test("BK-11 3DS card 3184: Fail authentication shows an error and the reservation stays Pending Payment", async ({ page }) => {
  test.setTimeout(240_000);
  const { held } = await holdStay(page);
  await page.goto(`/checkout/hotel/${held.id}`);
  await acceptPolicies(page);
  await fillCard(page, "4000002760003184");
  await payButton(page).click();
  await threeDs(page, "Fail");
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toBeVisible({ timeout: 60_000 });
  expect((await details(page.request, "hotel", held.id)).status).toBe("pending_payment");
  void waitForStatus;
});

// source: Excel FLT-22 / HTL-18 "after the hold expires the booking cannot be paid" (F-fe-hotels-7). Only the browser
// side: the page clock is moved 11 minutes, so the page must show the expired state without a chance to pay. The real
// backend expiry (booking Expired, seats released, intent cancelled) is in p7-bookings-slow.spec.ts (BK-12 slow).
test("BK-12 UI: when the hold runs out on the payment page the card form is replaced by the expired state with a link to search again", async ({ page }) => {
  const held = await holdOne(page.request, await nextFlight(page));
  await page.clock.install();
  await page.goto(`/checkout/flight/${held.id}`);
  await acceptPolicies(page);
  await expect(payButton(page)).toBeVisible();
  await page.clock.fastForward("11:00");
  await expect(page.getByText("Your hold has expired, so this booking can no longer be paid.")).toBeVisible();
  await expect(payButton(page)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Search again" })).toHaveAttribute("href", "/flights");
});

// source: not in source (Q0): F-p5-3 "checkout 5.2 s" is a finding about speed; the spec has no limit. Reported only.
test("BK-25 timing of /checkout/flight/<id> and /flights/<id>/book on the production build (3 runs, reported not asserted)", async ({ page }, testInfo) => {
  const flight = await nextFlight(page);
  const held = await holdOne(page.request, flight);
  const timings: string[] = [];
  for (const path of [`/checkout/flight/${held.id}`, `/flights/${flight.id}/book?cabinClass=${flight.cabinClass}&adults=1`]) {
    for (let run = 1; run <= 3; run++) {
      await page.goto(path, { waitUntil: "load" });
      const t = await page.evaluate(
        () => new Promise<{ ttfb: number; lcp: number }>((resolve) => {
          const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
          new PerformanceObserver((list) => resolve({ ttfb: nav.responseStart, lcp: list.getEntries().at(-1)!.startTime })).observe({ type: "largest-contentful-paint", buffered: true });
        }),
      );
      timings.push(`${path.split("?")[0]} run ${run}: TTFB ${Math.round(t.ttfb)} ms, LCP ${Math.round(t.lcp)} ms`);
    }
  }
  testInfo.annotations.push({ type: "BK-25 timings", description: timings.join(" | ") });
  console.log(timings.join("\n"));
});
