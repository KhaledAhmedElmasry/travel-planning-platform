// P-13 Flight details server page: the back link and the Book links keep the search (GEN-14). The page is
// rendered directly (it is an async function); the session, the backend call and the shell are faked.
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const backendFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendFetch }));
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => null, getUnreadCount: async () => 0 }));
vi.mock("@/components/layout/public-shell", () => ({ PublicShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));

import Page from "./page";

afterEach(() => {
  cleanup();
  backendFetch.mockReset();
});

// source: openapi GET /api/flights/{id} FlightDetails (shape only); Mock Data UPDATED.xlsx Airports CAI, DXB
const airport = (iataCode: string, name: string, timeZone: string) => ({ iataCode, name, cityId: "c", countryCode: "EG", timeZone });
const FLIGHT = {
  id: "f1",
  airline: { id: "a1", name: "Nile Air", code: "NA", logoUrl: null },
  flightNumber: "NA101",
  status: "scheduled",
  departureAirport: airport("CAI", "Cairo International Airport", "Africa/Cairo"),
  arrivalAirport: airport("DXB", "Dubai International Airport", "Asia/Dubai"),
  departureAt: "2027-03-01T08:00:00.000Z",
  arrivalAt: "2027-03-01T11:30:00.000Z",
  durationMinutes: 210,
  cabins: [{ cabinId: "c1", cabinClass: "economy", price: 15000, seatsRemaining: 60, soldOut: false, freeBags: 1, maxBagWeightKg: 23 }],
  extraBaggage: { extraBagPrice: 5000, maxExtraBagsPerPassenger: 2 },
  cancellationPolicy: { tiers: [], note: null },
  bookable: true,
  bookableReason: null,
  currency: "USD",
};
const SEARCH = "tripType=one_way&origin=CAI&destination=DXB&departureDate=2027-03-01&adults=2&children=0&infants=0&maxPrice=50000&sortBy=duration&sortOrder=asc&page=2";

async function show(searchParams: Record<string, string>) {
  backendFetch.mockResolvedValue(Response.json(FLIGHT));
  render(await Page({ params: Promise.resolve({ id: "f1" }), searchParams: Promise.resolve(searchParams) }));
}

// source: Excel GEN-14 (Mandatory row 102) "return to previous pages ... without losing unrelated data"
test("the Flight search back link returns to the same search, filter, sort and page", async () => {
  await show({ search: SEARCH });

  expect(screen.getByRole("link", { name: "Flight search" }).getAttribute("href")).toBe(`/flights?${SEARCH}`);
});

// source: Excel GEN-14 (same); P-14's own back links need the search too, so Book carries it (Q0: search=)
test("Book keeps the search for the booking page's back links", async () => {
  await show({ search: SEARCH });

  const url = new URL(screen.getByRole("link", { name: "Book Economy" }).getAttribute("href")!, "http://x");
  expect(url.pathname).toBe("/flights/f1/book");
  expect(Object.fromEntries(url.searchParams)).toEqual({ cabinClass: "economy", search: SEARCH });
});

// source: Excel GEN-14; opened without a search (e.g. a shared link): the search page itself
test("without a search the back link goes to the empty flight search and Book has only the cabin", async () => {
  await show({});

  expect(screen.getByRole("link", { name: "Flight search" }).getAttribute("href")).toBe("/flights");
  expect(screen.getByRole("link", { name: "Book Economy" }).getAttribute("href")).toBe("/flights/f1/book?cabinClass=economy");
});
