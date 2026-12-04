// P-38 Manage flight server page (FLT-04, FLT-05, FLT-06, FLT-30). The page is rendered directly (it is an
// async function); the session, the backend calls, the router and the shell are faked.
import { cleanup, render, screen, within } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const backendFetch = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
const notFound = vi.hoisted(() => vi.fn(() => { throw new Error("NEXT_NOT_FOUND"); }));
vi.mock("@/lib/server/backend", () => ({ backendFetch }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
const airlineIsActive = vi.hoisted(() => vi.fn<(airlineId: string) => Promise<boolean>>(async () => true));
vi.mock("@/lib/server/airline-status", () => ({ airlineIsActive }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }), notFound }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import Page, { metadata } from "./page";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T10:00:00.000Z"));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  backendFetch.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
  notFound.mockClear();
  airlineIsActive.mockClear();
});

const MODERATOR = { id: "m1", name: "Airline Mod", email: "mod@x.io", role: "airline_moderator", airlineId: "a1", mustChangePassword: false };
// source: Mock Data Airports.csv (official ids and time zones)
const CAI = { iataCode: "CAI", name: "Cairo International Airport", cityId: "cairo", countryCode: "EG", timeZone: "Africa/Cairo" };
const DXB = { iataCode: "DXB", name: "Dubai International Airport", cityId: "dubai", countryCode: "AE", timeZone: "Asia/Dubai" };
const AIRPORTS = [{ ...CAI, cityName: "Cairo" }, { ...DXB, cityName: "Dubai" }];
// source: openapi GET /api/flights/{id} 200 example (FlightDetails: airports as objects, public cabin view)
const DETAILS = {
  id: "f1", flightNumber: "MS911", status: "scheduled", departureAirport: CAI, arrivalAirport: DXB,
  departureLocal: "2027-03-01T14:30", arrivalLocal: "2027-03-01T20:05",
  departureAt: "2027-03-01T12:30:00.000Z", arrivalAt: "2027-03-01T16:05:00.000Z",
  cabins: [{ cabinId: "c1", cabinClass: "economy", price: 25000, seatsRemaining: 120, soldOut: false, freeBags: 1, maxBagWeightKg: 23 }],
  currency: "USD",
};
// source: openapi AirlineFlightListItem (the Flight with its full cabin inventory, plus hasBookings and currency);
// cabin values from the POST /api/flights/{id}/cabins 201 example
const ITEM = {
  id: "f1", airlineId: "a1", flightNumber: "MS911", departureAirport: "CAI", arrivalAirport: "DXB",
  departureTimeZone: "Africa/Cairo", arrivalTimeZone: "Asia/Dubai",
  departureLocal: "2027-03-01T14:30", arrivalLocal: "2027-03-01T20:05",
  departureAt: "2027-03-01T12:30:00.000Z", arrivalAt: "2027-03-01T16:05:00.000Z", durationMinutes: 215,
  status: "scheduled",
  cabins: [{ id: "c1", cabinClass: "economy", seats: 150, bookedSeats: 2, heldSeats: 1, availableSeats: 147, price: 25000, freeBags: 1, maxBagWeightKg: 23 }],
  hasBookings: false, currency: "USD",
};

/** Answers each backend path; `details` and `list` replace the defaults. */
function backend({ details = json(DETAILS), list = () => json({ items: [ITEM], page: 1, totalPages: 1 }) }: {
  details?: Response | Promise<Response>;
  list?: (page: number) => Response;
} = {}) {
  backendFetch.mockImplementation((path: string) => {
    const page = Number(new URLSearchParams(path.split("?")[1]).get("page"));
    if (path.startsWith("/api/flights/")) return Promise.resolve(details);
    if (path.startsWith("/api/airlines/")) return Promise.resolve(list(page));
    if (path.startsWith("/api/airports")) return Promise.resolve(json({ items: AIRPORTS, page: 1, totalPages: 1 }));
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}
function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

function suspenseOf(node: ReactNode): ReactElement<{ children: ReactElement; fallback: ReactNode }> | null {
  if (!isValidElement(node)) return null;
  const el = node as ReactElement<{ children?: ReactNode; fallback?: ReactNode }>;
  if (el.type === Suspense) return el as ReactElement<{ children: ReactElement; fallback: ReactNode }>;
  for (const kid of [el.props.children].flat()) {
    const found = suspenseOf(kid);
    if (found) return found;
  }
  return null;
}
async function page(user: object = MODERATOR, id = "f1") {
  requireUser.mockResolvedValue(user);
  getUnreadCount.mockResolvedValue(0);
  return Page({ params: Promise.resolve({ id }) });
}
/** Renders what the page streams in after loading (or the page itself when it has no Suspense boundary). */
async function showLoaded(id = "f1") {
  const tree = await page(MODERATOR, id);
  const boundary = suspenseOf(tree);
  if (!boundary) return void render(tree);
  const child = boundary.props.children;
  render(await (child.type as (p: unknown) => Promise<ReactNode>)(child.props));
}
const button = (name: string) => screen.queryByRole("button", { name });

// source: PDF .md roles table "Airline Moderator"; Excel FLT-04/05/06 actor
test("only airline moderators open the page", async () => {
  backend();
  await page();
  expect(requireUser.mock.calls).toEqual([[["airline_moderator"]]]);
});

// source: openapi GET /api/airlines/{id}/flights "hasBookings ... so its airports can no longer change (FLT-05)",
// "from"/"to" = local departure dates; lead note: P-38 reads hasBookings and cabins from this list
test("the flight is read from the airline's list for its local departure date", async () => {
  backend();
  await showLoaded();
  expect(backendFetch.mock.calls.map(([path]) => path)).toEqual([
    "/api/flights/f1",
    "/api/airlines/a1/flights?from=2027-03-01&to=2027-03-01&page=1",
    "/api/airports?page=1",
  ]);
});

// source: Excel GEN-05 (10 per page): the flight is found on a later page of the list
test("the flight is found on any page of the list", async () => {
  backend({
    list: (page) => json({ items: page === 1 ? [{ ...ITEM, id: "other" }] : [ITEM], page, totalPages: 2 }),
  });
  await showLoaded();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Flight MS911");
});

// source: Excel FLT-05 "Airports cannot be changed once the flight has any booking"; openapi hasBookings
test("with bookings the airports are locked and the times can still be changed", async () => {
  backend({ list: () => json({ items: [{ ...ITEM, hasBookings: true }], page: 1, totalPages: 1 }) });
  await showLoaded();
  expect((screen.getByRole("combobox", { name: /^departure airport/i }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("combobox", { name: /^arrival airport/i }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: /^departure date and time/i }) as HTMLButtonElement).disabled).toBe(false);
});

// source: Excel FLT-05 (without bookings the airports can change)
test("without bookings the airports can be changed", async () => {
  backend();
  await showLoaded();
  expect((screen.getByRole("combobox", { name: /^departure airport/i }) as HTMLButtonElement).disabled).toBe(false);
});

// source: lead note (cabins come from the airline list, which has the booked and held seats; FLT-05)
test("the cabins shown are the list's cabins with their booked and held seats", async () => {
  backend();
  await showLoaded();
  const economy = screen.getByRole("article", { name: "Economy" });
  expect(economy.textContent).toContain("2 booked");
  expect(economy.textContent).toContain("1 held");
});

// source: spec P-38 "Show a note that time changes notify passengers"; Excel FLT-05
test("a note says that time changes notify passengers", async () => {
  backend();
  await showLoaded();
  expect(screen.queryByText(/notify passengers with Confirmed bookings/)).not.toBeNull();
});

// source: Excel FLT-06 (cancel a Scheduled flight), FLT-30 (status shown)
test("a Scheduled flight can be edited and cancelled and shows its status", async () => {
  backend();
  await showLoaded();
  expect(button("Cancel flight")).not.toBeNull();
  expect(button("Save flight changes")).not.toBeNull();
  expect(within(screen.getByRole("region", { name: "Flight details" })).queryByText("Scheduled")).not.toBeNull();
});

// source: Excel FLT-30 "only Scheduled flights are searchable, editable or bookable"; FLT-06 "cancel a Scheduled flight"
test.each([
  ["cancelled", "Cancelled"],
  ["departed", "Departed"],
])("a %s flight is read-only: no edit, cabin, add or cancel action", async (status, label) => {
  backend({
    details: json({ ...DETAILS, status }),
    list: () => json({ items: [{ ...ITEM, status }], page: 1, totalPages: 1 }),
  });
  await showLoaded();
  expect(button("Cancel flight")).toBeNull();
  expect(button("Save flight changes")).toBeNull();
  expect(button("Save cabin changes")).toBeNull();
  expect(button("Add cabin")).toBeNull();
  expect(within(screen.getByRole("region", { name: "Flight details" })).queryByText(label)).not.toBeNull();
  expect(backendFetch.mock.calls.map(([path]) => path)).not.toContain("/api/airports?page=1");
});

// source: openapi GET /api/flights/{id} 404 "Flight not found."; Khaled decision 1 Dec 2026: a real HTTP 404, so the
// page calls notFound() itself, before any Suspense boundary (Next.js 16 docs, streaming guide "The HTTP contract")
test("an unknown flight shows the not found page", async () => {
  backend({ details: json({ statusCode: 404, message: "Flight not found." }, 404) });
  await expect(page()).rejects.toThrow("NEXT_NOT_FOUND");
  expect(notFound).toHaveBeenCalledTimes(1);
});

// source: Excel ACC-13 (a moderator manages exactly one airline): a flight of another airline is not in the list;
// Khaled decision 1 Dec 2026: a real HTTP 404, before any Suspense boundary
test("a flight that is not in the airline's list shows the not found page", async () => {
  backend({ list: () => json({ items: [], page: 1, totalPages: 1 }) });
  await expect(page()).rejects.toThrow("NEXT_NOT_FOUND");
  expect(notFound).toHaveBeenCalledTimes(1);
});

// source: openapi GET /api/flights/{id} 400 "The id is not a valid id"; Khaled decision 1 Dec 2026: a malformed id
// (this call has no query, so its 400 can only come from the id) shows the not-found page with a real HTTP 404
test("an invalid flight id shows the not found page", async () => {
  backend({ details: json({ statusCode: 400, message: "Invalid ObjectId" }, 400) });
  await expect(page(MODERATOR, "abc")).rejects.toThrow("NEXT_NOT_FOUND");
  expect(notFound).toHaveBeenCalledTimes(1);
});

// source: Excel GEN-16 error feedback with recovery
test.each([
  ["the flight cannot be reached", () => backend({ details: Promise.reject(new Error("not reachable")) })],
  ["the flight answers 500", () => backend({ details: json({ statusCode: 500 }, 500) })],
  ["the airline list answers 403", () => backend({ list: () => json({ statusCode: 403 }, 403) })],
])("when %s, an error and a way back are shown and no form", async (_case, arrange) => {
  arrange();
  await showLoaded();
  expect(screen.getByRole("alert")).not.toBeNull();
  expect(screen.getByRole("link", { name: "Back to all flights" }).getAttribute("href")).toBe("/airline/flights");
  expect(button("Save flight changes")).toBeNull();
  expect(button("Cancel flight")).toBeNull();
});

// source: Excel ACC-13 (a moderator manages exactly one airline); an account without one gets a message
test("an account without an airline sees a message and nothing is loaded", async () => {
  render(await page({ ...MODERATOR, airlineId: null }));
  expect(screen.queryByText("This airline moderator account is not linked to an airline.")).not.toBeNull();
  expect(backendFetch).not.toHaveBeenCalled();
});

// source: Excel GEN-16 loading feedback
test("a loading state is shown while the flight loads", async () => {
  backend();
  render(suspenseOf(await page())!.props.fallback);
  expect(screen.queryByRole("status", { name: "Loading flight details" })).not.toBeNull();
});

// source: Excel GEN-14 "return to previous pages"
test("the page leads back to all flights", async () => {
  backend();
  await showLoaded();
  expect(screen.getByRole("link", { name: "All flights" }).getAttribute("href")).toBe("/airline/flights");
});

// source: spec section 1 (dashboards are not indexed)
test("search engines do not index the page", () => {
  expect(metadata).toEqual({ title: "Manage flight", robots: { index: false } });
});

// source: Excel GEN-15 "clearly visible actions ... efficient workflows that minimize unnecessary steps"
// (F-fe-airline-7: the manage page had no link to its bookings); link text "View bookings" = the flights list's
// row link (not in source, Q0)
test.each([["scheduled"], ["departed"]])("a %s flight's page links to its bookings", async (status) => {
  backend({
    details: json({ ...DETAILS, status }),
    list: () => json({ items: [{ ...ITEM, status }], page: 1, totalPages: 1 }),
  });
  await showLoaded();
  expect(screen.getByRole("link", { name: "View bookings" }).getAttribute("href")).toBe("/airline/flights/f1/bookings");
});

// source: Excel ACC-15 "deactivate ... an airline"; Q0 (one behavior on every airline page, F-fe-airline-2); Khaled
// decision 2026-12-04 "Block all pages, but keep reservations" (only the bookings page P-39 stays open)
// The flight's GET answers 404 for a deactivated airline, so the page asks first and shows the message, not a 404.
test("a deactivated airline sees the deactivated message, not the not found page", async () => {
  airlineIsActive.mockResolvedValueOnce(false);
  backend({ details: json({ statusCode: 404, message: "Flight not found." }, 404) });
  await showLoaded();
  expect(airlineIsActive.mock.calls).toEqual([["a1"]]);
  expect(notFound).not.toHaveBeenCalled();
  expect(screen.queryByRole("heading", { level: 2, name: "Your airline is deactivated" })).not.toBeNull();
  expect(button("Save flight changes")).toBeNull();
  expect(button("Cancel flight")).toBeNull();
});
