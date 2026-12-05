// Phase 7 browser pass, area airline: the flights of the airline moderator (AL-10 .. AL-13, AL-15 .. AL-17, AL-19, AL-28).
// Sources: Excel FLT-03, FLT-04, FLT-05, FLT-29, FLT-30, GEN-05, GEN-06 (quoted in .claude/notes/full-audit/01a-mandatory-1.md
// and 01a-mandatory-2.md). Every flight is created by the test in the worker's OWN airline (support/p7-airline.ts) on routes
// RUH / DXB / HND (fixed UTC offsets +3 / +4 / +9, so local times are exact) and cancelled afterwards; Demo Air is never changed.
// Values the sources do not give are labelled "not in source (Q0)".
import { expect, test, type Page } from "@playwright/test";
import {
  adult,
  arrivalLocal,
  cancelFlights,
  createFlight,
  createFlights,
  detailsApi,
  fixtureDay,
  holdApi,
  isoDay,
  sessionAs,
} from "./support/p7-flights";
import {
  DEMO_AIR_MOD,
  loginOwn,
  newTravelerSession,
  pickDateTime,
  pickFormAirport,
  sharedAirline,
  localDate,
} from "./support/p7-airline";

const ECON = (seats: number, price = 20000) => [{ cabinClass: "economy", seats, price }];
const ROUTE = { from: "RUH", to: "DXB", time: "10:00", durationMin: 150 } as const;
const number = () => `DA${1000 + Math.floor(Math.random() * 8999)}`;
type FlightJson = { id: string; flightNumber: string; status: string; departureAt: string; arrivalAt: string; departureAirport: string; arrivalAirport: string; hasBookings?: boolean; airlineId: string };
type ListJson = { items: FlightJson[]; total: number; totalPages: number };
const iso = (date: string, time: string, offsetHours: number) => new Date(Date.parse(`${date}T${time}:00Z`) - offsetHours * 3_600_000).toISOString();

// source: Excel FLT-29 / FLT-30 (the airline's flights with their status), GEN-05 "paginate every list longer than 10 rows
// (page size 10)", ACC-11 own airline only. 11 own flights are created so that a second page exists whatever else the airline has.
test("AL-10 the flight list shows only the own airline's flights with their status, 10 per page, and a second page", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const made = await createFlights(page.request, Array.from({ length: 11 }, () => ({ ...ROUTE, dayOffset: fixtureDay(), cabins: [] })));
  try {
    const first = (await (await page.request.get(`/api/airlines/${a.airlineId}/flights?page=1`)).json()) as ListJson;
    expect(first.total).toBeGreaterThanOrEqual(11);
    for (const f of first.items) expect(f.airlineId, `${f.flightNumber} belongs to the own airline`).toBe(a.airlineId);
    const demo = await sessionAs(browser, baseURL, DEMO_AIR_MOD);
    const demoId = ((await (await demo.request.get("/api/auth/me")).json()) as { airlineId: string }).airlineId;
    expect((await page.request.get(`/api/airlines/${demoId}/flights`)).status(), "another airline's list").toBe(403);
    await demo.context.close();

    await page.goto("/airline/flights");
    const rows = page.getByRole("table", { name: "Airline flights" }).getByRole("row");
    await expect(rows).toHaveCount(11); // header + 10
    for (const f of first.items) await expect(rows.filter({ hasText: f.flightNumber }).first()).toContainText(/Scheduled|Cancelled|Departed/);
    await expect(page.getByText(`Showing 1–10 of ${first.total}`)).toBeVisible();
    await page.getByRole("navigation", { name: "Pagination" }).getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/page=2/);
    const expected = Math.min(10, first.total - 10);
    await expect(page.getByRole("table", { name: "Airline flights" }).getByRole("row")).toHaveCount(expected + 1);
    const second = (await (await page.request.get(`/api/airlines/${a.airlineId}/flights?page=2`)).json()) as ListJson;
    for (const f of second.items) await expect(page.getByRole("row").filter({ hasText: f.flightNumber }).first()).toBeVisible();
  } finally {
    await cancelFlights(page.request, made);
  }
});

// source: Excel FLT-03 "create a flight with flight number, departure and arrival airports, and departure and arrival
// date-times entered in each airport's local time and stored in UTC"; GEN-06 local times. RUH is UTC+3 and HND UTC+9 all year.
test("AL-11 creating a flight through the form stores the local times in UTC and shows them local; it is Scheduled", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  // two days ahead, so the calendar needs no month navigation (this picker's next-month button never moved on in the first runs)
  const date = isoDay(2);
  const departureLocal = `${date}T10:00`;
  const arrivalAtHnd = arrivalLocal("RUH", "HND", departureLocal, 500);
  const flightNumber = number();
  let id = "";
  try {
    await page.goto("/airline/flights/new");
    await page.getByLabel("Flight number").fill(flightNumber);
    await pickFormAirport(page, "Departure airport", "RUH");
    await pickFormAirport(page, "Arrival airport", "HND");
    await pickDateTime(page, "Departure date and time", departureLocal);
    await pickDateTime(page, "Arrival date and time", arrivalAtHnd);
    await expect(page.getByText("Local time at RUH (Asia/Riyadh)")).toBeVisible();
    await expect(page.getByText("Local time at HND (Asia/Tokyo)")).toBeVisible();
    await page.getByRole("button", { name: "Create flight" }).click();
    await expect(page).toHaveURL(/\/airline\/flights\/[0-9a-f]{24}$/, { timeout: 20_000 });
    id = page.url().split("/").pop()!;

    const flight = await detailsApi(page.request, id);
    expect(flight.flightNumber).toBe(flightNumber);
    expect(flight.status).toBe("scheduled");
    expect(flight.departureLocal).toBe(departureLocal);
    expect(flight.departureAt).toBe(iso(date, "10:00", 3));
    expect(new Date(flight.arrivalAt).getTime() - new Date(flight.departureAt).getTime()).toBe(500 * 60_000);
    const details = page.getByRole("region", { name: "Flight details" });
    await expect(details.locator("time").nth(0)).toHaveText("10:00");
    await expect(details.locator("time").nth(1)).toHaveText(arrivalAtHnd.slice(11));
    await expect(details.getByText("Scheduled", { exact: true })).toBeVisible();
  } finally {
    if (id) await cancelFlights(page.request, [{ id }]);
  }
});

// source: Excel FLT-03 "It shall reject identical airports, an arrival not after departure (compared in UTC), a departure
// in the past, and a duplicate flight number for the same airline on the same departure date." Messages: the backend's own
// (not in source (Q0)); where they show on the form is the form's own.
test("AL-12 the form refuses an arrival not after the departure, a departure in the past and a duplicate number; nothing is created", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const day = 2; // near dates: the calendar needs no month navigation
  const date = isoDay(day);
  const taken = await createFlight(page.request, { ...ROUTE, dayOffset: day, cabins: [] });
  const fresh = number();
  try {
    await page.goto("/airline/flights/new");
    await page.getByLabel("Flight number").fill(fresh);
    await pickFormAirport(page, "Departure airport", "RUH");
    await pickFormAirport(page, "Arrival airport", "DXB");
    // RUH 10:00 = 07:00Z; DXB 09:00 = 05:00Z (before), DXB 11:00 = 07:00Z (equal): both "not after" in UTC
    await pickDateTime(page, "Departure date and time", `${date}T10:00`);
    await pickDateTime(page, "Arrival date and time", `${date}T09:00`);
    await page.getByRole("button", { name: "Create flight" }).click();
    await expect(page.getByText("The arrival must be after the departure (compared in UTC).").first()).toBeVisible();
    await page.getByLabel("Time", { exact: true }).nth(1).fill("11:00");
    await page.getByRole("button", { name: "Create flight" }).click();
    await expect(page.getByText("The arrival must be after the departure (compared in UTC).").first()).toBeVisible();

    // today at 00:00 local is in the past (unless it is exactly midnight): the departure must be in the future
    await pickDateTime(page, "Departure date and time", `${localDate(3)}T00:00`);
    await pickDateTime(page, "Arrival date and time", `${localDate(4, 1)}T12:00`);
    await page.getByRole("button", { name: "Create flight" }).click();
    await expect(page.getByText("The departure must be in the future.").first()).toBeVisible();

    // the same number on the same local departure date of the same airline
    await page.getByLabel("Flight number").fill(taken.flightNumber);
    await pickDateTime(page, "Departure date and time", `${date}T14:00`);
    await pickDateTime(page, "Arrival date and time", `${date}T18:00`);
    await page.getByRole("button", { name: "Create flight" }).click();
    await expect(page.getByText("The airline already has this flight number on that departure date.").first()).toBeVisible();
    await expect(page).toHaveURL(/\/airline\/flights\/new$/);

    const list = (await (await page.request.get(`/api/airlines/${a.airlineId}/flights?from=${date}&to=${date}`)).json()) as ListJson;
    expect(list.items.filter((f) => f.flightNumber === fresh), "nothing created under the new number").toHaveLength(0);
    expect(list.items.filter((f) => f.flightNumber === taken.flightNumber), "no second flight with the taken number").toHaveLength(1);
  } finally {
    await cancelFlights(page.request, [taken]);
  }
});

// source: same FLT-03 sentence; scenarios 3-10 of 01a-1 FLT-03: identical airports, arrival equal to or before the
// departure in UTC even when the local clock reads later, arrival local earlier but later in UTC accepted (east to west), a
// departure in the past, same number same date refused, same number another date or another airline accepted, non-moderator
// denied. Statuses: 400 validation, 409 duplicate, 403 role (not in source (Q0)).
test("AL-12 the API applies the FLT-03 rules: identical airports, UTC comparison, past, duplicates, other airline, non-moderator", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const day = fixtureDay();
  const date = isoDay(day);
  const later = isoDay(day + 20);
  const made: { id: string }[] = [];
  const demo = await sessionAs(browser, baseURL, DEMO_AIR_MOD);
  const traveler = await newTravelerSession(browser, baseURL, "al12");
  const post = async (request: typeof page.request, body: Record<string, string>) => {
    const res = await request.post("/api/flights", { data: body });
    if (res.status() === 201) made.push({ id: ((await res.json()) as { id: string }).id });
    return res;
  };
  const body = (flightNumber: string, from: string, to: string, dep: string, arr: string) => ({ flightNumber, departureAirport: from, arrivalAirport: to, departureLocal: dep, arrivalLocal: arr });
  try {
    const n = number();
    expect((await post(page.request, body(n, "RUH", "RUH", `${date}T10:00`, `${date}T12:00`))).status(), "identical airports").toBe(400);
    expect((await post(page.request, body(n, "DXB", "RUH", `${date}T10:00`, `${date}T09:00`))).status(), "equal in UTC").toBe(400); // 06:00Z both
    expect((await post(page.request, body(n, "DXB", "HND", `${date}T10:00`, `${date}T13:00`))).status(), "later local clock, earlier UTC").toBe(400); // 06:00Z vs 04:00Z
    expect((await post(page.request, body(n, "RUH", "DXB", `${isoDay(-2)}T10:00`, `${isoDay(-2)}T13:00`))).status(), "departure in the past").toBe(400);
    expect((await post(page.request, body("bad", "RUH", "DXB", `${date}T10:00`, `${date}T13:30`))).status(), "malformed number").toBe(400);
    const west = await post(page.request, body(n, "HND", "DXB", `${date}T10:00`, `${date}T08:00`)); // 01:00Z -> 04:00Z
    expect(west.status(), "east to west: arrival local clock earlier but later in UTC").toBe(201);
    expect((await post(page.request, body(n, "HND", "DXB", `${date}T15:00`, `${date}T18:00`))).status(), "same number, same airline, same date").toBe(409);
    expect((await post(page.request, body(n, "HND", "DXB", `${later}T10:00`, `${later}T13:00`))).status(), "same number, another date").toBe(201);
    expect((await post(demo.request, body(n, "HND", "DXB", `${date}T10:00`, `${date}T13:00`))).status(), "same number, another airline, same date").toBe(201);
    expect((await post(traveler.request, body(number(), "RUH", "DXB", `${date}T10:00`, `${date}T13:30`))).status(), "a registered user").toBe(403);
    const unknown = await post(page.request, body(n, "RUH", "ZZZ", `${date}T10:00`, `${date}T13:30`));
    expect(unknown.status(), "an airport that is not in the list (status not in source (Q0))").toBeGreaterThanOrEqual(400);
    expect(unknown.status()).toBeLessThan(500);
  } finally {
    await cancelFlights(page.request, made);
    await cancelFlights(demo.request, made);
    await demo.context.close();
    await traveler.context.close();
  }
});

// source: Excel FLT-04 "define cabin categories per flight from the fixed set {Economy, Premium Economy, Business, First},
// each used at most once per flight, with a seat count (whole number, >0), price (>0), free baggage allowance (bag count) and
// maximum weight (kg) per bag." Messages on screen are the form's own (not in source (Q0)).
test("AL-13 all four cabin categories can be added once each through the form; the field rules show on screen", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const flight = await createFlight(page.request, { ...ROUTE, dayOffset: fixtureDay(), cabins: [] });
  try {
    await page.goto(`/airline/flights/${flight.id}`);
    const add = page.getByRole("form", { name: "Add a cabin category" });
    const fill = async (seats: string, price: string, bags: string, kg: string) => {
      await add.getByLabel("Total seats").fill(seats);
      await add.getByLabel(/^Price \(/).fill(price);
      await add.getByLabel("Free baggage count").fill(bags);
      await add.getByLabel("Maximum weight per bag (kg)").fill(kg);
    };
    const choose = async (label: string) => {
      await add.getByRole("combobox", { name: /Cabin category/ }).click();
      await page.getByRole("option", { name: label, exact: true }).click();
    };
    await choose("Economy");
    for (const [seats, price, bags, kg, message] of [
      ["0", "100.00", "1", "23", "Enter a positive whole number of seats."],
      ["1.5", "100.00", "1", "23", "Enter a positive whole number of seats."],
      ["10", "0", "1", "23", "Enter an amount above 0, with at most 2 decimals."],
      ["10", "100.00", "1", "0", "Enter a weight greater than 0 kg."],
    ]) {
      await fill(seats, price, bags, kg);
      await add.getByRole("button", { name: "Add cabin" }).click();
      await expect(add.getByText(message).first()).toBeVisible();
    }
    expect((await detailsApi(page.request, flight.id)).cabins).toHaveLength(0);

    const classes: [string, string][] = [["Economy", "economy"], ["Premium Economy", "premium_economy"], ["Business", "business"], ["First", "first"]];
    for (const [i, [label, key]] of classes.entries()) {
      if (i > 0) await choose(label);
      await fill("10", `${100 + i}.00`, "1", "23");
      await add.getByRole("button", { name: "Add cabin" }).click();
      await expect(page.getByText("Cabin category added.").first()).toBeVisible();
      await expect.poll(async () => (await detailsApi(page.request, flight.id)).cabins.map((c) => c.cabinClass)).toContain(key);
      if (i < 3) {
        await add.getByRole("combobox", { name: /Cabin category/ }).click();
        await expect(page.getByRole("option", { name: label, exact: true }), `${label} cannot be added twice`).toHaveCount(0);
        await page.keyboard.press("Escape");
      }
    }
    await expect(add.getByText("All four cabin categories are already configured.")).toBeVisible();
    expect((await detailsApi(page.request, flight.id)).cabins).toHaveLength(4);
  } finally {
    await cancelFlights(page.request, [flight]);
  }
});

// source: same FLT-04 sentence; scenarios 3-8 of 01a-1 FLT-04: a category outside the set, the same category twice, seat count
// 0 / negative / fractional, price 0 / negative, the same category on another flight accepted, another airline denied.
// Statuses (400 / 409 / 403) are not in source (Q0). Free bags >= 0 and weight > 0 are UNSPECIFIED in the source (01a-1 item 9).
test("AL-13 the API refuses a category outside the set, a repeated category, seats 0 / -1 / 1.5 and price 0; another flight and airline", async ({ page, browser, baseURL }) => {
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const one = await createFlight(page.request, { ...ROUTE, dayOffset: fixtureDay(), cabins: [] });
  const two = await createFlight(page.request, { ...ROUTE, dayOffset: fixtureDay(), cabins: [] });
  const demo = await sessionAs(browser, baseURL, DEMO_AIR_MOD);
  const cabin = { cabinClass: "economy", seats: 10, price: 10000, freeBags: 1, maxBagWeightKg: 23 };
  const add = (request: typeof page.request, id: string, extra: Record<string, unknown> = {}) => request.post(`/api/flights/${id}/cabins`, { data: { ...cabin, ...extra } });
  try {
    expect((await add(page.request, one.id)).status()).toBe(201);
    expect((await add(page.request, one.id)).status(), "economy twice on one flight").toBe(409);
    expect((await add(page.request, two.id)).status(), "economy on another flight").toBe(201);
    expect((await add(page.request, one.id, { cabinClass: "luxury" })).status(), "category outside the set").toBe(400);
    for (const seats of [0, -1, 1.5]) expect((await add(page.request, one.id, { cabinClass: "business", seats })).status(), `seats ${seats}`).toBe(400);
    for (const price of [0, -5]) expect((await add(page.request, one.id, { cabinClass: "business", price })).status(), `price ${price}`).toBe(400);
    expect((await add(demo.request, one.id, { cabinClass: "first" })).status(), "another airline's flight").toBe(403);
    expect((await detailsApi(page.request, one.id)).cabins.map((c) => c.cabinClass)).toEqual(["economy"]);
  } finally {
    await cancelFlights(page.request, [one, two]);
    await demo.context.close();
  }
});

// source: Excel FLT-05 "edit departure/arrival times, cabin prices and cabin seat counts of their own Scheduled flights".
// The departure and arrival are changed with the form, the price and seat count with the cabin card; each is checked in the API.
test("AL-15 the moderator changes the times, a cabin price and a seat count; each is saved and survives a reload", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const day = fixtureDay();
  const date = isoDay(day);
  const flight = await createFlight(page.request, { ...ROUTE, dayOffset: day, cabins: ECON(5) });
  try {
    await page.goto(`/airline/flights/${flight.id}`);
    await page.getByLabel("Time", { exact: true }).nth(0).fill("11:00");
    await page.getByLabel("Time", { exact: true }).nth(1).fill("14:30");
    await page.getByRole("button", { name: "Save flight changes" }).click();
    await expect(page.getByText("Flight updated.")).toBeVisible();
    await expect.poll(async () => (await detailsApi(page.request, flight.id)).departureAt).toBe(iso(date, "11:00", 3));
    expect((await detailsApi(page.request, flight.id)).arrivalAt).toBe(iso(date, "14:30", 4));

    const card = page.getByRole("article", { name: "Economy", exact: true });
    await card.getByLabel(/^Price \(/).fill("300.00");
    await card.getByLabel("Total seats").fill("8");
    await card.getByRole("button", { name: "Save cabin changes" }).click();
    await expect(page.getByText("Cabin details updated.")).toBeVisible();
    await expect.poll(async () => (await detailsApi(page.request, flight.id)).cabins[0].price).toBe(30000);
    expect((await detailsApi(page.request, flight.id)).cabins[0].seatsRemaining).toBe(8);

    await page.reload();
    await expect(page.getByLabel("Time", { exact: true }).nth(0)).toHaveValue("11:00");
    await expect(page.getByLabel("Time", { exact: true }).nth(1)).toHaveValue("14:30");
    await expect(page.getByRole("article", { name: "Economy", exact: true }).getByLabel("Total seats")).toHaveValue("8");
  } finally {
    await cancelFlights(page.request, [flight]);
  }
});

const lockedHint = (page: Page) => page.getByText("Airport changes are locked because this flight has bookings.");

// source: Excel FLT-05 "Airports cannot be changed once the flight has any booking" (any status: a Pending Payment hold is a
// booking, 01a-1 FLT-05 item 10 leaves the statuses UNSPECIFIED: pinned as the backend does, not in source (Q0)); 409 is not in
// source (Q0). A flight with no booking can change its airports.
test("AL-16 a flight with a booking has its airports locked (screen and API 409); a flight without one can change them", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const booked = await createFlight(page.request, { ...ROUTE, dayOffset: fixtureDay(), cabins: ECON(5) });
  const free = await createFlight(page.request, { ...ROUTE, dayOffset: fixtureDay(), cabins: ECON(5) });
  const traveler = await newTravelerSession(browser, baseURL, "al16");
  try {
    expect((await holdApi(traveler.request, [{ flightId: booked.id, cabinClass: "economy" }], [adult()])).status(), "hold").toBe(201);
    await page.goto(`/airline/flights/${booked.id}`);
    await expect(page.getByRole("combobox", { name: "Departure airport" })).toBeDisabled();
    await expect(page.getByRole("combobox", { name: "Arrival airport" })).toBeDisabled();
    await expect(lockedHint(page)).toHaveCount(2);
    const refused = await page.request.patch(`/api/flights/${booked.id}`, { data: { arrivalAirport: "HND" } });
    expect(refused.status()).toBe(409);
    expect(((await refused.json()) as { message: string }).message).toBe("The airports cannot change because the flight has bookings.");
    expect((await detailsApi(page.request, booked.id)).departureAt).toBeTruthy();

    await page.goto(`/airline/flights/${free.id}`);
    await expect(page.getByRole("combobox", { name: "Arrival airport" })).toBeEnabled();
    await expect(lockedHint(page)).toHaveCount(0);
    await pickFormAirport(page, "Arrival airport", "HND");
    // the local arrival clock is kept at the new airport: 13:30 at HND is before the 10:00 RUH departure in UTC, so set a later one
    await page.getByLabel("Time", { exact: true }).nth(1).fill("20:00");
    await page.getByRole("button", { name: "Save flight changes" }).click();
    await expect(page.getByText("Flight updated.")).toBeVisible();
    await expect.poll(async () => ((await (await page.request.get(`/api/flights/${free.id}`)).json()) as { arrivalAirport: { iataCode: string } }).arrivalAirport.iataCode).toBe("HND");
  } finally {
    await cancelFlights(page.request, [booked, free]);
    await traveler.context.close();
  }
});

// source: Excel FLT-05 "Seat counts cannot be reduced below seats already booked or held" and scenario 4 of 01a-1: reduce to
// exactly booked+held accepted, below that rejected, increase accepted. Messages and 400 are not in source (Q0).
test("AL-17 a seat count below the booked and held seats is refused (form and API); exactly that many, or more, is saved", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const flight = await createFlight(page.request, { ...ROUTE, dayOffset: fixtureDay(), cabins: ECON(5) });
  const traveler = await newTravelerSession(browser, baseURL, "al17");
  try {
    expect((await holdApi(traveler.request, [{ flightId: flight.id, cabinClass: "economy" }], [adult(), adult("Second Passenger")])).status(), "hold of 2 seats").toBe(201);
    await page.goto(`/airline/flights/${flight.id}`);
    const card = page.getByRole("article", { name: "Economy", exact: true });
    await expect(card).toContainText("5 total · 0 booked · 2 held · 3 available");
    await expect(card.getByText("At least 2 seats are currently used or held.")).toBeVisible();
    await card.getByLabel("Total seats").fill("1");
    await card.getByRole("button", { name: "Save cabin changes" }).click();
    await expect(card.getByText("Enter at least 2 seats to cover booked and held seats.").first()).toBeVisible();
    const cabinId = ((await (await page.request.get(`/api/airlines/${a.airlineId}/flights?from=${flight.date}&to=${flight.date}`)).json()) as { items: { id: string; cabins: { id: string }[] }[] }).items.find((f) => f.id === flight.id)!.cabins[0].id;
    const refused = await page.request.patch(`/api/flights/${flight.id}/cabins/${cabinId}`, { data: { seats: 1 } });
    expect(refused.status()).toBe(400);
    expect(((await refused.json()) as { message: string }).message).toBe("The seat count cannot be lower than the 2 seats already booked or held.");
    expect((await detailsApi(page.request, flight.id)).cabins[0].seatsRemaining).toBe(3);

    await card.getByLabel("Total seats").fill("2");
    await card.getByRole("button", { name: "Save cabin changes" }).click();
    await expect(page.getByText("Cabin details updated.")).toBeVisible();
    await expect.poll(async () => (await detailsApi(page.request, flight.id)).cabins[0].seatsRemaining).toBe(0);
    await page.getByRole("article", { name: "Economy", exact: true }).getByLabel("Total seats").fill("6");
    await page.getByRole("article", { name: "Economy", exact: true }).getByRole("button", { name: "Save cabin changes" }).click();
    await expect.poll(async () => (await detailsApi(page.request, flight.id)).cabins[0].seatsRemaining).toBe(4);
  } finally {
    await cancelFlights(page.request, [flight]);
    await traveler.context.close();
  }
});

// source: Excel FLT-30 "A flight becomes Departed once its departure time has passed; only Scheduled flights are searchable,
// editable or bookable" (editing a Departed flight is refused, status code not in source (Q0)). SLOW: the flight is created to
// depart in about 2.5 minutes (FLT-03 needs a future departure) and the test waits for the backend job (every minute).
test("AL-19 [slow] a Departed flight is read-only: no edit, cancel or add-cabin control, and the API refuses (409)", async ({ page, browser, baseURL }) => {
  test.setTimeout(8 * 60_000);
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const soon = new Date(Date.now() + 3 * 3_600_000 + 150_000).toISOString().slice(0, 16); // Riyadh local, UTC+3
  const flight = await createFlight(page.request, { ...ROUTE, dayOffset: 0, departureLocal: soon, cabins: ECON(5) });
  try {
    await expect.poll(async () => (await detailsApi(page.request, flight.id)).status, { timeout: 5 * 60_000, intervals: [10_000] }).toBe("departed");
    await page.goto(`/airline/flights/${flight.id}`);
    await expect(page.getByText("This departed flight is read-only. Only Scheduled flights can be edited or cancelled.")).toBeVisible();
    await expect(page.getByRole("region", { name: "Flight details" }).getByText("Departed", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel flight" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save flight changes" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add cabin" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save cabin changes" })).toHaveCount(0);
    expect((await page.request.patch(`/api/flights/${flight.id}`, { data: { departureLocal: `${isoDay(60)}T10:00`, arrivalLocal: `${isoDay(60)}T13:30` } })).status()).toBe(409);
    expect((await page.request.post(`/api/flights/${flight.id}/cancel`)).status()).toBe(409);
    expect((await page.request.post(`/api/flights/${flight.id}/cabins`, { data: { cabinClass: "business", seats: 2, price: 5000, freeBags: 1, maxBagWeightKg: 23 } })).status()).toBe(409);
  } finally {
    await cancelFlights(page.request, [flight]);
  }
});

// source: Excel GEN-06 "show flight times in each airport's local time zone"; FLT-03 stored in UTC. The list shows the
// departure at RUH (UTC+3) and the arrival at HND (UTC+9) each in its own zone while the API holds UTC.
test("AL-28 the flight list and the flight page show each time in its airport's local zone while the API holds UTC", async ({ page, browser, baseURL }) => {
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const day = fixtureDay();
  const date = isoDay(day);
  const flight = await createFlight(page.request, { from: "RUH", to: "HND", dayOffset: day, time: "22:30", durationMin: 480, cabins: [] });
  try {
    const api = await detailsApi(page.request, flight.id);
    expect(api.departureAt).toBe(iso(date, "22:30", 3)); // 19:30Z
    const arrivalHnd = arrivalLocal("RUH", "HND", `${date}T22:30`, 480); // 22:30 + 8 h + 6 h = 12:30 next day
    await page.goto(`/airline/flights?from=${date}&to=${date}`);
    const row = page.getByRole("row").filter({ hasText: flight.flightNumber });
    await expect(row.locator("time").nth(0)).toHaveText("22:30");
    await expect(row.locator("time").nth(1)).toHaveText(arrivalHnd.slice(11));
    await expect(row.getByText("Local time (GMT+3)")).toBeVisible();
    await expect(row.getByText("Local time (GMT+9)")).toBeVisible();
    await expect(row.locator("time").nth(0)).toHaveAttribute("datetime", api.departureAt);
    await page.goto(`/airline/flights/${flight.id}`);
    const details = page.getByRole("region", { name: "Flight details" });
    await expect(details.locator("time").nth(0)).toHaveText("22:30");
    await expect(details.locator("time").nth(1)).toHaveText(arrivalHnd.slice(11));
  } finally {
    await cancelFlights(page.request, [flight]);
  }
});
