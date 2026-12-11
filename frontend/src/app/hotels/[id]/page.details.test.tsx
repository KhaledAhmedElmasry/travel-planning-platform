// P-18 Hotel details (HTL-02, HTL-24). The page is rendered directly (it is an async function); the backend reads,
// the session, the shell and the interactive client parts (favourite, report, admin actions, back link, room list)
// are faked.
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { HotelDetails } from "./hotel";

const data = vi.hoisted(() => ({ hotel: null as unknown, reviews: null as unknown }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/components/layout/public-shell", () => ({ PublicShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/app/shared/favourite-button", () => ({ FavouriteButton: () => null }));
vi.mock("@/components/app/report-button", () => ({ ReportButton: () => null }));
vi.mock("./review-admin-actions", () => ({ ReviewAdminActions: () => null }));
vi.mock("./back-link", () => ({ BackLink: () => null }));
vi.mock("@/components/app/hotels/room-selection-list", () => ({ RoomSelectionList: () => null }));
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => null, getUnreadCount: async () => 0 }));
vi.mock("./hotel", () => ({ getHotel: async () => data.hotel }));
vi.mock("@/lib/server/backend", () => ({
  backendFetch: vi.fn(),
  backendJson: async (path: string) => (path.includes("/reviews") ? data.reviews : { items: [], totalPages: 1 }),
}));

import Page from "./page";

const ID = "665f1c2a9b1e8a0012345678";
// field names: openapi GET /api/hotels/{id} (HotelDetails) and GET /api/hotels/{id}/reviews
const hotel = (over: Partial<HotelDetails> = {}): HotelDetails => ({
  id: ID,
  name: "Nile View Hotel",
  address: "1 Corniche St",
  cityId: "c1",
  countryCode: "EG",
  description: "By the river.",
  starRating: 4,
  photos: [],
  amenities: [],
  checkInTime: "14:00",
  checkOutTime: "12:00",
  cancellationTiers: [],
  averageRating: 0,
  ratingCount: 0,
  ...over,
});
const reviews = (averageRating: number, ratingCount: number) => ({ items: [], averageRating, ratingCount, page: 1, pageSize: 10, total: 0, totalPages: 1 });

async function show(details: HotelDetails) {
  data.hotel = details;
  data.reviews = reviews(details.averageRating, details.ratingCount);
  render(await Page({ params: Promise.resolve({ id: ID }), searchParams: Promise.resolve({}) }));
}
const overview = () => screen.getByRole("heading", { name: "About this hotel" }).closest("section")!;
const reviewsSection = () => screen.getByRole("heading", { name: "Reviews" }).closest("section")!;

beforeEach(() => {
  data.hotel = null;
  data.reviews = null;
});
afterEach(cleanup);

// source: Excel HTL-02 (Mandatory row 37) "showing ... cancellation policy"; HTL-10 (row 44) "applied with the same selection
// rule as FLT-09"; FLT-09 (row 24) "if no tier applies, the refund is 0%". Text: Q0, same wording as the checkout
// policy step (policy-acceptance.tsx) and the flight details panel.
test("a hotel with no cancellation tiers shows that there is no refund", async () => {
  await show(hotel({ cancellationTiers: [] }));

  expect(overview().textContent).toContain("Cancellation policyNo refund on cancellation.");
});

// source: Excel HTL-02 "cancellation policy"; HTL-10 tiers (days before check-in + refund percentage)
test("a hotel with cancellation tiers lists each tier", async () => {
  await show(hotel({ cancellationTiers: [{ daysBefore: 7, refundPercentage: 100 }, { daysBefore: 2, refundPercentage: 50 }] }));

  const policy = within(overview()).getByRole("heading", { name: "Cancellation policy" }).parentElement!;
  expect(within(policy).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["7 days before check-in: 100% refund", "2 days before check-in: 50% refund"]);
  expect(policy.textContent).not.toContain("No refund on cancellation.");
});

// source: Excel HTL-10 (Mandatory row 44) "applied with the same selection rule as FLT-09"; FLT-09 (row 24) "if no
// tier applies, the refund is 0%". Wording: the checkout policy step (policy-acceptance.tsx, PR #490).
test("a hotel whose lowest tier is above 0 days says there is no refund below it", async () => {
  await show(hotel({ cancellationTiers: [{ daysBefore: 7, refundPercentage: 100 }, { daysBefore: 2, refundPercentage: 50 }] }));

  const policy = within(overview()).getByRole("heading", { name: "Cancellation policy" }).parentElement!;
  expect(within(policy).queryByText("Less than 2 days before check-in: no refund")?.textContent).toBe("Less than 2 days before check-in: no refund");
});

// source: Excel FLT-09 "threshold (integer >=0)": with a 0-day tier some tier always applies, so no 0% line
test("a hotel with a 0-day tier shows no 'no refund' line", async () => {
  await show(hotel({ cancellationTiers: [{ daysBefore: 0, refundPercentage: 20 }] }));

  const policy = within(overview()).getByRole("heading", { name: "Cancellation policy" }).parentElement!;
  expect(policy.textContent).not.toContain("Less than");
});

// source: Excel HTL-02 sc. 6 "Hotel with no reviews -> shows no rating"; HTL-24 average shown with no ratings is
// UNSPECIFIED -> Q0 consistent: the same "No ratings yet" as the search result card (hotel-result-card.tsx)
test("an unrated hotel shows 'No ratings yet' and no 0.0 average", async () => {
  await show(hotel({ averageRating: 0, ratingCount: 0 }));

  expect(overview().textContent).toContain("No ratings yet");
  expect(overview().textContent).not.toContain("0.0");
  expect(reviewsSection().textContent).toContain("No ratings yet");
  expect(reviewsSection().textContent).not.toContain("0.0");
});

// source: Excel HTL-24 (Mandatory row 55) "view a hotel's average rating, number of ratings"
test("a hotel with ratings shows the average and the number of ratings", async () => {
  await show(hotel({ averageRating: 4.5, ratingCount: 2 }));

  expect(overview().textContent).toContain("4.5");
  expect(overview().textContent).toContain("(2 ratings)");
  expect(overview().textContent).not.toContain("No ratings yet");
  expect(reviewsSection().textContent).toContain("4.5 average from 2 ratings.");
});

// source: Excel HTL-10 tiers (boundary: a single tier is listed, not replaced by the no-refund line)
test("a hotel with one cancellation tier lists it", async () => {
  await show(hotel({ cancellationTiers: [{ daysBefore: 0, refundPercentage: 20 }] }));

  const policy = within(overview()).getByRole("heading", { name: "Cancellation policy" }).parentElement!;
  expect(within(policy).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["0 days before check-in: 20% refund"]);
  expect(policy.textContent).not.toContain("No refund on cancellation.");
});
