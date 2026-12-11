// Phase 7 browser pass, area airline: bookings of the airline's flights, cancel flight, deactivated airline, access
// (AL-14, AL-18, AL-20 .. AL-24, AL-26, AL-29, AL-30). Sources: Excel FLT-05, FLT-06, FLT-29, ACC-11, ACC-13, ACC-15, ACC-16,
// GEN-01, GEN-03, PAY-03; decisions Q21, Q24 and 2026-12-04 (deactivated airline: block all pages except the bookings, with a
// notice). Flights are created by the test in the worker's OWN airline (support/p7-airline.ts); travelers are new
// audit.<tag>.<time>@example.test accounts; bookings are paid through the API with Stripe's test method (needs the webhook
// listener, 90 s). Demo Air is only read. Values the sources do not give are labelled "not in source (Q0)".
import { expect, test, type APIRequestContext, type Browser } from "@playwright/test";
import { demoPassword, loginAsDemo } from "./support/login";
import { details, notificationsMentioning, paidFlight, waitForStatus, holdOne } from "./support/p7-bookings";
import { adult, cancelFlights, createFlight, detailsApi, fixtureDay, holdApi, priceText, searchApi, sessionAs } from "./support/p7-flights";
import { DEMO_AIR_MOD, loginOwn, makeAirline, newTravelerSession, sharedAirline } from "./support/p7-airline";
import { submitLogin } from "./support/p7-shell-auth";

const ROUTE = { from: "RUH", to: "DXB", time: "10:00", durationMin: 150 } as const;
const ECON = (seats: number, price = 20000) => [{ cabinClass: "economy", seats, price }];
const ECO = { cabinClass: "economy" };

async function traveler(browser: Browser, baseURL: string | undefined, tag: string) {
  return newTravelerSession(browser, baseURL, tag);
}
const manifest = async (request: APIRequestContext, id: string) =>
  (await (await request.get(`/api/flights/${id}/bookings`)).json()) as { items: { id: string; reference: string | null; passengerNames: string[]; cabinClass: string; seats: number; status: string }[]; seatsRemaining: { cabinClass: string; seatsRemaining: number }[] };

// source: Excel FLT-06 "cancel a Scheduled flight after confirmation. The flight becomes Cancelled and is hidden from search;
// all its Confirmed bookings become Cancelled with a 100% refund (PAY-03); pending seat holds are released; passengers receive
// an in-app notification." Held bookings become Expired (01a-1 FLT-06 item 10 UNSPECIFIED: pinned as built, not in source (Q0)).
test("AL-14 cancelling a flight (dismiss, then confirm) cancels the Confirmed booking with a 100% refund, releases the hold, hides the flight and notifies", async ({ page, browser, baseURL }) => {
  test.setTimeout(240_000);
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const day = fixtureDay();
  const flight = await createFlight(page.request, { ...ROUTE, dayOffset: day, cabins: ECON(5) });
  const paying = await traveler(browser, baseURL, "al14a");
  const holding = await traveler(browser, baseURL, "al14b");
  try {
    const paid = await paidFlight(paying.request, { id: flight.id, ...ECO });
    const held = await holdOne(holding.request, { id: flight.id, ...ECO });
    await page.goto(`/airline/flights/${flight.id}`);
    await page.getByRole("button", { name: "Cancel flight" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Keep flight" }).click();
    expect((await detailsApi(page.request, flight.id)).status).toBe("scheduled");
    await page.getByRole("button", { name: "Cancel flight" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm cancellation" }).click();
    await expect(page.getByText(/^Flight cancelled\. 1 confirmed booking\(s\) received a 100% refund; 1 pending hold\(s\) were released/)).toBeVisible({ timeout: 60_000 }); // the refund is created inside this request

    const gone = await page.request.get(`/api/flights/${flight.id}`);
    if (gone.ok()) expect(((await gone.json()) as { status: string }).status).toBe("cancelled");
    expect((await searchApi(page.request, `origin=RUH&destination=DXB&departureDate=${flight.date}`)).items.map((i) => i.id)).not.toContain(flight.id);
    await page.goto(`/airline/flights/${flight.id}`);
    await expect(page.getByRole("region", { name: "Flight details" }).getByText("Cancelled", { exact: true })).toBeVisible();

    const after = await waitForStatus(paying.request, "flight", paid.id, "cancelled");
    expect(after.refund?.refundPercentage).toBe(100);
    expect(after.refund?.amount).toBe(paid.totalAmount);
    await expect.poll(async () => (await details(paying.request, "flight", paid.id)).refund?.status, { timeout: 90_000 }).toBe("refunded");
    expect((await details(holding.request, "flight", held.id)).status).toBe("expired");
    await expect.poll(async () => (await notificationsMentioning(paying.request, flight.flightNumber)).length, { timeout: 30_000 }).toBeGreaterThan(0);
  } finally {
    await cancelFlights(page.request, [flight]);
    await paying.context.close();
    await holding.context.close();
  }
});

// source: Excel FLT-05 "Price changes do not affect existing bookings." A booking's total is fixed when it is held; a booking
// made after the change uses the new price. The edit is made on screen (cabin card).
test("AL-18 raising a cabin price leaves the existing booking's total unchanged; a new booking uses the new price", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const flight = await createFlight(page.request, { ...ROUTE, dayOffset: fixtureDay(), cabins: ECON(5, 20000) });
  const first = await traveler(browser, baseURL, "al18a");
  const second = await traveler(browser, baseURL, "al18b");
  try {
    const held = await holdOne(first.request, { id: flight.id, ...ECO });
    await page.goto(`/airline/flights/${flight.id}`);
    const card = page.getByRole("article", { name: "Economy", exact: true });
    await card.getByLabel(/^Price \(/).fill("350.00");
    await card.getByRole("button", { name: "Save cabin changes" }).click();
    await expect(page.getByText("Cabin details updated.")).toBeVisible();
    await expect.poll(async () => (await detailsApi(page.request, flight.id)).cabins[0].price).toBe(35000);
    expect((await details(first.request, "flight", held.id)).totalAmount).toBe(held.totalAmount);
    const later = await holdOne(second.request, { id: flight.id, ...ECO });
    expect(later.totalAmount).toBeGreaterThan(held.totalAmount);
    expect(priceText(35000)).toBe("350.00");
  } finally {
    await cancelFlights(page.request, [flight]);
    await first.context.close();
    await second.context.close();
  }
});

/** One flight with a Confirmed booking (2 passengers), a Cancelled one and a pending hold, shared by AL-20 and AL-21. */
let manifestFixture: Promise<{ flightId: string; flightNumber: string; confirmed: string; cancelled: string }> | undefined;
async function manifestFlight(page: import("@playwright/test").Page, browser: Browser, baseURL: string | undefined) {
  manifestFixture ??= (async () => {
    const a = await sharedAirline(browser, baseURL);
    await loginOwn(page.request, a);
    const flight = await createFlight(page.request, {
      ...ROUTE,
      dayOffset: fixtureDay(),
      cabins: [{ cabinClass: "economy", seats: 5, price: 20000 }, { cabinClass: "business", seats: 3, price: 50000 }],
    });
    const one = await traveler(browser, baseURL, "al20a");
    const two = await traveler(browser, baseURL, "al20b");
    const three = await traveler(browser, baseURL, "al20c");
    const held = await holdApi(one.request, [{ flightId: flight.id, cabinClass: "economy" }], [adult("Mona Hassan"), adult("Omar Said")]);
    expect(held.status()).toBe(201);
    const id = ((await held.json()) as { id: string }).id;
    const { payByApi } = await import("./support/p7-bookings");
    await payByApi(one.request, "flight", id);
    const cancelled = await paidFlight(two.request, { id: flight.id, ...ECO });
    expect((await two.request.post(`/api/flight-bookings/${cancelled.id}/cancel`)).ok()).toBe(true);
    await waitForStatus(two.request, "flight", cancelled.id, "cancelled");
    await holdOne(three.request, { id: flight.id, ...ECO });
    return { flightId: flight.id, flightNumber: flight.flightNumber, confirmed: id, cancelled: cancelled.id };
  })();
  return manifestFixture;
}

// source: Excel FLT-29 "view, per flight, its bookings (reference, passenger names, cabin, seats and status: Confirmed or
// Cancelled), see seats remaining per category". A pending hold is not listed (status: Confirmed or Cancelled).
test("AL-20 the flight's booking list shows reference, names, cabin, seats and status, and the seats remaining per cabin", async ({ page, browser, baseURL }) => {
  test.setTimeout(300_000);
  const fx = await manifestFlight(page, browser, baseURL);
  await loginOwn(page.request, await sharedAirline(browser, baseURL));
  const api = await manifest(page.request, fx.flightId);
  const confirmed = api.items.find((i) => i.id === fx.confirmed)!;
  const cancelled = api.items.find((i) => i.id === fx.cancelled)!;
  expect(api.items.map((i) => i.status).sort()).toEqual(["cancelled", "confirmed"]);
  expect(confirmed).toMatchObject({ passengerNames: ["Mona Hassan", "Omar Said"], cabinClass: "economy", seats: 2 });
  expect(api.seatsRemaining).toEqual(expect.arrayContaining([{ cabinClass: "economy", seatsRemaining: 2 }, { cabinClass: "business", seatsRemaining: 3 }]));

  await page.goto(`/airline/flights/${fx.flightId}/bookings`);
  const row = page.getByRole("row").filter({ hasText: confirmed.reference! });
  await expect(row).toContainText("Mona Hassan, Omar Said");
  await expect(row).toContainText("Economy");
  await expect(row.getByRole("cell", { name: "2", exact: true })).toBeVisible();
  await expect(row).toContainText("Confirmed");
  await expect(page.getByRole("row").filter({ hasText: cancelled.reference! })).toContainText("Cancelled");
  const remaining = page.getByRole("region", { name: "Seats remaining" }).or(page.locator("section").filter({ has: page.getByRole("heading", { name: "Seats remaining" }) }));
  await expect(remaining.getByText("Economy").locator("xpath=following-sibling::dd")).toHaveText("2");
  await expect(remaining.getByText("Business").locator("xpath=following-sibling::dd")).toHaveText("3");
});

// source: Excel FLT-29 "view or export the passenger list as CSV". Columns are not in source (Q0) (01a-1 FLT-29 item 7); the
// export has one row per passenger of the Confirmed bookings, so its rows equal the passengers of the list's Confirmed rows.
test("AL-21 Export passenger CSV downloads a text/csv file with one row per passenger of the Confirmed bookings", async ({ page, browser, baseURL }) => {
  test.setTimeout(300_000);
  const fx = await manifestFlight(page, browser, baseURL);
  await loginOwn(page.request, await sharedAirline(browser, baseURL));
  const api = await manifest(page.request, fx.flightId);
  const expectedRows = api.items.filter((i) => i.status === "confirmed").flatMap((i) => i.passengerNames.map((n) => ({ ref: i.reference!, n })));
  await page.goto(`/airline/flights/${fx.flightId}/bookings`);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export passenger CSV" }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const direct = await page.request.get(`/api/flights/${fx.flightId}/passengers/export`);
  expect(direct.status()).toBe(200);
  expect(direct.headers()["content-type"]).toContain("text/csv");
  const lines = (await direct.text()).trim().split("\n");
  expect(lines[0]).toBe("reference,passengerName,type,cabin,status");
  expect(lines.length - 1).toBe(expectedRows.length);
  for (const r of expectedRows) expect(lines.some((l) => l.startsWith(`${r.ref},${r.n},`)), `${r.ref} ${r.n}`).toBe(true);
});

// source: decision Q21 (moderators view + export, cancel, edit bookings) and Q24 (moderator edit = names/contact only; a flight
// booking has no contact details); PAY-03 provider cancellation = 100% refund; GEN-03 confirmation before cancel; only Confirmed
// bookings carry the actions.
test("AL-22 the moderator edits the passenger names and cancels a booking (dismiss, then confirm) with a 100% refund and a notification", async ({ page, browser, baseURL }) => {
  test.setTimeout(240_000);
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const flight = await createFlight(page.request, { ...ROUTE, dayOffset: fixtureDay(), cabins: ECON(5) });
  const t = await traveler(browser, baseURL, "al22");
  try {
    const paid = await paidFlight(t.request, { id: flight.id, ...ECO });
    const reference = paid.reference!;
    await page.goto(`/airline/flights/${flight.id}/bookings`);
    await page.getByRole("button", { name: `Edit names of booking ${reference}` }).click();
    await page.getByLabel("Passenger 1 full name").fill("Corrected Name");
    await page.getByRole("button", { name: "Save names" }).click();
    await expect(page.getByText(`Passenger names of booking ${reference} updated.`)).toBeVisible();
    expect((await manifest(page.request, flight.id)).items[0].passengerNames).toEqual(["Corrected Name"]);
    expect((await page.request.patch(`/api/flights/${flight.id}/bookings/${paid.id}`, { data: { passengers: [{ fullName: "X", passportNumber: "Z9" }] } })).status(), "only names can be edited").toBe(400);

    await page.getByRole("button", { name: `Cancel booking ${reference}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Keep booking" }).click();
    expect((await details(t.request, "flight", paid.id)).status).toBe("confirmed");
    await page.getByRole("button", { name: `Cancel booking ${reference}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm cancellation" }).click();
    await expect(page.getByText(`Booking ${reference} cancelled with a 100% refund.`, { exact: false })).toBeVisible();
    const after = await waitForStatus(t.request, "flight", paid.id, "cancelled");
    expect(after.refund).toMatchObject({ refundPercentage: 100, amount: paid.totalAmount });
    await expect(page.getByRole("button", { name: `Cancel booking ${reference}` })).toHaveCount(0);
    await expect(page.getByRole("button", { name: `Edit names of booking ${reference}` })).toHaveCount(0);
    expect((await detailsApi(page.request, flight.id)).cabins[0].seatsRemaining, "seats back on sale").toBe(5);
    await expect.poll(async () => (await notificationsMentioning(t.request, reference)).length, { timeout: 30_000 }).toBeGreaterThan(0);
  } finally {
    await cancelFlights(page.request, [flight]);
    await t.context.close();
  }
});

// source: decision 2026-12-04 "Block all pages, but keep reservations" (STATE.md Decisions): a deactivated airline's moderator
// sees "deactivated" on every airline page except the bookings list, which shows a notice and keeps working; writes answer 403.
// The 403 status is not in source (Q0). Uses its OWN new airline.
test("AL-23 after the admin deactivates the airline every airline page says so, except the bookings list, which keeps its actions", async ({ page, browser, baseURL }) => {
  test.setTimeout(300_000);
  const own = await makeAirline(browser, baseURL, "deact");
  await loginOwn(page.request, own);
  const flight = await createFlight(page.request, { ...ROUTE, dayOffset: fixtureDay(), cabins: ECON(5) });
  const t = await traveler(browser, baseURL, "al23");
  const admin = await sessionAs(browser, baseURL, "admin");
  try {
    const paid = await paidFlight(t.request, { id: flight.id, ...ECO });
    expect((await admin.request.patch(`/api/admin/providers/airline/${own.airlineId}/deactivate`)).status()).toBe(200);
    for (const path of ["/airline", "/airline/flights", "/airline/flights/new", `/airline/flights/${flight.id}`, "/airline/profile", "/airline/baggage-policy", "/airline/cancellation-policy"]) {
      await page.goto(path);
      await expect(page.getByText("Your airline is deactivated", { exact: true }), path).toBeVisible();
    }
    expect((await page.request.post("/api/flights", { data: { flightNumber: "DA7777", departureAirport: "RUH", arrivalAirport: "DXB", departureLocal: `${flight.date}T09:00`, arrivalLocal: `${flight.date}T12:00` } })).status()).toBe(403);
    expect((await page.request.put(`/api/airlines/${own.airlineId}/baggage-policy`, { data: { extraBagPrice: 1000, maxExtraBagsPerPassenger: 1 } })).status()).toBe(403);
    expect((await page.request.post(`/api/flights/${flight.id}/cancel`)).status()).toBe(403);

    await page.goto(`/airline/flights/${flight.id}/bookings`);
    await expect(page.getByText("Your airline is deactivated. You can still manage its existing bookings.")).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: paid.reference! })).toContainText("Confirmed");
    await expect(page.getByRole("button", { name: `Edit names of booking ${paid.reference}` })).toBeVisible();
    await expect(page.getByRole("button", { name: `Cancel booking ${paid.reference}` })).toBeVisible();
    await expect(page.getByRole("button", { name: "Export passenger CSV" })).toBeVisible();
    expect((await page.request.get(`/api/flights/${flight.id}/bookings`)).status()).toBe(200);
  } finally {
    await admin.request.patch(`/api/admin/providers/airline/${own.airlineId}/reactivate`);
    await cancelFlights(page.request, [flight]);
    await admin.context.close();
    await t.context.close();
  }
});

// source: Excel ACC-11 "moderators may view bookings for their own hotel or airline (FLT-29 ...). Unauthorised requests shall be
// rejected (403/404)"; FLT-01/04/05/06/08/09 scenarios "another airline -> denied". The moderator of Demo Air acts on a flight and
// an airline of the worker's own airline.
test("AL-24 another airline's moderator cannot open or change this airline's flight, bookings, policies or profile", async ({ page, browser, baseURL }) => {
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const flight = await createFlight(page.request, { ...ROUTE, dayOffset: fixtureDay(), cabins: ECON(5) });
  try {
    await loginAsDemo(page, DEMO_AIR_MOD);
    const r = page.request;
    expect((await page.goto(`/airline/flights/${flight.id}`))?.status(), "manage page").toBe(404);
    await page.goto(`/airline/flights/${flight.id}/bookings`);
    await expect(page.getByText("This flight is unavailable or you don't have permission to view its bookings.")).toBeVisible();
    for (const [label, res] of [
      ["GET bookings", await r.get(`/api/flights/${flight.id}/bookings`)],
      ["export", await r.get(`/api/flights/${flight.id}/passengers/export`)],
      ["PATCH flight", await r.patch(`/api/flights/${flight.id}`, { data: { departureLocal: `${flight.date}T11:00` } })],
      ["cancel flight", await r.post(`/api/flights/${flight.id}/cancel`)],
      ["add cabin", await r.post(`/api/flights/${flight.id}/cabins`, { data: { cabinClass: "first", seats: 1, price: 100, freeBags: 0, maxBagWeightKg: 20 } })],
      ["baggage policy", await r.put(`/api/airlines/${a.airlineId}/baggage-policy`, { data: { extraBagPrice: 100, maxExtraBagsPerPassenger: 1 } })],
      ["cancellation policy", await r.put(`/api/airlines/${a.airlineId}/cancellation-policy`, { data: { tiers: [] } })],
      ["profile", await r.patch(`/api/airlines/${a.airlineId}`, { multipart: { name: "Hijacked" } })],
      ["flight list", await r.get(`/api/airlines/${a.airlineId}/flights`)],
    ] as const) expect(res.status(), label).toBe(403);
    expect((await detailsApi(r, flight.id)).status).toBe("scheduled");
  } finally {
    await loginOwn(page.request, a);
    await cancelFlights(page.request, [flight]);
  }
});

// source: 01d §4 role table / Excel ACC-11 (each role only its own area); Desc 7.2 route protection. The guest goes to the
// login page, the other roles to /forbidden; the airline API answers 401 / 403. Question Q-p7-al-2: the admin is pinned as
// forbidden here (the sources give the admin its own /admin area).
test("AL-26 a guest is sent to login and a user, admin and hotel moderator to /forbidden on every airline route; the API refuses", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const demo = await sessionAs(browser, baseURL, DEMO_AIR_MOD);
  const me = (await (await demo.request.get("/api/auth/me")).json()) as { airlineId: string };
  const list = (await (await demo.request.get(`/api/airlines/${me.airlineId}/flights?page=1`)).json()) as { items: { id: string }[] };
  await demo.context.close();
  const id = list.items[0].id;
  const routes = ["/airline", "/airline/flights", "/airline/flights/new", `/airline/flights/${id}`, `/airline/flights/${id}/bookings`, "/airline/profile", "/airline/baggage-policy", "/airline/cancellation-policy"];
  const guest = await browser.newContext({ baseURL });
  const gp = await guest.newPage();
  for (const path of routes) {
    await gp.goto(path);
    await expect(gp, `guest ${path}`).toHaveURL(/\/login/, { timeout: 15_000 });
  }
  expect((await guest.request.get(`/api/airlines/${me.airlineId}/flights`)).status()).toBe(401);
  expect((await guest.request.get(`/api/flights/${id}/bookings`)).status()).toBe(401);
  await guest.close();
  for (const who of ["demo.user@yallaway.local", "admin", "demo.hotel.cairo@yallaway.local"]) {
    const s = await sessionAs(browser, baseURL, who);
    try {
      for (const path of routes) {
        await s.page.goto(path);
        await expect(s.page, `${who} ${path}`).toHaveURL(/\/forbidden/, { timeout: 15_000 });
      }
      expect((await s.request.get(`/api/airlines/${me.airlineId}/flights`)).status(), `${who} list`).toBe(403);
      expect((await s.request.get(`/api/flights/${id}/bookings`)).status(), `${who} bookings`).toBe(403);
      expect((await s.request.post("/api/flights", { data: { flightNumber: "DA1", departureAirport: "RUH", arrivalAirport: "DXB", departureLocal: "2030-01-01T10:00", arrivalLocal: "2030-01-01T13:00" } })).status(), `${who} create`).toBe(403);
    } finally {
      await s.context.close();
    }
  }
});

// source: Excel ACC-04 scenario 7 (suspended + correct credentials -> "account suspended", no login), ACC-15/ACC-16 (admin
// suspends and reactivates accounts), decision on ACC-15 effect for moderators. Uses the own airline's moderator, reactivated
// at the end.
test("AL-29 a suspended airline moderator sees the suspended message at login and has no session; reactivated, the login works", async ({ page, browser, baseURL }) => {
  const own = await makeAirline(browser, baseURL, "susp");
  const admin = await sessionAs(browser, baseURL, "admin");
  try {
    expect((await admin.request.patch(`/api/admin/accounts/${own.moderatorId}/suspend`)).status()).toBe(200);
    await page.goto("/login");
    await submitLogin(page, own.email, own.password);
    const msg = page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)"));
    await expect(msg).toContainText(/suspended/i);
    const res = await page.request.post("/api/auth/login", { data: { email: own.email, password: own.password } });
    expect(res.ok()).toBe(false);
    expect(((await res.json()) as { message: string }).message).toMatch(/suspended/i);
    expect((await page.request.get("/api/auth/me")).status()).toBe(401);
    expect((await admin.request.patch(`/api/admin/accounts/${own.moderatorId}/reactivate`)).status()).toBe(200);
    await loginOwn(page.request, own);
    await page.goto("/airline");
    await expect(page.getByRole("heading", { level: 1, name: "Airline overview" })).toBeVisible();
  } finally {
    await admin.request.patch(`/api/admin/accounts/${own.moderatorId}/reactivate`);
    await admin.context.close();
  }
});

// source: Excel GEN-01 / FLT-05 "Any time change sends an in-app notification to passengers with Confirmed bookings"; a
// price-only change sends none (scenario 9), nor does a Cancelled booking (scenario 8). The notification text is not in
// source (Q0): matched on the flight number and the title the backend sends.
test("AL-30 a time change notifies the traveler with a Confirmed booking once; a price change and a cancelled booking get none", async ({ page, browser, baseURL }) => {
  test.setTimeout(300_000);
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const day = fixtureDay();
  const flight = await createFlight(page.request, { ...ROUTE, dayOffset: day, cabins: ECON(5) });
  const confirmed = await traveler(browser, baseURL, "al30a");
  const dropped = await traveler(browser, baseURL, "al30b");
  try {
    await paidFlight(confirmed.request, { id: flight.id, ...ECO });
    const gone = await paidFlight(dropped.request, { id: flight.id, ...ECO });
    expect((await dropped.request.post(`/api/flight-bookings/${gone.id}/cancel`)).ok()).toBe(true);
    await waitForStatus(dropped.request, "flight", gone.id, "cancelled");
    const changed = (n: APIRequestContext) => notificationsMentioning(n, flight.flightNumber).then((l) => l.filter((x) => x.title === "Flight time changed"));
    const before = (await changed(dropped.request)).length;

    const cabinId = ((await (await page.request.get(`/api/airlines/${a.airlineId}/flights?from=${flight.date}&to=${flight.date}`)).json()) as { items: { id: string; cabins: { id: string }[] }[] }).items.find((f) => f.id === flight.id)!.cabins[0].id;
    expect((await page.request.patch(`/api/flights/${flight.id}/cabins/${cabinId}`, { data: { price: 30000 } })).status()).toBe(200);
    expect(await changed(confirmed.request), "a price change sends no time notice").toHaveLength(0);

    expect((await page.request.patch(`/api/flights/${flight.id}`, { data: { departureLocal: `${flight.date}T12:00`, arrivalLocal: `${flight.date}T15:30` } })).status()).toBe(200);
    await expect.poll(async () => (await changed(confirmed.request)).length, { timeout: 30_000 }).toBe(1);
    expect((await changed(dropped.request)).length, "a Cancelled booking gets none").toBe(before);

    const user = await browser.newContext({ baseURL });
    const up = await user.newPage();
    const email = (await (await confirmed.request.get("/api/auth/me")).json()) as { email: string };
    const login = await up.request.post("/api/auth/login", { data: { email: email.email, password: demoPassword() } });
    expect(login.status()).toBe(200);
    await up.goto("/notifications");
    await expect(up.getByText("Flight time changed").first()).toBeVisible();
    await user.close();
  } finally {
    await cancelFlights(page.request, [flight]);
    await confirmed.context.close();
    await dropped.context.close();
  }
});
