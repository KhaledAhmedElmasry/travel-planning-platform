// P-12 Flight search server page (FLT-11, FLT-12, GEN-05). The page is rendered directly (it is an async
// function); the session, the backend calls, the router and the shell are faked.
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const backendFetch = vi.hoisted(() => vi.fn());
const backendJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendFetch, backendJson }));
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => null, getUnreadCount: async () => 0 }));
vi.mock("@/components/layout/public-shell", () => ({ PublicShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));

import Page from "./page";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  backendJson.mockResolvedValue({ items: [CAI, DXB], totalPages: 1 });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  backendFetch.mockReset();
  backendJson.mockReset();
});

// source: Mock Data UPDATED.xlsx Airports (CAI Africa/Cairo, DXB Asia/Dubai)
const CAI = { iataCode: "CAI", name: "Cairo International Airport", cityId: "cairo", countryCode: "EG", timeZone: "Africa/Cairo" };
const DXB = { iataCode: "DXB", name: "Dubai International Airport", cityId: "dubai", countryCode: "AE", timeZone: "Asia/Dubai" };
const flight = (id: string, number: string, from = CAI, to = DXB) => ({
  id,
  flightNumber: number,
  airline: { id: "a1", name: "Demo Air", code: "DA", logoUrl: null },
  departureAirport: from,
  arrivalAirport: to,
  departureLocal: "2027-03-01T10:00:00",
  arrivalLocal: "2027-03-01T15:30:00",
  departureAt: "2027-03-01T08:00:00.000Z",
  arrivalAt: "2027-03-01T11:30:00.000Z",
  durationMinutes: 210,
  cabins: [{ cabinId: `${id}-e`, cabinClass: "economy", price: 15000, availableSeats: 60, freeBags: 1, maxBagWeightKg: 23, totalPrice: 15000, currency: "USD" }],
});
const page = (items: object[], over: object = {}) => ({ items, page: 1, pageSize: 10, total: items.length, totalPages: 1, ...over });

const ROUND_TRIP = { tripType: "round_trip", origin: "CAI", destination: "DXB", departureDate: "2027-03-01", returnDate: "2027-03-08" };
const searchCalls = () =>
  backendFetch.mock.calls
    .map(([path]) => new URL(path as string, "http://x"))
    .filter((url) => url.pathname === "/api/flights/search")
    .map((url) => url.searchParams.get("page"));

// source: Excel GEN-05 (Mandatory row 89) page size 10, every list paginated; FLT-12 (a) outbound and return options.
// The backend takes one page for both lists, so the return list's own page is asked for in a second search (Q0).
test("a round trip on outbound page 1 and return page 2 shows outbound page 1 and return page 2", async () => {
  backendFetch.mockImplementation((path: string) => {
    const p = new URL(path, "http://x").searchParams.get("page");
    return Promise.resolve(
      p === "2"
        ? Response.json({ outbound: page([], { page: 2, total: 3 }), return: page([flight("r11", "DA211", DXB, CAI)], { page: 2, total: 11, totalPages: 2 }) })
        : Response.json({ outbound: page([flight("o1", "DA101")], { total: 1 }), return: page([flight("r1", "DA201", DXB, CAI)], { total: 11, totalPages: 2 }) }),
    );
  });

  render(await Page({ searchParams: Promise.resolve({ ...ROUND_TRIP, returnPage: "2" }) }));

  expect(searchCalls().sort()).toEqual(["2", null]);
  const headings = (name: string) => within(screen.getByRole("region", { name })).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
  expect(headings("Outbound")).toEqual(["Demo Air · DA101"]);
  expect(headings("Return")).toEqual(["Demo Air · DA211"]);
});

// source: Excel GEN-05; both lists on the same page need one search only (no unnecessary request, GEN-15 efficient workflows)
test("a round trip with both lists on the same page searches once", async () => {
  backendFetch.mockResolvedValue(Response.json({ outbound: page([flight("o1", "DA101")]), return: page([flight("r1", "DA201", DXB, CAI)]) }));

  render(await Page({ searchParams: Promise.resolve(ROUND_TRIP) }));

  expect(searchCalls()).toEqual([null]);
});

// source: Excel PAY-04 (Mandatory row 98) "All flight and hotel prices ... shall use a single platform currency";
// GEN-15 (row 103) "understandable labels"; Q-G19-1 answer (team leader, 4 Dec): the search response carries the
// platform currency at the top, so the price filter names it even when no flight matches (F-fe-flights-4).
// EGP here is a fake backend value, so the label can only come from the response's own `currency`.
test("with no flights found the price filter still names the platform currency from the search response", async () => {
  backendFetch.mockResolvedValue(Response.json(page([], { total: 0, totalPages: 0, currency: "EGP", message: "No flights found." })));

  render(await Page({ searchParams: Promise.resolve({ origin: "CAI", destination: "DXB", departureDate: "2027-03-01" }) }));

  const form = screen.getByRole("form", { name: "Filters" });
  expect(within(form).getByLabelText("Min price (EGP)")).toBeDefined();
  expect(within(form).getByLabelText("Max price (EGP)")).toBeDefined();
});

// source: as above (PAY-04, GEN-15, Q-G19-1); a round trip carries the currency on each list, here both empty.
test("a round trip with no flights still names the platform currency in the price filter", async () => {
  const empty = page([], { total: 0, totalPages: 0, currency: "EGP" });
  backendFetch.mockResolvedValue(Response.json({ outbound: empty, return: empty }));

  render(await Page({ searchParams: Promise.resolve(ROUND_TRIP) }));

  expect(within(screen.getByRole("form", { name: "Filters" })).getByLabelText("Min price (EGP)")).toBeDefined();
});
