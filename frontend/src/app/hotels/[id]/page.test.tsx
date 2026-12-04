// P-18 Hotel details server page: what the page hands each review's Report button. The page is rendered directly
// (it is an async function); the session, the backend calls, the shell and the browser-side parts are faked.
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ user: null as null | { id: string; name: string; email: string; role: string } }));
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => session.user, getUnreadCount: async () => 0 }));
const backendJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson, backendFetch: vi.fn() }));
vi.mock("./hotel", () => ({ getHotel: async () => HOTEL }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));
vi.mock("@/components/layout/public-shell", () => ({ PublicShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("./back-link", () => ({ BackLink: () => null }));
vi.mock("./review-admin-actions", () => ({ ReviewAdminActions: () => null }));
vi.mock("@/components/app/hotels/hotel-gallery", () => ({ HotelGallery: () => null }));
vi.mock("@/components/app/shared/favourite-button", () => ({ FavouriteButton: () => null }));
vi.mock("@/components/app/report-button", () => ({
  ReportButton: ({ contentType, contentId, guest }: { contentType: string; contentId: string; guest?: boolean }) => (
    <span data-testid="report" data-type={contentType} data-id={contentId} data-guest={String(guest ?? false)} />
  ),
}));

import Page from "./page";

afterEach(() => {
  cleanup();
  backendJson.mockReset();
  session.user = null;
});

// openapi GET /api/hotels/{id} (shape only); Mock Data UPDATED.xlsx Countries EG Egypt
const HOTEL = {
  id: "h1", name: "Nile View", address: "1 Corniche", cityId: "c1", countryCode: "EG", description: "On the river",
  starRating: 4, photos: [], amenities: [], checkInTime: "14:00", checkOutTime: "12:00", cancellationTiers: [],
  averageRating: 4, ratingCount: 1,
};
const REVIEWS = {
  items: [{ id: "r1", rating: 4, text: "Nice", author: { name: "Mona" }, date: "2026-11-01T00:00:00.000Z", reply: null, hidden: false }],
  averageRating: 4, ratingCount: 1, page: 1, pageSize: 10, total: 1, totalPages: 1,
};

function backend() {
  backendJson.mockImplementation(async (path: string) =>
    path.includes("/reviews") ? REVIEWS : { items: [], totalPages: 1 });
}

const renderPage = async () =>
  render(await Page({ params: Promise.resolve({ id: "h1" }), searchParams: Promise.resolve({}) }));

// source: Excel ACC-10 (Mandatory row 9) "send a guest who attempts a restricted action ... to login and return them
// to that action afterwards"; GEN-09 (row 93) "allow a registered user to report a post, comment, review or
// itinerary"; audit F-p5-5 (the Report button sends a guest to login when it is told the viewer is a guest)
test("for a guest, each review's Report button is told the viewer is a guest, so it goes to login", async () => {
  backend();
  await renderPage();

  const report = screen.getByTestId("report");
  expect(report.getAttribute("data-type")).toBe("review");
  expect(report.getAttribute("data-id")).toBe("r1");
  expect(report.getAttribute("data-guest")).toBe("true");
});

// source: Excel GEN-09 (Mandatory row 93) "allow a registered user to report ... review ... with a reason"
test("for a logged-in user, each review's Report button opens the report form (not a guest)", async () => {
  session.user = { id: "u1", name: "Mona", email: "m@x.io", role: "user" };
  backend();
  await renderPage();

  expect(screen.getByTestId("report").getAttribute("data-guest")).toBe("false");
});
