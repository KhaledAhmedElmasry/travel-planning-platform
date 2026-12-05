// Phase 7 browser pass, area flights: public search and details (FL-01 .. FL-16, FL-28 .. FL-32).
// Sources: Excel FLT-02, FLT-11, FLT-12, FLT-15, FLT-17, GEN-04, GEN-05, GEN-06, GEN-14, GEN-17, PAY-04 (quoted in
// .claude/notes/full-audit/01a-mandatory-1.md). Fixture flights are created and cancelled by the test as demo.airline
// on routes RUH/DXB/HND that no other spec uses; tests that create them are desktop-only. Demo CAI <-> DXB flights
// (npm run seed:demo) are only read. Values the sources do not give are labelled "not in source (Q0)".
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  AIRLINE_MOD,
  TRAVELER,
  cancelFlights,
  createFlight,
  createFlights,
  dateWithFlight,
  demoDetails,
  detailsApi,
  formatDuration,
  dobFor,
  fillPassenger,
  fixtureDay,
  isoDay,
  pickAirport,
  priceText,
  resultsOf,
  searchApi,
  sessionAs,
} from "./support/p7-flights";
import { loginAsDemo } from "./support/login";

const ECON = (seats: number, price = 20000) => [{ cabinClass: "economy", seats, price }];

// source: Excel FLT-11 "list Scheduled flights of active airlines on that date"; scenario FL-01 (guest and user)
for (const who of ["guest", "user"] as const) {
  test(`FL-01 ${who}: the one-way result list equals GET /api/flights/search`, async ({ page }) => {
    if (who === "user") await loginAsDemo(page, TRAVELER);
    const date = await dateWithFlight(page.request, "CAI", "DXB");
    const api = await searchApi(page.request, `origin=CAI&destination=DXB&departureDate=${date}`);
    await page.goto(`/flights?origin=CAI&destination=DXB&departureDate=${date}`);
    const titles = resultsOf(page).getByRole("heading", { level: 3 });
    await expect(titles).toHaveCount(api.items.length);
    for (const [i, item] of api.items.entries()) await expect(titles.nth(i)).toContainText(item.flightNumber);
  });
}

// source: Excel FLT-02 "Flight creation and flight search shall accept only airports from this list"
test("FL-02 the airport selects offer exactly the listed airports; an unknown IATA code in the URL is rejected", async ({ page }) => {
  const airports = (await (await page.request.get("/api/airports")).json()) as { items: { iataCode: string }[] };
  await page.goto("/flights");
  await expect(page.getByRole("button", { name: "Search flights" })).toBeDisabled();
  await page.getByRole("combobox", { name: "From" }).click();
  const options = page.getByRole("option");
  await expect(options).toHaveCount(airports.items.length);
  for (const a of airports.items) await expect(options.filter({ hasText: a.iataCode }).first()).toBeVisible();
  await page.keyboard.press("Escape");

  // URL with an airport that is not in the list: the backend answers 400, the page shows its message.
  const date = isoDay(10);
  const res = await page.request.get(`/api/flights/search?origin=ZZZ&destination=DXB&departureDate=${date}`);
  expect(res.status()).toBe(400);
  const body = (await res.json()) as { message: string | string[] };
  const message = Array.isArray(body.message) ? body.message.join(" ") : body.message;
  await page.goto(`/flights?origin=ZZZ&destination=DXB&departureDate=${date}`);
  const alert = resultsOf(page).getByRole("alert");
  await expect(alert).toContainText("We couldn't search these flights");
  await expect(alert).toContainText(message);
});

// source: scenario FL-03 (field-level error, GEN-02); the form prevents the same airport instead of reporting it
// (the same-airport search rule itself is not in source (Q0): FLT-03 only gives it for flight creation)
test("FL-03 the arrival list hides the departure airport; origin = destination in the URL is a 400 shown on the page", async ({ page }) => {
  await page.goto("/flights");
  await pickAirport(page, "From", "CAI");
  await page.getByRole("combobox", { name: "To" }).click();
  await expect(page.getByRole("option", { name: /^CAI / })).toHaveCount(0);
  await expect(page.getByRole("option", { name: /^DXB / })).toBeVisible();
  await page.keyboard.press("Escape");

  const q = `origin=CAI&destination=CAI&departureDate=${isoDay(10)}`;
  expect((await page.request.get(`/api/flights/search?${q}`)).status()).toBe(400);
  await page.goto(`/flights?${q}`);
  await expect(resultsOf(page).getByRole("alert")).toContainText("We couldn't search these flights");
});

// source: Excel FLT-11 "departure date ... and number of passengers"; FLT-12(b) "at least one adult ... no more infants than
// adults"; GEN-02. Past date and the upper passenger limit are not in source (Q0): pinned as observed.
test("FL-04 empty date, past date and passenger counts are prevented or answered with a clear message", async ({ page }) => {
  await page.goto("/flights");
  await pickAirport(page, "From", "CAI");
  await pickAirport(page, "To", "DXB");
  await expect(page.getByRole("button", { name: "Search flights" })).toBeDisabled(); // no date yet
  await page.getByRole("button", { name: "Departure date" }).click();
  const today = new Date().getDate();
  if (today > 1) await expect(page.getByRole("grid").locator("button:disabled").first()).toBeVisible(); // days before today
  await page.keyboard.press("Escape");

  // adults: at least 1; infants: at most the number of adults
  await expect(page.getByRole("button", { name: "Fewer adults" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "More infants" })).toBeEnabled();
  await page.getByRole("button", { name: "More infants" }).click();
  await expect(page.getByRole("button", { name: "More infants" })).toBeDisabled();

  const date = isoDay(10);
  const base = `origin=CAI&destination=DXB&departureDate=${date}`;
  const zero = await page.request.get(`/api/flights/search?${base}&adults=0`);
  expect(zero.status()).toBe(400);
  const infants = await page.request.get(`/api/flights/search?${base}&adults=1&infants=2`);
  expect(infants.status()).toBe(400);
  expect(((await infants.json()) as { message: string }).message).toBe("Infants cannot outnumber adults.");
  await page.goto(`/flights?${base}&adults=1&infants=2`);
  await expect(resultsOf(page).getByRole("alert")).toContainText("Infants cannot outnumber adults.");

  // not in source (Q0): a past date is a valid search with no flights; 10 adults is accepted
  const past = await page.request.get(`/api/flights/search?origin=CAI&destination=DXB&departureDate=2020-01-01`);
  expect(past.status()).toBe(200);
  expect(((await past.json()) as { total: number }).total).toBe(0);
  await page.goto(`/flights?${base}&adults=10`);
  await expect(resultsOf(page)).toBeVisible();
  await expect(resultsOf(page).getByRole("alert")).toHaveCount(0);
});

// source: Excel FLT-11 "available seats (total - booked - held) are sufficient" (equal is included); FLT-12 infants occupy no seat
test("FL-05 a 2-seat flight is listed for 2 seats and absent for 3; infants take no seat", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates a fixture flight");
  const am = await sessionAs(browser, baseURL, AIRLINE_MOD);
  const f = await createFlight(am.request, { from: "RUH", to: "DXB", dayOffset: fixtureDay(), time: "10:00", durationMin: 150, cabins: ECON(2) });
  try {
    const q = (extra: string) => `origin=RUH&destination=DXB&departureDate=${f.date}&${extra}`;
    const listed = async (extra: string) => (await searchApi(page.request, q(extra))).items.some((i) => i.id === f.id);
    expect(await listed("adults=2")).toBe(true);
    expect((await searchApi(page.request, q("adults=2"))).items.find((i) => i.id === f.id)!.cabins[0].availableSeats).toBe(2);
    expect(await listed("adults=3")).toBe(false);
    expect(await listed("adults=1&children=2")).toBe(false);
    expect(await listed("adults=2&infants=2")).toBe(true);
    const card = () => resultsOf(page).getByRole("article").filter({ hasText: f.flightNumber });
    await page.goto(`/flights?${q("adults=2")}`);
    await expect(card()).toHaveCount(1);
    await page.goto(`/flights?${q("adults=3")}`);
    await expect(resultsOf(page)).toBeVisible();
    await expect(card()).toHaveCount(0);
  } finally {
    await cancelFlights(am.request, [f]);
    await am.context.close();
  }
});

// source: Excel GEN-06 "flight times shown in each airport's local time zone"; FLT-11 "local date at the departure airport";
// 01a-1 FLT-11 scenario 3 (a flight at 00:30 local on D appears for D although its UTC date is D-1)
test("FL-06 a 00:30 local departure is found by its local date and shown in airport-local times", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates a fixture flight");
  const am = await sessionAs(browser, baseURL, AIRLINE_MOD);
  const f = await createFlight(am.request, { from: "RUH", to: "DXB", dayOffset: fixtureDay(), time: "00:30", durationMin: 150, cabins: ECON(5) });
  try {
    const d = await detailsApi(page.request, f.id);
    expect(d.departureAt.slice(0, 10), "UTC date is the day before the local date").not.toBe(f.date);
    expect((new Date(d.arrivalAt).getTime() - new Date(d.departureAt).getTime()) / 60000).toBe(d.durationMinutes);
    await page.goto(`/flights?origin=RUH&destination=DXB&departureDate=${f.date}`);
    const card = resultsOf(page).getByRole("article").filter({ hasText: f.flightNumber });
    await expect(card.locator("time").nth(0)).toHaveText("00:30");
    await expect(card.locator("time").nth(1)).toHaveText("04:00"); // 00:30 + 2h30 + 1h (Dubai is one hour ahead of Riyadh)
    await expect(card).toContainText(formatDuration(d.durationMinutes));
  } finally {
    await cancelFlights(am.request, [f]);
    await am.context.close();
  }
});

// source: Excel FLT-12 (a) "round-trip search returning outbound and return options, booked as one booking with two segments"
test("FL-07 a round trip reaches the booking page with two segments", async ({ page }) => {
  await loginAsDemo(page, TRAVELER);
  const out = await dateWithFlight(page.request, "CAI", "DXB");
  const back = await dateWithFlight(page.request, "DXB", "CAI", out);
  await page.goto(`/flights?tripType=round_trip&origin=CAI&destination=DXB&departureDate=${out}&returnDate=${back}`);
  await page.getByRole("region", { name: "Outbound" }).getByRole("button", { name: /select/i }).first().click();
  await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
  await page.getByRole("region", { name: "Return" }).getByRole("button", { name: /select/i }).first().click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(/\/flights\/[a-f0-9]{24}\/book\?/);
  const main = page.getByRole("main");
  await expect(main.getByText(/Outbound ·/)).toBeVisible();
  await expect(main.getByText(/Return ·/)).toBeVisible();
  await expect(main.getByText(/CAI to DXB and back/)).toBeVisible();
});

// source: Excel FLT-12 (b) adults 12+, child 2-11, infant <2: adults and children pay the fare and occupy a seat,
// infants pay 10% and occupy no seat, at least one adult, no more infants than adults. The summary is only a quote: no hold.
test("FL-08 passenger types: quote with 1 adult + child + infant; no child alone; no more infants than adults", async ({ page }) => {
  await loginAsDemo(page, TRAVELER);
  const d = await demoDetails(page.request);
  const cabin = d.cabins.find((c) => !c.soldOut && c.seatsRemaining >= 3)!;
  const dep = d.departureLocal.slice(0, 10);
  const holds: string[] = [];
  page.on("request", (r) => r.method() === "POST" && r.url().endsWith("/hold") && holds.push(r.url()));

  await page.goto(`/flights/${d.id}/book?cabinClass=${cabin.cabinClass}&adults=1&children=1&infants=1`);
  await fillPassenger(page, "Adult 1", "Mona Hassan", dobFor("adult", dep));
  await fillPassenger(page, "Child 1", "Omar Hassan", dobFor("child", dep));
  await fillPassenger(page, "Infant 1", "Lina Hassan", dobFor("infant", dep));
  const quoted = page.waitForResponse((r) => r.url().endsWith("/api/flight-bookings") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Continue" }).click();
  const quote = (await (await quoted).json()) as { seats: number; totalAmount: number };
  expect(quote.seats).toBe(2); // the infant has no seat
  expect(quote.totalAmount).toBe(cabin.price * 2 + Math.round(cabin.price * 0.1));
  await expect(page.getByText("Total · 2 seats")).toBeVisible();
  await expect(page.getByText(/no seat, 10% of the fare/)).toBeVisible();
  expect(holds).toHaveLength(0);

  // 0 adults + 1 child: the form falls back to 1 adult; the API refuses a booking without an adult
  await page.goto(`/flights/${d.id}/book?cabinClass=${cabin.cabinClass}&adults=0&children=1`);
  await expect(page.getByRole("group", { name: "Adult 1", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Fewer adults" })).toBeDisabled();
  const person = (type: string) => ({ type, fullName: "Omar Hassan", dateOfBirth: dobFor(type as "child", dep), passportNumber: "B7654321" });
  const segments = [{ flightId: d.id, cabinClass: cabin.cabinClass }];
  const noAdult = await page.request.post("/api/flight-bookings", { data: { segments, passengers: [person("child")] } });
  expect(noAdult.status()).toBe(400);
  expect(((await noAdult.json()) as { message: string }).message).toBe("At least one adult is required.");

  // 1 adult + 2 infants: the form keeps 1 infant; the API refuses
  await page.goto(`/flights/${d.id}/book?cabinClass=${cabin.cabinClass}&adults=1&infants=2`);
  await expect(page.getByRole("group", { name: "Infant 1", exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "Infant 2", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "More infants" })).toBeDisabled();
  const tooMany = await page.request.post("/api/flight-bookings", { data: { segments, passengers: [person("adult"), person("infant"), person("infant")] } });
  expect(tooMany.status()).toBe(400);
  expect(((await tooMany.json()) as { message: string }).message).toBe("Infants cannot outnumber adults.");
});

// source: Excel FLT-15 "filter flight results by an inclusive minimum and maximum price while preserving the other search criteria"
test("FL-09 the price filter keeps the search, sends cents and is inclusive", async ({ page }) => {
  const d = await demoDetails(page.request);
  const date = d.departureLocal.slice(0, 10);
  const cheapest = Math.min(...d.cabins.map((c) => c.price));
  await page.goto(`/flights?origin=CAI&destination=DXB&departureDate=${date}&adults=1`);
  await expect(resultsOf(page)).toBeVisible();
  const button = page.getByRole("button", { name: "Filters" });
  const phone = await button.isVisible();
  if (phone) await button.click();
  const filters = phone ? page.getByRole("dialog", { name: "Filters" }) : page.getByRole("form", { name: "Filters" }).first();
  await filters.getByLabel(/^Min price/).fill(String(cheapest / 100));
  await filters.getByLabel(/^Max price/).fill(String(cheapest / 100));
  await filters.getByRole("button", { name: "Apply" }).click();
  await page.waitForURL(new RegExp(`minPrice=${cheapest}&maxPrice=${cheapest}`));
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({ origin: "CAI", destination: "DXB", departureDate: date, adults: "1" });
  const api = await searchApi(page.request, `origin=CAI&destination=DXB&departureDate=${date}&minPrice=${cheapest}&maxPrice=${cheapest}`);
  expect(api.items.map((i) => i.id)).toContain(d.id); // a fare equal to min and max is included
  const cabins = api.items.flatMap((i) => i.cabins);
  expect(cabins.length).toBeGreaterThan(0);
  for (const c of cabins) expect(c.price).toBe(cheapest);
  await expect(resultsOf(page).getByRole("button", { name: /^Select/ })).toHaveCount(cabins.length);
});

// source: Excel FLT-15 "show an error if min > max"
test("FL-10 min > max shows an error and no search is made", async ({ page }) => {
  const date = await dateWithFlight(page.request, "CAI", "DXB");
  await page.goto(`/flights?origin=CAI&destination=DXB&departureDate=${date}`);
  await expect(resultsOf(page)).toBeVisible();
  const button = page.getByRole("button", { name: "Filters" });
  const phone = await button.isVisible();
  if (phone) await button.click();
  const filters = phone ? page.getByRole("dialog", { name: "Filters" }) : page.getByRole("form", { name: "Filters" }).first();
  await filters.getByLabel(/^Min price/).fill("500");
  await filters.getByLabel(/^Max price/).fill("100");
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(filters.getByText("Max price must be at least the min price")).toBeVisible();
  expect(page.url()).not.toContain("minPrice");

  const q = `origin=CAI&destination=DXB&departureDate=${date}&minPrice=50000&maxPrice=10000`;
  const res = await page.request.get(`/api/flights/search?${q}`);
  expect(res.status()).toBe(400);
  const message = ((await res.json()) as { message: string }).message;
  await page.goto(`/flights?${q}`);
  await expect(resultsOf(page).getByRole("alert")).toContainText(message);
  await expect(resultsOf(page).getByRole("article")).toHaveCount(0);
});

// source: Excel FLT-15 "sort results by price, duration or departure time"; direction/default not in source (Q0)
test("FL-11 every sort (price, duration, departure; asc and desc) orders the list like the API and keeps the filter", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates fixture flights");
  const am = await sessionAs(browser, baseURL, AIRLINE_MOD);
  const day = fixtureDay();
  const plan = [
    { time: "08:00", price: 30000, durationMin: 600 },
    { time: "06:00", price: 10000, durationMin: 720 },
    { time: "12:00", price: 20000, durationMin: 480 },
    { time: "10:00", price: 40000, durationMin: 660 },
  ];
  const flights = await createFlights(am.request, plan.map((p) => ({ from: "RUH", to: "HND", dayOffset: day, cabins: ECON(5, p.price), ...p })));
  const mine = new Map(flights.map((f, i) => [f.flightNumber, plan[i]]));
  try {
    const key = { price: (p: (typeof plan)[0]) => p.price, duration: (p: (typeof plan)[0]) => p.durationMin, departure_time: (p: (typeof plan)[0]) => Number(p.time.replace(":", "")) };
    for (const sortBy of ["price", "duration", "departure_time"] as const) {
      for (const sortOrder of ["asc", "desc"] as const) {
        const maxPrice = sortBy === "price" && sortOrder === "desc" ? 35000 : 99999900;
        const query = `origin=RUH&destination=HND&departureDate=${flights[0].date}&maxPrice=${maxPrice}&sortBy=${sortBy}&sortOrder=${sortOrder}`;
        const expected = [...mine.entries()]
          .filter(([, p]) => p.price <= maxPrice)
          .sort((a, b) => (key[sortBy](a[1]) - key[sortBy](b[1])) * (sortOrder === "asc" ? 1 : -1))
          .map(([n]) => n);
        const api = await searchApi(page.request, query);
        expect(api.items.map((i) => i.flightNumber).filter((n) => mine.has(n)), `API ${sortBy} ${sortOrder}`).toEqual(expected);
        await page.goto(`/flights?${query}`);
        const titles = resultsOf(page).getByRole("heading", { level: 3 });
        await expect
          .poll(async () => (await titles.allTextContents()).map((t) => t.split("·").pop()!.trim()).filter((n) => mine.has(n)), { message: `UI ${sortBy} ${sortOrder}` })
          .toEqual(expected);
      }
    }
  } finally {
    await cancelFlights(am.request, flights);
    await am.context.close();
  }
});

// source: Excel GEN-05 every list longer than 10 items is paginated; FL-30 also checked here (GEN-14 back link keeps the page)
test("FL-13 / FL-30 11 flights: page size 10, page 2 and back; round trip pages its two lists on their own", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates 22 fixture flights");
  test.setTimeout(180_000);
  const am = await sessionAs(browser, baseURL, AIRLINE_MOD);
  const day = fixtureDay();
  const spec = (from: string, to: string, offset: number) =>
    Array.from({ length: 11 }, (_, i) => ({ from, to, dayOffset: offset, time: `${String(i + 1).padStart(2, "0")}:00`, durationMin: 400, cabins: ECON(5, 10000 + i * 100) }));
  const outbound = await createFlights(am.request, spec("RUH", "HND", day));
  const returning = await createFlights(am.request, spec("HND", "RUH", day + 1));
  try {
    const date = outbound[0].date;
    const q = `origin=RUH&destination=HND&departureDate=${date}`;
    const p1 = await searchApi(page.request, q);
    const p2 = await searchApi(page.request, `${q}&page=2`);
    expect(p1.pageSize).toBe(10);
    expect(p1.items).toHaveLength(10);
    expect(p1.total).toBeGreaterThanOrEqual(11);
    expect(p2.page).toBe(2);
    expect(p2.items).toHaveLength(p1.total - 10);

    const titles = resultsOf(page).getByRole("heading", { level: 3 });
    await page.goto(`/flights?${q}`);
    await expect(titles).toHaveCount(10);
    const pager = page.getByRole("navigation", { name: "Pagination" });
    await expect(pager).toContainText(`Showing 1–10 of ${p1.total}`);
    await pager.getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(titles).toHaveCount(p2.items.length);
    // FL-30: from page 2, details and the back link return to page 2
    await resultsOf(page).getByRole("link", { name: "View details" }).first().click();
    await page.waitForURL(/\/flights\/[a-f0-9]{24}\?search=/);
    await page.getByRole("link", { name: /Flight search/ }).first().click();
    await expect(page).toHaveURL(/\/flights\?.*page=2/);
    await page.getByRole("navigation", { name: "Pagination" }).getByRole("link", { name: "Previous page" }).click();
    await expect(titles).toHaveCount(10);
    expect(page.url()).not.toContain("page=2");

    // round trip: one pager per list
    await page.goto(`/flights?tripType=round_trip&${q}&returnDate=${returning[0].date}`);
    const outPager = page.getByRole("navigation", { name: "Outbound flights pages" });
    const backPager = page.getByRole("navigation", { name: "Return flights pages" });
    await expect(outPager).toBeVisible();
    await expect(backPager).toBeVisible();
    await outPager.getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/page=2/);
    expect(page.url()).not.toContain("returnPage");
    await page.getByRole("navigation", { name: "Return flights pages" }).getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/returnPage=2/);
    expect(page.url()).toContain("page=2");
  } finally {
    await cancelFlights(am.request, [...outbound, ...returning]);
    await am.context.close();
  }
});

// source: Excel FLT-17 flight details (guest and registered user); scenario FL-14 U part. Guest part: flight-details.spec.ts:30,45,56
test("FL-14 a registered user sees the same details as the API", async ({ page }) => {
  await loginAsDemo(page, TRAVELER);
  const d = await demoDetails(page.request);
  await page.goto(`/flights/${d.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${d.airline.name} ${d.flightNumber}`);
  const cabins = page.getByRole("region", { name: "Cabins and fares" }).getByRole("listitem");
  await expect(cabins).toHaveCount(d.cabins.length);
  for (const [i, c] of d.cabins.entries()) await expect(cabins.nth(i)).toContainText(priceText(c.price));
});

// source: Excel FLT-17 / FLT-11 "allow the user to select a flight and cabin category to continue"
test("FL-15 Book on a cabin opens the booking page for that cabin", async ({ page }) => {
  await loginAsDemo(page, TRAVELER);
  const d = await demoDetails(page.request);
  const cabin = d.cabins.find((c) => !c.soldOut)!;
  await page.goto(`/flights/${d.id}`);
  await page.getByRole("link", { name: /^Book / }).first().click();
  await expect(page).toHaveURL(new RegExp(`/flights/${d.id}/book\\?cabinClass=`));
  await expect(page.getByRole("heading", { level: 1, name: "Book a flight" })).toBeVisible();
  expect(page.url()).toContain(`cabinClass=${cabin.cabinClass}`);
});

// source: Excel FLT-17 "the airline's cancellation policy"; FLT-08 baggage. The tier order is not in source (Q0): pinned
// as strictly largest daysBefore first in the API, and percentages must be 0-100.
test("FL-16 the cancellation tiers and the baggage policy shown are the ones the API returns", async ({ page }) => {
  const d = await demoDetails(page.request);
  const tiers = d.cancellationPolicy.tiers;
  expect(tiers.length).toBeGreaterThan(0);
  for (const t of tiers) {
    expect(t.refundPercentage).toBeGreaterThanOrEqual(0);
    expect(t.refundPercentage).toBeLessThanOrEqual(100);
  }
  const days = tiers.map((t) => t.daysBefore);
  expect(days).toEqual([...days].sort((a, b) => b - a));
  await page.goto(`/flights/${d.id}`);
  for (const t of tiers) await expect(page.getByText(t.description)).toBeVisible();
  const bags = d.extraBaggage;
  await expect(page.getByText(new RegExp(`${priceText(bags.extraBagPrice)}.*per extra bag, up to ${bags.maxExtraBagsPerPassenger} per passenger`))).toBeVisible();
});

// source: Excel GEN-14 (navigation: back links return where the user came from) + FLT-11/FLT-15 "preserving the other search criteria"
test("FL-30 details and booking back links return to the same search criteria", async ({ page }) => {
  await loginAsDemo(page, TRAVELER);
  const date = await dateWithFlight(page.request, "CAI", "DXB");
  const criteria = { origin: "CAI", destination: "DXB", departureDate: date, adults: "2", maxPrice: "99999900", sortBy: "price", sortOrder: "desc" };
  await page.goto(`/flights?${new URLSearchParams(criteria)}`);
  await resultsOf(page).getByRole("link", { name: "View details" }).first().click();
  await page.waitForURL(/\/flights\/[a-f0-9]{24}\?search=/);
  await page.getByRole("link", { name: /^Book / }).first().click();
  await page.waitForURL(/\/book\?/);
  await page.getByRole("link", { name: /Flight details/ }).first().click();
  await page.waitForURL(/\/flights\/[a-f0-9]{24}\?search=/);
  await page.getByRole("link", { name: /Flight search/ }).first().click();
  await page.waitForURL(/\/flights\?/);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject(criteria);
});

// source: Excel GEN-17 consistent presentation (one duration format); 03-frontend-flights F-fe-flights-6 ("3h" vs "3h 0m")
test("FL-31 durations use one format on results and details (3h, 45m, 3h 35m)", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates fixture flights");
  const am = await sessionAs(browser, baseURL, AIRLINE_MOD);
  const day = fixtureDay();
  const flights = await createFlights(am.request, [180, 45, 215].map((durationMin) => ({ from: "RUH", to: "DXB", dayOffset: day, time: "09:00", durationMin, cabins: ECON(5) })));
  try {
    for (const [i, expected] of ["3h", "45m", "3h 35m"].entries()) {
      const f = flights[i];
      expect(formatDuration((await detailsApi(page.request, f.id)).durationMinutes)).toBe(expected);
      await page.goto(`/flights?origin=RUH&destination=DXB&departureDate=${f.date}`);
      const card = resultsOf(page).getByRole("article").filter({ hasText: f.flightNumber });
      await expect(card.getByText(expected, { exact: true })).toBeVisible();
      await page.goto(`/flights/${f.id}`);
      await expect(page.getByText(expected, { exact: true })).toBeVisible();
    }
    await expect(page.getByText("3h 35m", { exact: true })).toBeVisible();
  } finally {
    await cancelFlights(am.request, flights);
    await am.context.close();
  }
});

// source: Excel PAY-04 (platform currency on every price) and GEN-15; the currency value comes from backend/.env
test("FL-32 results, empty results and details show the platform currency the API returns", async ({ page, isMobile }) => {
  const env = readFileSync(join(__dirname, "..", "..", "backend", ".env"), "utf8");
  const currency = env.split(/\r?\n/).find((l) => l.startsWith("PLATFORM_CURRENCY="))?.slice("PLATFORM_CURRENCY=".length).trim();
  expect(currency, "PLATFORM_CURRENCY in backend/.env").toBeTruthy();
  const d = await demoDetails(page.request);
  const date = d.departureLocal.slice(0, 10);
  expect(d.currency).toBe(currency);
  expect((await searchApi(page.request, `origin=CAI&destination=DXB&departureDate=${date}`)).currency).toBe(currency);
  await page.goto(`/flights?origin=CAI&destination=DXB&departureDate=${date}`);
  if (isMobile) await page.getByRole("button", { name: "Filters" }).click();
  await expect(page.getByLabel(`Min price (${currency})`).filter({ visible: true })).toBeVisible();
  if (isMobile) await page.keyboard.press("Escape"); // the open filter sheet hides the results from the page
  await expect(resultsOf(page).getByText(currency!, { exact: true }).first()).toBeVisible();
  await page.goto(`/flights/${d.id}`);
  await expect(page.getByRole("region", { name: "Cabins and fares" }).getByText(currency!, { exact: true }).first()).toBeVisible();

  const empty = await searchApi(page.request, "origin=CAI&destination=DXB&departureDate=2020-01-01");
  expect(empty.total).toBe(0);
  expect(empty.currency).toBe(currency); // Q-G19-1: also when nothing matches
  await page.goto("/flights?origin=CAI&destination=DXB&departureDate=2020-01-01");
  await expect(resultsOf(page).getByText("No flights found")).toBeVisible();
  if (isMobile) await page.getByRole("button", { name: "Filters" }).click();
  await expect(page.getByLabel(`Min price (${currency})`).filter({ visible: true })).toBeVisible();
});
