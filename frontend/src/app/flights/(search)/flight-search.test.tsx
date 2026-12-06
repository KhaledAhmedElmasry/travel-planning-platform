// P-12 Flight search: results, empty state, choosing a cabin (to P-14), filter, sort and pages keep the search.
// Only the router (navigation) and browser APIs jsdom lacks are faked.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import type { FlightSearchItem } from "@/components/app/search/flight-result-card";
import type { FlightSearchParams } from "@/components/app/search/flight-search-form";
import { FlightFilters, FlightResults, type FlightPage } from "./flight-search";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.push.mockReset();
});

// source: Mock Data Airports.csv (official ids + time zones)
const CAI = { iataCode: "CAI", name: "Cairo International Airport", cityId: "cairo", cityName: "Cairo", countryCode: "EG", timeZone: "Africa/Cairo" };
const DXB = { iataCode: "DXB", name: "Dubai International Airport", cityId: "dubai", cityName: "Dubai", countryCode: "AE", timeZone: "Asia/Dubai" };

const flight = (id: string, number: string, from = CAI, to = DXB): FlightSearchItem => ({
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
  cabins: [
    { cabinId: `${id}-e`, cabinClass: "economy", price: 15000, availableSeats: 60, freeBags: 1, maxBagWeightKg: 23, totalPrice: 30000, currency: "USD" },
    { cabinId: `${id}-b`, cabinClass: "business", price: 60000, availableSeats: 12, freeBags: 2, maxBagWeightKg: 32, totalPrice: 120000, currency: "USD" },
  ],
});
const page = (items: FlightSearchItem[], over: Partial<FlightPage> = {}): FlightPage => ({
  items,
  page: 1,
  pageSize: 10,
  total: items.length,
  totalPages: items.length ? 1 : 0,
  // PAY-04 + Q-G19-1: every search page carries the platform currency.
  currency: "USD",
  ...over,
});

const oneWay: FlightSearchParams = { tripType: "one_way", origin: "CAI", destination: "DXB", departureDate: "2027-03-01", adults: 2, children: 1, infants: 1 };
const roundTrip: FlightSearchParams = { ...oneWay, tripType: "round_trip", returnDate: "2027-03-08" };
const state = (initial: Partial<FlightSearchParams>) => ({ initial, filters: { minPrice: 10000 }, sort: { sortBy: "duration", sortOrder: "asc" as const } });
/** Clicks Select on the cabin row with this label (e.g. "Business") inside scope. */
const selectCabin = (scope: HTMLElement, label: string) => {
  const row = within(scope).getAllByRole("listitem").find((li) => within(li).queryAllByText(label).length > 0);
  fireEvent.click(within(row!).getByRole("button", { name: /select/i }));
};
const pushed = () =>Object.fromEntries(new URL(router.push.mock.calls[0][0] as string, "http://x").searchParams);

// source: Excel FLT-11 show "no flights found" when no match exists; GEN-04 friendly empty state; team leader (26 Nov): both texts
test("a one-way search with no match shows the empty state", () => {
  render(<FlightResults criteria={oneWay} {...state(oneWay)} result={page([])} />);

  expect(screen.getByText("No flights found")).toBeDefined();
  expect(screen.getByText("“Nothing here… try other dates?”")).toBeDefined();
});

// source: Excel FLT-12 (a) round trip; FLT-11 "no flights found"; team leader (26 Nov): both texts
test("a round trip with no outbound and no return flights shows the empty state", () => {
  render(<FlightResults criteria={roundTrip} {...state(roundTrip)} result={{ outbound: page([]), return: page([]) }} />);

  expect(screen.getByText("No flights found")).toBeDefined();
  expect(screen.getByText("“Nothing here… try other dates?”")).toBeDefined();
});

// source: Excel FLT-11 "list ... flights"
test("a one-way search lists every flight found", () => {
  render(<FlightResults criteria={oneWay} {...state(oneWay)} result={page([flight("f1", "DA101"), flight("f2", "DA103")])} />);

  expect(screen.getAllByRole("article").map((a) => within(a).getByRole("heading").textContent)).toEqual(["Demo Air · DA101", "Demo Air · DA103"]);
});

// source: Excel FLT-11 "allow the user to select a flight and cabin category to continue";
// team leader (26 Nov): P-14 URL /flights/{outboundId}/book?cabinClass=&adults=&children=&infants=;
// GEN-14 "return to previous pages ... without losing unrelated data": + search= (the P-12 query, for the back links;
// name not in source, Q0; assertion replaced by G18 F-fe-flights-3)
test("choosing a cabin of a one-way flight opens booking with the flight, cabin and passengers", () => {
  render(<FlightResults criteria={oneWay} {...state(oneWay)} result={page([flight("f1", "DA101")])} />);

  selectCabin(document.body, "Business");

  expect(router.push).toHaveBeenCalledTimes(1);
  const url = new URL(router.push.mock.calls[0][0] as string, "http://x");
  expect(url.pathname).toBe("/flights/f1/book");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    cabinClass: "business",
    adults: "2",
    children: "1",
    infants: "1",
    search: "tripType=one_way&origin=CAI&destination=DXB&departureDate=2027-03-01&adults=2&children=1&infants=1&minPrice=10000&sortBy=duration&sortOrder=asc",
  });
});

// source: Excel FLT-12 (a) round trip outbound and return booked as one booking;
// team leader (26 Nov): P-14 URL plus returnFlightId=&returnCabinClass=; GEN-14 + search= (Q0; replaced by G18 F-fe-flights-3)
test("a round trip continues to booking with both flights and cabins", () => {
  render(
    <FlightResults
      criteria={roundTrip}
      {...state(roundTrip)}
      result={{ outbound: page([flight("out1", "DA101")]), return: page([flight("ret1", "DA102", DXB, CAI)]) }}
    />,
  );
  const outbound = screen.getByRole("region", { name: "Outbound" });
  const back = screen.getByRole("region", { name: "Return" });

  selectCabin(outbound, "Economy");
  expect(screen.getByRole("button", { name: "Continue" }).hasAttribute("disabled")).toBe(true);
  selectCabin(back, "Business");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));

  const url = new URL(router.push.mock.calls[0][0] as string, "http://x");
  expect(url.pathname).toBe("/flights/out1/book");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    cabinClass: "economy",
    adults: "2",
    children: "1",
    infants: "1",
    returnFlightId: "ret1",
    returnCabinClass: "business",
    search:
      "tripType=round_trip&origin=CAI&destination=DXB&departureDate=2027-03-01&returnDate=2027-03-08&adults=2&children=1&infants=1&minPrice=10000&sortBy=duration&sortOrder=asc",
  });
});

// source: Excel GEN-05 page size 10; FLT-15 "preserving the other search criteria"; GEN-14 go back "without losing unrelated data"
test("the page links keep the search, the filter and the sort", () => {
  const ten = Array.from({ length: 10 }, (_, i) => flight(`f${i}`, `DA${100 + i}`));
  render(<FlightResults criteria={oneWay} {...state(oneWay)} result={page(ten, { total: 25, totalPages: 3 })} />);

  const link = screen.getByRole("link", { name: "2" });
  expect(Object.fromEntries(new URL(link.getAttribute("href")!, "http://x").searchParams)).toEqual({
    tripType: "one_way",
    origin: "CAI",
    destination: "DXB",
    departureDate: "2027-03-01",
    adults: "2",
    children: "1",
    infants: "1",
    minPrice: "10000",
    sortBy: "duration",
    sortOrder: "asc",
    page: "2",
  });
});

// source: Excel FLT-15 "sort results by price, duration or departure time" while "preserving the other search criteria"
test("changing the sort keeps the search and the filter and starts again on page 1", async () => {
  render(<FlightResults criteria={oneWay} {...state(oneWay)} result={page([flight("f1", "DA101")])} />);

  fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: /^price: high to low/i }));

  expect(pushed()).toEqual({
    tripType: "one_way",
    origin: "CAI",
    destination: "DXB",
    departureDate: "2027-03-01",
    adults: "2",
    children: "1",
    infants: "1",
    minPrice: "10000",
    sortBy: "price",
    sortOrder: "desc",
  });
});

// source: Excel FLT-15 "sort results by price, duration or departure time"; the Excel names no default, so the
// API contract applies: openapi GET /api/flights/search sortBy "Defaults to `departure_time`", sortOrder "Defaults to `asc`".
// With no sort in the URL nothing is sent, so the box must name the order the list really has (bug A-C06).
test("with no sort chosen the sort box shows the API default order, departure earliest", () => {
  render(<FlightResults criteria={oneWay} {...state(oneWay)} sort={undefined} result={page([flight("f1", "DA101")])} />);

  expect(screen.getByRole("combobox").textContent).toBe("Departure: earliest");
});

// source: Excel FLT-15 "sort results by price, duration or departure time": a chosen sort is the one the box shows
test("a chosen sort is the one the sort box shows", () => {
  render(<FlightResults criteria={oneWay} {...state(oneWay)} sort={{ sortBy: "price", sortOrder: "desc" }} result={page([flight("f1", "DA101")])} />);

  expect(screen.getByRole("combobox").textContent).toBe("Price: high to low");
});

// source: Excel FLT-15 "filter flight results by an inclusive minimum and maximum price while preserving the other search criteria"
test("applying a price filter keeps every search criterion and the sort", () => {
  render(<FlightFilters {...state(roundTrip)} filters={{}} currency="USD" />);

  fireEvent.change(screen.getByRole("spinbutton", { name: /^max price/i }), { target: { value: "500" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));

  expect(pushed()).toEqual({
    tripType: "round_trip",
    origin: "CAI",
    destination: "DXB",
    departureDate: "2027-03-01",
    returnDate: "2027-03-08",
    adults: "2",
    children: "1",
    infants: "1",
    maxPrice: "50000",
    sortBy: "duration",
    sortOrder: "asc",
  });
});

const ret = (id: string, number: string) => flight(id, number, DXB, CAI);
const linkParams = (link: HTMLElement) => Object.fromEntries(new URL(link.getAttribute("href")!, "http://x").searchParams);

// source: Excel GEN-05 (Mandatory row 89) "paginate every list longer than 10 rows (page size 10)"; Q28 UI lists
// paginate; FLT-12 (a) "returning outbound and return options". The URL parameter name returnPage is not in source (Q0).
test("a round trip pages each list on its own: the return pager is under the return list", () => {
  const threeOut = [flight("o1", "DA101"), flight("o2", "DA103"), flight("o3", "DA105")];
  const tenBack = Array.from({ length: 10 }, (_, i) => ret(`r${i}`, `DA${200 + i}`));
  render(
    <FlightResults
      criteria={roundTrip}
      {...state(roundTrip)}
      result={{ outbound: page(threeOut), return: page(tenBack, { total: 12, totalPages: 2 }) }}
    />,
  );

  const outbound = screen.getByRole("region", { name: "Outbound" });
  const back = screen.getByRole("region", { name: "Return" });
  expect(within(outbound).queryByRole("navigation")).toBeNull();
  expect(linkParams(within(back).getByRole("link", { name: "2" }))).toEqual({
    tripType: "round_trip",
    origin: "CAI",
    destination: "DXB",
    departureDate: "2027-03-01",
    returnDate: "2027-03-08",
    adults: "2",
    children: "1",
    infants: "1",
    minPrice: "10000",
    sortBy: "duration",
    sortOrder: "asc",
    returnPage: "2",
  });
});

// source: Excel GEN-05 page size 10; GEN-14 "without losing unrelated data" (paging one list keeps the other list's page)
test("paging the outbound list keeps the page of the return list", () => {
  const tenOut = Array.from({ length: 10 }, (_, i) => flight(`o${i}`, `DA${100 + i}`));
  render(
    <FlightResults
      criteria={roundTrip}
      {...state(roundTrip)}
      result={{ outbound: page(tenOut, { total: 15, totalPages: 2 }), return: page([ret("r9", "DA299")], { page: 2, total: 11, totalPages: 2 }) }}
    />,
  );

  const outboundPager = within(screen.getByRole("region", { name: "Outbound" })).getByRole("navigation");
  const { page: outboundPage, returnPage } = linkParams(within(outboundPager).getByRole("link", { name: "2" }));
  expect([outboundPage, returnPage]).toEqual(["2", "2"]);
  const returnPager = within(screen.getByRole("region", { name: "Return" })).getByRole("navigation");
  const back = linkParams(within(returnPager).getByRole("link", { name: "1" }));
  expect([back.page, back.returnPage]).toEqual([undefined, undefined]);
});

// source: Excel GEN-14 (Mandatory row 102) "return to previous pages ... without losing unrelated data"; FLT-17 details page.
// The P-12 query rides along as search= (name not in source, Q0), so P-13's back link returns to the same results.
test("View details carries the current search, filter, sort and page", () => {
  render(<FlightResults criteria={oneWay} {...state(oneWay)} result={page([flight("f1", "DA101")], { page: 2, total: 11, totalPages: 2 })} />);

  const url = new URL(screen.getByRole("link", { name: "View details" }).getAttribute("href")!, "http://x");
  expect(url.pathname).toBe("/flights/f1");
  expect(url.searchParams.get("search")).toBe(
    "tripType=one_way&origin=CAI&destination=DXB&departureDate=2027-03-01&adults=2&children=1&infants=1&minPrice=10000&sortBy=duration&sortOrder=asc&page=2",
  );
});

// source: Excel GEN-14 (same as above), round trip lists (FLT-12 (a)) keep both pages
test("View details in a round trip carries both list pages", () => {
  render(
    <FlightResults
      criteria={roundTrip}
      {...state(roundTrip)}
      result={{ outbound: page([flight("o1", "DA101")]), return: page([ret("r1", "DA201")], { page: 2, total: 11, totalPages: 2 }) }}
    />,
  );

  const link = within(screen.getByRole("region", { name: "Outbound" })).getByRole("link", { name: "View details" });
  const search = new URLSearchParams(new URL(link.getAttribute("href")!, "http://x").searchParams.get("search")!);
  expect([search.get("page"), search.get("returnPage")]).toEqual([null, "2"]);
});

// source: Excel FLT-15 "filter flight results by an inclusive minimum and maximum price"; GEN-15 "understandable labels".
// Which price is filtered is not in source (Q0): the backend filters the cabin fare per person, while each result's
// large price is the total for all passengers, so the filter says it is per person.
test("the price filter says the prices are the fare per person", () => {
  render(<FlightFilters {...state(oneWay)} currency="USD" />);

  expect(within(screen.getByRole("form", { name: "Filters" }).parentElement!).getByText("Prices are the fare per person.")).toBeDefined();
});
