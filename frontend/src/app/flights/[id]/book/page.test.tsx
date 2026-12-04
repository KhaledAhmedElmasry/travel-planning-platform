// P-14 Book a flight server page: its back links keep the P-12 search (GEN-14). The page is rendered directly
// (it is an async function); the session, the backend call, the shell and the wizard are faked.
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const backendFetch = vi.hoisted(() => vi.fn());
const summaryProps = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendFetch }));
vi.mock("@/lib/server/session", () => ({ requireUser: async () => USER, getUnreadCount: async () => 0 }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/app/flights/flight-booking-summary", () => ({
  FlightBookingSummary: (props: { searchHref: string }) => {
    summaryProps(props);
    return <p>wizard</p>;
  },
}));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
  redirect: (href: string) => { throw new Error(`NEXT_REDIRECT ${href}`); },
}));

import Page from "./page";

const USER = { id: "u1", name: "Traveller", email: "u@x.io", role: "user", mustChangePassword: false };

afterEach(() => {
  cleanup();
  backendFetch.mockReset();
  summaryProps.mockReset();
});

// source: openapi GET /api/flights/{id} FlightDetails (shape only); Mock Data UPDATED.xlsx Airports CAI, DXB
const airport = (iataCode: string, timeZone: string) => ({ iataCode, name: iataCode, timeZone });
const flight = (over: object = {}) => ({
  id: "f1",
  airline: { name: "Nile Air" },
  flightNumber: "NA101",
  departureAirport: airport("CAI", "Africa/Cairo"),
  arrivalAirport: airport("DXB", "Asia/Dubai"),
  departureLocal: "2027-03-01T10:00:00",
  departureAt: "2027-03-01T08:00:00.000Z",
  arrivalAt: "2027-03-01T11:30:00.000Z",
  cabins: [{ cabinClass: "economy", price: 15000, maxBagWeightKg: 23, soldOut: false }],
  extraBaggage: { extraBagPrice: 5000, maxExtraBagsPerPassenger: 2 },
  currency: "USD",
  bookable: true,
  bookableReason: null,
  ...over,
});
const SEARCH = "tripType=one_way&origin=CAI&destination=DXB&departureDate=2027-03-01&adults=1&children=0&infants=0&sortBy=price&sortOrder=desc&page=3";

async function show(query: Record<string, string>, data = flight()) {
  backendFetch.mockResolvedValue(Response.json(data));
  render(await Page({ params: Promise.resolve({ id: "f1" }), searchParams: Promise.resolve({ cabinClass: "economy", ...query }) }));
}

// source: Excel GEN-14 (Mandatory row 102) "return to previous pages ... without losing unrelated data"
test("the Flight details back link keeps the search", async () => {
  await show({ search: SEARCH });

  const url = new URL(screen.getByRole("link", { name: "Flight details" }).getAttribute("href")!, "http://x");
  expect(url.pathname).toBe("/flights/f1");
  expect(url.searchParams.get("search")).toBe(SEARCH);
});

// source: Excel GEN-14; FLT-22 #2 refused hold -> "Back to the search" (GEN-16 recovery) goes to the same results
test("the wizard's way back to the search is the same search", async () => {
  await show({ search: SEARCH });

  expect(summaryProps.mock.calls[0][0].searchHref).toBe(`/flights?${SEARCH}`);
});

// source: Excel FLT-30 / FLT-22 a flight that cannot be booked; GEN-14 + GEN-16 recovery "Search flights" keeps the search
test("a flight that can't be booked links to the same search", async () => {
  await show({ search: SEARCH }, flight({ bookable: false, bookableReason: "This flight has departed." }));

  expect(screen.getByRole("link", { name: "Search flights" }).getAttribute("href")).toBe(`/flights?${SEARCH}`);
});

// source: Excel GEN-14; opened without a search: the plain pages
test("without a search the links go to the plain details and search pages", async () => {
  await show({}, flight({ bookable: false, bookableReason: "This flight has departed." }));

  expect(screen.getByRole("link", { name: "Flight details" }).getAttribute("href")).toBe("/flights/f1");
  expect(screen.getByRole("link", { name: "Search flights" }).getAttribute("href")).toBe("/flights");
});
