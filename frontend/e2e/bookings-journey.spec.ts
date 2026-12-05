// The whole booking journey in a real browser against the real backend as demo.user: hold -> accept the policies ->
// pay with Stripe's test card -> confirmation -> My bookings -> booking details -> cancel with the refund shown first.
// F-t-payments-bookings-27 (flights and hotels) and F-t-hotels-2 (confirmation, my reservations, cancel, review).
// Needs: the backend, the demo data (npm run seed:demo), STRIPE keys in test mode in backend/.env and
// frontend/.env.local, and `stripe listen --forward-to localhost:3000/api/payments/webhook` running: the booking is
// confirmed by the Stripe webhook only (PAY-01). Card data: Stripe's public test card 4242 4242 4242 4242.
// Each journey pays one booking and cancels it again, so the shared data ends as it began (the cancelled booking and its
// refund stay in the lists). They change shared data, so they run in the desktop project only.
import { expect, test, type Page } from "@playwright/test";
import { DEMO_USER, demoFlight, fillTestCard, freeStay, listedOnPage } from "./support/bookings";
import { loginAsDemo } from "./support/login";

const SKIP_MOBILE = "pays and cancels a real booking on the shared demo data: desktop project only";
const ACCEPT = "I have read and accept these policies";
// "pending" and "refunded" are both right a moment after the cancel: Stripe reports the refund status asynchronously
// (PAY-03 shows Pending, Refunded or Failed). Not in source (Q0): which one shows first.
const REFUND_BADGE = /^Refund(ed| pending)$/;

type Cancellation = { cancellable: boolean; refundPercentage: number; refundAmount: number };
type Details = {
  status: string;
  reference: string;
  totalAmount: number;
  payment: { status: string } | null;
  refund: { amount: number; refundPercentage: number; status: string } | null;
  cancellation: Cancellation;
};

/** Ticks the policies, pays with the test card and waits for the confirmation page of the booking. */
async function acceptAndPay(page: Page, kind: "flight" | "hotel", bookingId: string): Promise<void> {
  const checkbox = page.getByRole("checkbox", { name: ACCEPT });
  await expect(checkbox).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0); // PAY-02: blocked until accepted
  await checkbox.click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${kind}/${bookingId}$`));
  await expect(page.locator("#payment-title")).toBeVisible();
  await fillTestCard(page);
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  // The page polls the backend every 2 s for up to 60 s until the webhook has confirmed the booking.
  await expect(page).toHaveURL(new RegExp(`/checkout/${kind}/${bookingId}/done$`), { timeout: 90_000 });
}

/** Opens the cancel dialog, checks the refund it shows, confirms, and returns the booking as the API shows it after. */
async function cancelFromDetails(page: Page, kind: "flight" | "hotel", bookingId: string, before: Details): Promise<Details> {
  const noun = kind === "flight" ? "booking" : "reservation";
  await page.getByRole("button", { name: `Cancel ${noun}`, exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("heading", { name: `Cancel this ${noun}?` })).toBeVisible();
  // FLT-26 / HTL-21: the refund is shown before the user confirms
  const { refundPercentage, refundAmount } = before.cancellation;
  if (refundAmount > 0) await expect(dialog.getByText(`(${refundPercentage}%)`)).toBeVisible();
  else await expect(dialog.getByText("No refund (0%).")).toBeVisible();
  await dialog.getByRole("button", { name: `Cancel ${noun}`, exact: true }).click();
  await expect(page.getByText(kind === "flight" ? "Booking cancelled" : "Reservation cancelled")).toBeVisible();
  await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
  return (await (await page.request.get(`/api/${kind}-bookings/${bookingId}`)).json()) as Details;
}

/** After a cancel: the refund created equals the refund shown before, and the page shows its status. */
async function expectRefundAsPreviewed(page: Page, before: Details, after: Details): Promise<void> {
  expect(after.status).toBe("cancelled");
  if (before.cancellation.refundAmount > 0) {
    // source: Excel PAY-03 "for every cancellation with a positive refund amount ... record it, and show its status"
    expect(after.refund?.amount).toBe(before.cancellation.refundAmount);
    expect(after.refund?.refundPercentage).toBe(before.cancellation.refundPercentage);
    await expect(page.getByRole("region", { name: "Refund status" }).getByText(REFUND_BADGE)).toBeVisible();
  } else {
    expect(after.refund).toBeNull();
  }
}

// source: Excel FLT-22 hold; PAY-02 policies + acceptance before payment; PAY-01 Stripe test payment, confirmed by the
// webhook; FLT-23 confirmation + reference + e-ticket; FLT-25 My bookings Upcoming / Cancelled with the reference;
// FLT-26 cancel after viewing the refund from the airline's tiers, booking becomes Cancelled, refund created (PAY-03)
test("flight: hold, accept, pay, confirmation, My bookings, cancel", async ({ page, isMobile }) => {
  test.skip(isMobile, SKIP_MOBILE);
  test.setTimeout(180_000);
  // A flight 16 or more days ahead first: the demo airline's top tier then applies and the refund is positive.
  const flight = await demoFlight(page.request, 16).catch(() => demoFlight(page.request));
  await loginAsDemo(page, DEMO_USER);
  await page.goto(`/flights/${flight.id}/book?cabinClass=${flight.cabinClass}&adults=1`);
  const adult = page.getByRole("group", { name: "Adult 1" });
  await adult.getByLabel(/Full name/).fill("Mona Hassan");
  await adult.getByLabel(/Date of birth/).fill("1990-01-01");
  await adult.getByLabel(/Passport or ID number/).fill("A1234567");
  await page.getByRole("button", { name: "Continue" }).click();
  const hold = page.waitForResponse((r) => r.url().endsWith("/api/flight-bookings/hold") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Proceed to payment" }).click();
  const held = (await (await hold).json()) as { id: string; status: string };
  expect(held.status).toBe("pending_payment");

  await acceptAndPay(page, "flight", held.id);

  // Confirmation (FLT-23): the unique reference and the e-ticket
  await expect(page.getByRole("heading", { name: "Booking confirmed" })).toBeVisible();
  const reference = (await page.getByText("Booking reference:").locator("strong").textContent()) ?? "";
  expect(reference).toMatch(/\S/);
  await expect(page.getByRole("link", { name: "Download e-ticket (PDF)" })).toBeVisible();
  const paid = (await (await page.request.get(`/api/flight-bookings/${held.id}`)).json()) as Details;
  expect(paid.status).toBe("confirmed");
  expect(paid.reference).toBe(reference);
  expect(paid.payment?.status).toBe("succeeded");

  // My bookings -> Upcoming lists it with its reference and status
  await page.getByRole("main").getByRole("link", { name: "My bookings" }).click();
  await expect(page).toHaveURL(/\/bookings$/);
  const upcomingPage = await listedOnPage(page.request, "flight", "upcoming", held.id);
  expect(upcomingPage, "the booking is in the Upcoming list").not.toBeNull();
  await page.goto(`/bookings?type=flights&tab=upcoming&page=${upcomingPage}`);
  const row = page.locator(`a[href="/bookings/flights/${held.id}"]`);
  await expect(row).toContainText(reference);
  await expect(row).toContainText("Confirmed");
  await row.click();

  // Details -> cancel with the refund shown first
  await expect(page).toHaveURL(new RegExp(`/bookings/flights/${held.id}$`));
  await expect(page.getByText("Paid", { exact: true })).toBeVisible();
  const after = await cancelFromDetails(page, "flight", held.id, paid);
  await expectRefundAsPreviewed(page, paid, after);

  // Cancelled now, not Upcoming any more
  expect(await listedOnPage(page.request, "flight", "cancelled", held.id), "in the Cancelled list").not.toBeNull();
  expect(await listedOnPage(page.request, "flight", "upcoming", held.id), "gone from Upcoming").toBeNull();
});

// source: Excel HTL-16 / HTL-18 hold; PAY-02; PAY-01; HTL-17 confirmation with the reference; HTL-20 My reservations;
// HTL-21 cancel the whole reservation after viewing the refund, all its rooms are released for those dates, a refund is
// created (PAY-03); HTL-23 a review only after check-out, so none for a Confirmed or Cancelled reservation
test("hotel: hold, accept, pay, confirmation, My bookings, cancel and the room is free again", async ({ page, isMobile }) => {
  test.skip(isMobile, SKIP_MOBILE);
  test.setTimeout(180_000);
  // The last free stay; the PAY-02 test in payment.spec.ts takes the first one.
  const stay = await freeStay(page.request, "Demo Hotel Dubai", "dubai", true);
  const room = stay.rooms[0];
  await loginAsDemo(page, DEMO_USER);
  await page.goto(`/hotels/${stay.hotelId}/book?checkIn=${stay.checkIn}&checkOut=${stay.checkOut}&roomIds=${room.id}`);
  await page.getByRole("button", { name: "Continue" }).click();
  const hold = page.waitForResponse((r) => r.url().endsWith("/api/hotel-bookings") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Proceed to payment" }).click();
  const held = (await (await hold).json()) as { id: string; status: string };
  expect(held.status).toBe("pending_payment");

  await acceptAndPay(page, "hotel", held.id);

  // Confirmation (HTL-17): the unique reference, the hotel and the room
  await expect(page.getByRole("heading", { name: "Booking confirmed" })).toBeVisible();
  const reference = (await page.getByText("Booking reference:").locator("strong").textContent()) ?? "";
  expect(reference).toMatch(/\S/);
  await expect(page.getByText("Demo Hotel Dubai", { exact: true })).toBeVisible();
  await expect(page.getByText(`Room ${room.roomNumber} · ${room.type}`)).toBeVisible();
  const paid = (await (await page.request.get(`/api/hotel-bookings/${held.id}`)).json()) as Details;
  expect(paid.status).toBe("confirmed");
  expect(paid.reference).toBe(reference);
  expect(paid.payment?.status).toBe("succeeded");

  // My reservations -> Upcoming lists it
  await page.getByRole("main").getByRole("link", { name: "My bookings" }).click();
  await expect(page).toHaveURL(/\/bookings$/);
  const upcomingPage = await listedOnPage(page.request, "hotel", "upcoming", held.id);
  expect(upcomingPage, "the reservation is in the Upcoming list").not.toBeNull();
  await page.goto(`/bookings?type=hotels&tab=upcoming&page=${upcomingPage}`);
  const row = page.locator(`a[href="/bookings/hotels/${held.id}"]`);
  await expect(row).toContainText(reference);
  await expect(row).toContainText("Demo Hotel Dubai");
  await expect(row).toContainText("Confirmed");
  await row.click();

  // Details: no review yet, because the check-out has not passed (HTL-23)
  await expect(page).toHaveURL(new RegExp(`/bookings/hotels/${held.id}$`));
  await expect(page.getByText("You can review your stay after check-out.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Post review" })).toHaveCount(0);

  const after = await cancelFromDetails(page, "hotel", held.id, paid);
  await expectRefundAsPreviewed(page, paid, after);
  // A Cancelled reservation cannot be reviewed either
  await expect(page.getByRole("heading", { name: "Your review" })).toHaveCount(0);

  // HTL-21: the room is released for those dates
  const hotel = (await (await page.request.get(`/api/hotels/${stay.hotelId}?checkIn=${stay.checkIn}&checkOut=${stay.checkOut}`)).json()) as {
    availableRooms: { id: string }[];
  };
  expect(hotel.availableRooms.map((r) => r.id)).toContain(room.id);
  expect(await listedOnPage(page.request, "hotel", "cancelled", held.id), "in the Cancelled list").not.toBeNull();
  expect(await listedOnPage(page.request, "hotel", "upcoming", held.id), "gone from Upcoming").toBeNull();
});

// source: Excel HTL-23 "submit one rating (1-5) and an optional review ... per Completed reservation ... and later edit or
// delete it". Read-only on the seeded Completed stay of demo.traveler1 (npm run seed:demo, REVIEWS): the review is shown with
// Edit and Delete, Edit opens the form with the review and Cancel leaves it unchanged. Nothing is saved or deleted, so
// the hotel's average rating stays as the other specs read it. Writing a review needs a Completed stay without one: the
// seed has none for a demo account (see 06-tests-P6-11.md, Questions).
test("a Completed stay shows the user's review with Edit and Delete, and Edit opens the form", async ({ page }) => {
  await loginAsDemo(page, "demo.traveler1@yallaway.local");
  const list = (await (await page.request.get("/api/hotel-bookings?group=past")).json()) as { items: { id: string; status: string }[] };
  let found: { id: string; review: { rating: number; text: string | null } } | null = null;
  for (const item of list.items.filter((b) => b.status === "completed")) {
    const d = (await (await page.request.get(`/api/hotel-bookings/${item.id}`)).json()) as { review: { rating: number; text: string | null } | null };
    if (d.review) {
      found = { id: item.id, review: d.review };
      break;
    }
  }
  expect(found, "demo.traveler1 needs a Completed stay with a review: npm run seed:demo").not.toBeNull();

  await page.goto(`/bookings/hotels/${found!.id}`);

  await expect(page.getByRole("heading", { name: "Your review" })).toBeVisible();
  await expect(page.getByText("Completed", { exact: true })).toBeVisible();
  if (found!.review.text) await expect(page.getByText(found!.review.text, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Cancel (reservation|booking)$/ })).toHaveCount(0); // a Completed stay is not cancellable
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
  if (found!.review.text) await expect(page.getByRole("textbox")).toHaveValue(found!.review.text);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit" })).toBeVisible();
});
