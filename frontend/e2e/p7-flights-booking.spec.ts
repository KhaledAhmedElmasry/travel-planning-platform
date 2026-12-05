// Phase 7 browser pass, area flights: booking start (FL-17 .. FL-27, FL-33, FL-34).
// Sources: Excel FLT-12, FLT-19, FLT-21, FLT-22, FLT-30, FLT-06, ACC-10, ACC-11, ACC-15, PAY-02 (quoted in
// .claude/notes/full-audit/01a-mandatory-1.md / -2.md). Holds are made as demo.traveler3 (and one fresh audit account)
// on fixture flights that the test creates as demo.airline on routes no other spec uses; the finally block cancels the
// flight, which also expires its holds. Mutating tests are desktop-only. Nothing here pays: no Stripe.
import { expect, test, type Page } from "@playwright/test";
import { loginAsDemo, demoPassword } from "./support/login";
import {
  AIRLINE_MOD,
  TRAVELER,
  adult,
  bookUrl,
  cancelFlights,
  createFlight,
  demoDetails,
  detailsApi,
  dobFor,
  fillPassenger,
  fixtureDay,
  holdApi,
  priceText,
  searchApi,
  sessionAs,
} from "./support/p7-flights";

const ECON = (seats: number, price = 20000) => [{ cabinClass: "economy", seats, price }];
const route = { from: "RUH", to: "DXB", time: "10:00", durationMin: 150 } as const;
const quoteResponse = (page: Page) => page.waitForResponse((r) => r.url().endsWith("/api/flight-bookings") && r.request().method() === "POST");
const holdResponse = (page: Page) => page.waitForResponse((r) => r.url().endsWith("/api/flight-bookings/hold") && r.request().method() === "POST");

// source: Excel FLT-22 "If payment does not succeed within the hold, the booking becomes Expired"; scenario FL-17 (screen part).
// The browser clock is jumped 11 minutes (page.clock); the backend row is still pending_payment here, its real expiry is the
// next test.
test("FL-17 on the summary the page notices the hold ran out: expired message, Search again, policies not usable", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates a hold");
  const am = await sessionAs(browser, baseURL, AIRLINE_MOD);
  const f = await createFlight(am.request, { ...route, dayOffset: fixtureDay(), cabins: ECON(5) });
  try {
    await loginAsDemo(page, TRAVELER);
    await page.clock.install();
    await page.goto(bookUrl(f.id, "economy", "&adults=1"));
    await fillPassenger(page, "Adult 1", "Mona Hassan", "1990-01-01");
    await page.getByRole("button", { name: "Continue" }).click();
    const hold = holdResponse(page);
    await page.getByRole("button", { name: "Proceed to payment" }).click();
    expect((await hold).status()).toBe(201);
    await expect(page.getByRole("checkbox")).toBeVisible();
    await page.clock.fastForward("11:00");
    await expect(page.getByText("The seat hold has expired. Please search again.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Search again" })).toBeVisible();
    await expect(page.getByRole("checkbox")).toHaveCount(0);
  } finally {
    await cancelFlights(am.request, [f]);
    await am.context.close();
  }
});

// source: Excel FLT-22 "booking becomes Expired and the seats are released". Real time: about 11 minutes (the hold is 10 minutes,
// the backend sweeps every minute). Run it on its own when needed: --grep "real expiry".
test("FL-17 real expiry: after 10 minutes the booking is expired and the seats are back", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates a hold");
  test.setTimeout(15 * 60_000);
  const am = await sessionAs(browser, baseURL, AIRLINE_MOD);
  const f = await createFlight(am.request, { ...route, dayOffset: fixtureDay(), cabins: ECON(3) });
  try {
    await loginAsDemo(page, TRAVELER);
    const res = await holdApi(page.request, [{ flightId: f.id, cabinClass: "economy" }], [adult()]);
    expect(res.status()).toBe(201);
    const booking = (await res.json()) as { id: string };
    expect((await detailsApi(page.request, f.id)).cabins[0].seatsRemaining).toBe(2);
    await expect
      .poll(async () => ((await (await page.request.get(`/api/flight-bookings/${booking.id}`)).json()) as { status: string }).status, { timeout: 12.5 * 60_000, intervals: [15_000] })
      .toBe("expired");
    expect((await detailsApi(page.request, f.id)).cabins[0].seatsRemaining).toBe(3);
  } finally {
    await cancelFlights(am.request, [f]);
    await am.context.close();
  }
});

// source: scenario FL-18 (F-p5-6): FLT-22 hold of 10 minutes; PAY-02 policies before payment. The page must notice the end of
// the hold while it is open on the policy step, not only at page open.
test("FL-18 the payment page notices the hold ending while the policy step is open", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates a hold");
  const am = await sessionAs(browser, baseURL, AIRLINE_MOD);
  const f = await createFlight(am.request, { ...route, dayOffset: fixtureDay(), cabins: ECON(5) });
  try {
    await loginAsDemo(page, TRAVELER);
    const res = await holdApi(page.request, [{ flightId: f.id, cabinClass: "economy" }], [adult()]);
    const booking = (await res.json()) as { id: string };
    await page.clock.install();
    await page.goto(`/checkout/flight/${booking.id}`);
    await expect(page.getByRole("checkbox")).toBeVisible();
    await page.clock.fastForward("11:00");
    await expect(page.getByText("Your hold has expired, so this booking can no longer be paid.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Search again" })).toBeVisible();
    await expect(page.getByRole("checkbox")).toHaveCount(0);
  } finally {
    await cancelFlights(am.request, [f]);
    await am.context.close();
  }
});

// source: Excel ACC-10 (a guest who tries a restricted action logs in first and comes back); FLT-19 actor Registered User.
// The redirect itself: flight-booking.spec.ts:25.
test("FL-19 a guest logs in from the redirect and lands on the booking page", async ({ page }) => {
  const d = await demoDetails(page.request);
  const target = bookUrl(d.id, d.cabins.find((c) => !c.soldOut)!.cabinClass, "&adults=1");
  await page.goto(target);
  await expect(page).toHaveURL(/\/(resume-session|login)\?returnTo=/);
  await page.getByLabel("Email").fill(TRAVELER);
  await page.getByLabel("Password", { exact: false }).first().fill(demoPassword());
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(new RegExp(`/flights/${d.id}/book\\?cabinClass=`));
  await expect(page.getByRole("heading", { level: 1, name: "Book a flight" })).toBeVisible();
});

// source: Excel FLT-19, FLT-21 "booking summary (flight, passengers, baggage, total) before payment", FLT-22 "Pending Payment
// status held for 10 minutes", seats held (availability total - booked - held decreases)
test("FL-20 one adult with one extra bag: summary lists everything, the hold is pending_payment for 10 minutes, one seat held", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates a hold");
  const am = await sessionAs(browser, baseURL, AIRLINE_MOD);
  const f = await createFlight(am.request, { ...route, dayOffset: fixtureDay(), cabins: ECON(5) });
  try {
    const before = await detailsApi(page.request, f.id);
    const bag = before.extraBaggage;
    expect(bag.maxExtraBagsPerPassenger, "Demo Air sells extra bags").toBeGreaterThan(0);
    await loginAsDemo(page, TRAVELER);
    await page.goto(bookUrl(f.id, "economy", "&adults=1"));
    await fillPassenger(page, "Adult 1", "Mona Hassan", "1990-01-01");
    const card = page.getByRole("group", { name: "Adult 1", exact: true });
    await card.getByRole("button", { name: "More extra bags" }).click();
    await card.getByLabel("Bag 1 weight (kg)").fill("10");
    const quoted = quoteResponse(page);
    await page.getByRole("button", { name: "Continue" }).click();
    const quote = (await (await quoted).json()) as { totalAmount: number };
    expect(quote.totalAmount).toBe(20000 + bag.extraBagPrice);
    const main = page.getByRole("main");
    await expect(main.getByText(`${before.airline.name} ${f.flightNumber}`).first()).toBeVisible();
    await expect(main.getByText("Mona Hassan")).toBeVisible();
    await expect(main.getByText(/1 extra bag/)).toBeVisible();
    await expect(main.getByText("Total · 1 seat")).toBeVisible();
    await expect(main.getByText(priceText(quote.totalAmount)).last()).toBeVisible();

    const hold = holdResponse(page);
    await page.getByRole("button", { name: "Proceed to payment" }).click();
    const res = await hold;
    expect(res.status()).toBe(201);
    const created = (await res.json()) as { id: string; status: string; holdExpiresAt: string };
    expect(created.status).toBe("pending_payment");
    const left = new Date(created.holdExpiresAt).getTime() - Date.now();
    expect(left).toBeGreaterThan(9 * 60_000);
    expect(left).toBeLessThanOrEqual(10 * 60_000 + 5_000);
    const read = (await (await page.request.get(`/api/flight-bookings/${created.id}`)).json()) as { status: string; totalAmount: number };
    expect(read).toMatchObject({ status: "pending_payment", totalAmount: quote.totalAmount });
    expect((await detailsApi(page.request, f.id)).cabins[0].seatsRemaining).toBe(4);
  } finally {
    await cancelFlights(am.request, [f]);
    await am.context.close();
  }
});

// source: Excel FLT-19 "enter each passenger's full name, date of birth and passport/ID number"; 01a-1 FLT-19 scenario 2 (missing
// field rejected) and 8 (DOB must match the type, FLT-12). Name/passport format rules are not in source (Q0): only empty values.
test("FL-21 empty fields, future date of birth and a wrong age are field errors per passenger; nothing is sent", async ({ page }) => {
  await loginAsDemo(page, TRAVELER);
  const d = await demoDetails(page.request);
  const cabin = d.cabins.find((c) => !c.soldOut && c.seatsRemaining >= 2)!;
  const dep = d.departureLocal.slice(0, 10);
  const posts: string[] = [];
  page.on("request", (r) => r.method() === "POST" && r.url().includes("/api/flight-bookings") && posts.push(r.url()));

  await page.goto(bookUrl(d.id, cabin.cabinClass, "&adults=2"));
  const a1 = page.getByRole("group", { name: "Adult 1", exact: true });
  const a2 = page.getByRole("group", { name: "Adult 2", exact: true });
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(a1.getByText("Enter the full name.")).toBeVisible();
  await expect(a1.getByText("Enter the date of birth.")).toBeVisible();
  await expect(a1.getByText("Enter the passport or ID number.")).toBeVisible();

  // passenger 1 valid, passenger 2 blank: errors only on passenger 2
  await fillPassenger(page, "Adult 1", "Mona Hassan", dobFor("adult", dep));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(a2.getByText("Enter the full name.")).toBeVisible();
  await expect(a1.getByText(/^Enter the/)).toHaveCount(0);

  // future date of birth, an age that does not fit the type, and a blank (spaces) passport
  await fillPassenger(page, "Adult 2", "Omar Hassan", `${Number(dep.slice(0, 4)) + 1}-01-01`, "   ");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(a2.getByText("The date of birth cannot be after the departure date.")).toBeVisible();
  await expect(a2.getByText("Enter the passport or ID number.")).toBeVisible();
  await a2.getByLabel(/Date of birth/).fill(dobFor("child", dep));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(a2.getByText(/^Adults must be/)).toBeVisible();
  expect(posts, "no booking request was sent").toHaveLength(0);
});

// source: Excel FLT-19 "optionally add extra baggage (bags and weight) per passenger up to the airline's maximum, with any baggage
// fee added to the booking total"; 01a-1 FLT-19 scenarios 3-5. Fee per bag regardless of weight: not in source (Q0).
test("FL-22 extra bags: up to the maximum, fee added to the total, over the weight is refused", async ({ page }) => {
  await loginAsDemo(page, TRAVELER);
  const d = await demoDetails(page.request);
  const cabin = d.cabins.find((c) => !c.soldOut)!;
  const { extraBagPrice, maxExtraBagsPerPassenger: max } = d.extraBaggage;
  expect(max).toBeGreaterThan(0);
  const dep = d.departureLocal.slice(0, 10);
  const posts: string[] = [];
  page.on("request", (r) => r.method() === "POST" && r.url().includes("/api/flight-bookings") && posts.push(r.url()));

  await page.goto(bookUrl(d.id, cabin.cabinClass, "&adults=1"));
  await fillPassenger(page, "Adult 1", "Mona Hassan", dobFor("adult", dep));
  const card = page.getByRole("group", { name: "Adult 1", exact: true });
  for (let i = 0; i < max; i++) await card.getByRole("button", { name: "More extra bags" }).click();
  await expect(card.getByRole("button", { name: "More extra bags" })).toBeDisabled(); // over the maximum is blocked
  await expect(card).toContainText(priceText(max * extraBagPrice));
  for (let i = 1; i <= max; i++) await card.getByLabel(`Bag ${i} weight (kg)`).fill(String(cabin.maxBagWeightKg + 1));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(card.getByText(`At most ${cabin.maxBagWeightKg} kg.`).first()).toBeVisible();
  expect(posts).toHaveLength(0);

  for (let i = 1; i <= max; i++) await card.getByLabel(`Bag ${i} weight (kg)`).fill("10");
  const quoted = quoteResponse(page);
  await page.getByRole("button", { name: "Continue" }).click();
  const quote = (await (await quoted).json()) as { totalAmount: number; passengers: { baggageFee: number }[] };
  expect(quote.passengers[0].baggageFee).toBe(max * extraBagPrice);
  expect(quote.totalAmount).toBe(cabin.price + max * extraBagPrice);
  await expect(page.getByText(priceText(quote.totalAmount)).last()).toBeVisible();

  // the API refuses what the form prevents
  const segments = [{ flightId: d.id, cabinClass: cabin.cabinClass }];
  const base = { ...adult(), extraBags: [] as { weightKg: number }[] };
  const tooMany = { ...base, extraBags: Array.from({ length: max + 1 }, () => ({ weightKg: 10 })) };
  const tooHeavy = { ...base, extraBags: [{ weightKg: cabin.maxBagWeightKg + 1 }] };
  for (const p of [tooMany, tooHeavy]) {
    expect((await page.request.post("/api/flight-bookings", { data: { segments, passengers: [p] } })).status()).toBe(400);
  }
});

// source: scenario FL-23 (F-fe-flights-2, G11): the bag fee preview must equal the summary. A bag is charged on each flight of the
// booking: not in source (Q0), pinned as the current rule.
test("FL-23 round trip: the bag fee preview equals the fee and the total on the summary", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates fixture flights");
  const am = await sessionAs(browser, baseURL, AIRLINE_MOD);
  const day = fixtureDay();
  const out = await createFlight(am.request, { ...route, dayOffset: day, cabins: ECON(5) });
  const back = await createFlight(am.request, { from: "DXB", to: "RUH", dayOffset: day + 1, time: "10:00", durationMin: 150, cabins: ECON(5, 22000) });
  try {
    const bag = (await detailsApi(page.request, out.id)).extraBaggage;
    expect(bag.maxExtraBagsPerPassenger).toBeGreaterThan(0);
    await loginAsDemo(page, TRAVELER);
    await page.goto(bookUrl(out.id, "economy", `&returnFlightId=${back.id}&returnCabinClass=economy&adults=1`));
    await fillPassenger(page, "Adult 1", "Mona Hassan", "1990-01-01");
    const card = page.getByRole("group", { name: "Adult 1", exact: true });
    await card.getByRole("button", { name: "More extra bags" }).click();
    await card.getByLabel("Bag 1 weight (kg)").fill("10");
    const fee = 2 * bag.extraBagPrice;
    await expect(card).toContainText(priceText(fee));
    const quoted = quoteResponse(page);
    await page.getByRole("button", { name: "Continue" }).click();
    const quote = (await (await quoted).json()) as { totalAmount: number; passengers: { baggageFee: number }[] };
    expect(quote.passengers[0].baggageFee).toBe(fee);
    expect(quote.totalAmount).toBe(20000 + 22000 + fee);
    const main = page.getByRole("main");
    await expect(main.getByText(/Outbound ·/)).toBeVisible();
    await expect(main.getByText(/Return ·/)).toBeVisible();
    await expect(main.getByText(`${priceText(fee)} bags`)).toBeVisible();
    await expect(main.getByText(priceText(quote.totalAmount)).last()).toBeVisible();
  } finally {
    await cancelFlights(am.request, [out, back]);
    await am.context.close();
  }
});

// source: Excel FLT-21 summary before payment; GEN-14 (going back keeps what the user typed). Back and Continue make no hold.
test("FL-24 Back from the summary keeps the passenger data; an edit shows on the new summary; no hold is made", async ({ page }) => {
  await loginAsDemo(page, TRAVELER);
  const d = await demoDetails(page.request);
  const cabin = d.cabins.find((c) => !c.soldOut)!;
  const holds: string[] = [];
  page.on("request", (r) => r.method() === "POST" && r.url().endsWith("/hold") && holds.push(r.url()));
  await page.goto(bookUrl(d.id, cabin.cabinClass, "&adults=1"));
  await fillPassenger(page, "Adult 1", "Mona Hassan", "1990-01-01");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("main").getByText("Mona Hassan")).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  const card = page.getByRole("group", { name: "Adult 1", exact: true });
  await expect(card.getByLabel(/Full name/)).toHaveValue("Mona Hassan");
  await expect(card.getByLabel(/Date of birth/)).toHaveValue("1990-01-01");
  await expect(card.getByLabel(/Passport or ID number/)).toHaveValue("A1234567");
  await card.getByLabel(/Full name/).fill("Mona Hassan Ali");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("main").getByText("Mona Hassan Ali")).toBeVisible();
  expect(holds).toHaveLength(0);
});

// source: Excel FLT-22 "Concurrent requests shall never result in more seats booked than available". Two users (demo.traveler3 and
// a fresh audit account) each ask for both seats of a 2-seat cabin at the same moment: exactly one hold is created.
test("FL-25 two users take the last two seats at the same moment: exactly one succeeds", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates holds");
  test.setTimeout(120_000);
  const am = await sessionAs(browser, baseURL, AIRLINE_MOD);
  const f = await createFlight(am.request, { ...route, dayOffset: fixtureDay(), cabins: ECON(2) });
  const other = await browser.newContext({ baseURL });
  try {
    await loginAsDemo(page, TRAVELER);
    const password = `Aa1!${crypto.randomUUID()}`; // runtime only, never stored
    const email = `audit.fl25.${Date.now()}@example.test`;
    expect((await other.request.post("/api/auth/register", { data: { name: "Audit Racer", email, password, acceptTerms: true } })).status()).toBe(201);
    expect((await other.request.post("/api/auth/login", { data: { email, password } })).status()).toBe(200);
    const second = await other.newPage();

    const prepare = async (p: Page) => {
      await p.goto(bookUrl(f.id, "economy", "&adults=2"));
      await fillPassenger(p, "Adult 1", "Mona Hassan", "1990-01-01");
      await fillPassenger(p, "Adult 2", "Omar Hassan", "1988-05-05");
      await p.getByRole("button", { name: "Continue" }).click();
      await expect(p.getByRole("button", { name: "Proceed to payment" })).toBeVisible();
    };
    await Promise.all([prepare(page), prepare(second)]);

    const holds = [holdResponse(page), holdResponse(second)];
    await Promise.all([page.getByRole("button", { name: "Proceed to payment" }).click(), second.getByRole("button", { name: "Proceed to payment" }).click()]);
    const statuses = (await Promise.all(holds)).map((r) => r.status()).sort();
    expect(statuses).toEqual([201, 409]);
    const winner = (await holds[0]).status() === 201 ? page : second;
    const loser = winner === page ? second : page;
    await expect(winner.getByRole("checkbox")).toBeVisible();
    await expect(loser.getByRole("alert").and(loser.locator(":not(#__next-route-announcer__)"))).toContainText(/seats/i);
    await expect(loser.getByRole("link", { name: "Back to the search" })).toBeVisible();
    const d = await detailsApi(page.request, f.id);
    expect(d.cabins[0]).toMatchObject({ seatsRemaining: 0, soldOut: true });
  } finally {
    await cancelFlights(am.request, [f]);
    await other.close();
    await am.context.close();
  }
});

// source: Excel FLT-22 (seats are reserved only if enough remain), FLT-04 cabin seats; a cabin with 0 seats cannot be booked
test("FL-26 a sold-out cabin has no Book button and its booking URL says it can't be booked", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates a hold");
  const am = await sessionAs(browser, baseURL, AIRLINE_MOD);
  const f = await createFlight(am.request, { ...route, dayOffset: fixtureDay(), cabins: [{ cabinClass: "economy", seats: 1, price: 20000 }, { cabinClass: "business", seats: 3, price: 50000 }] });
  try {
    await loginAsDemo(page, TRAVELER);
    expect((await holdApi(page.request, [{ flightId: f.id, cabinClass: "economy" }], [adult()])).status()).toBe(201);
    const d = await detailsApi(page.request, f.id);
    expect(d.cabins.find((c) => c.cabinClass === "economy")).toMatchObject({ seatsRemaining: 0, soldOut: true });
    const found = (await searchApi(page.request, `origin=RUH&destination=DXB&departureDate=${f.date}`)).items.find((i) => i.id === f.id);
    expect(found?.cabins.some((c) => c.cabinClass === "economy") ?? false).toBe(false);

    await page.goto(`/flights/${f.id}`);
    const rows = page.getByRole("region", { name: "Cabins and fares" }).getByRole("listitem");
    await expect(rows.filter({ hasText: "Sold out" })).toContainText("No seats left");
    await expect(page.getByRole("link", { name: "Book Economy", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Book Business", exact: true })).toBeVisible();
    await page.goto(bookUrl(f.id, "economy", "&adults=1"));
    await expect(page.getByText("This flight can't be booked")).toBeVisible();
    await expect(page.getByText("That cabin is sold out.")).toBeVisible();
    expect((await holdApi(page.request, [{ flightId: f.id, cabinClass: "economy" }], [adult()])).status()).toBe(409);
  } finally {
    await cancelFlights(am.request, [f]);
    await am.context.close();
  }
});

// source: Excel FLT-30 only Scheduled flights are searchable or bookable; FLT-06 cancel flight (01a-2). The page for a cancelled
// flight (404 or "not available") is not in source (Q0): either is accepted, no booking may be possible.
test("FL-27 a cancelled flight is not in the search, cannot be booked and shows no Book button", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates and cancels a fixture flight");
  const am = await sessionAs(browser, baseURL, AIRLINE_MOD);
  const f = await createFlight(am.request, { ...route, dayOffset: fixtureDay(), cabins: ECON(5) });
  try {
    await loginAsDemo(page, TRAVELER);
    expect((await searchApi(page.request, `origin=RUH&destination=DXB&departureDate=${f.date}`)).items.map((i) => i.id)).toContain(f.id);
    expect((await am.request.post(`/api/flights/${f.id}/cancel`)).status()).toBe(200);
    expect((await searchApi(page.request, `origin=RUH&destination=DXB&departureDate=${f.date}`)).items.map((i) => i.id)).not.toContain(f.id);
    await page.goto(`/flights?origin=RUH&destination=DXB&departureDate=${f.date}`);
    await expect(page.getByRole("region", { name: "Search results" })).toBeVisible();
    await expect(page.getByRole("article").filter({ hasText: f.flightNumber })).toHaveCount(0);

    const res = await page.goto(`/flights/${f.id}`);
    if (res?.status() !== 404) {
      const d = await detailsApi(page.request, f.id);
      expect(d.bookable).toBe(false);
      await expect(page.getByText(d.bookableReason ?? "This flight can no longer be booked.")).toBeVisible();
    }
    await expect(page.getByRole("link", { name: /^Book / })).toHaveCount(0);
    const hold = await holdApi(page.request, [{ flightId: f.id, cabinClass: "economy" }], [adult()]);
    expect([400, 404, 409]).toContain(hold.status());
  } finally {
    await cancelFlights(am.request, [f]);
    await am.context.close();
  }
});

// source: Excel FLT-30 "Scheduled, Cancelled or Departed"; only Scheduled flights are searchable or bookable. The flight is created
// to depart in about 2.5 minutes (FLT-03 needs a future departure) and the test waits until it has departed.
test("FL-27 a flight that has departed leaves the search and cannot be booked", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates a fixture flight and waits for its departure");
  test.setTimeout(8 * 60_000);
  const am = await sessionAs(browser, baseURL, AIRLINE_MOD);
  const soon = new Date(Date.now() + 3 * 3_600_000 + 150_000).toISOString().slice(0, 16); // Riyadh local, UTC+3
  const f = await createFlight(am.request, { ...route, dayOffset: 0, departureLocal: soon, cabins: ECON(5) });
  try {
    await loginAsDemo(page, TRAVELER);
    await expect.poll(async () => (await detailsApi(page.request, f.id)).bookable, { timeout: 5 * 60_000, intervals: [10_000] }).toBe(false);
    const date = soon.slice(0, 10);
    expect((await searchApi(page.request, `origin=RUH&destination=DXB&departureDate=${date}`)).items.map((i) => i.id)).not.toContain(f.id);
    await page.goto(`/flights/${f.id}`);
    await expect(page.getByRole("link", { name: /^Book / })).toHaveCount(0);
    await expect(page.getByText(/no longer be booked|departed|not scheduled/i).first()).toBeVisible();
    expect((await holdApi(page.request, [{ flightId: f.id, cabinClass: "economy" }], [adult()])).status()).toBe(409);
  } finally {
    await cancelFlights(am.request, [f]);
    await am.context.close();
  }
});

// source: Excel ACC-15 "deactivated airline": its flights leave the search and cannot be booked, existing bookings stay valid
// (01a-2 ACC-15; Khaled decision 2026-12-04 "Block all pages, but keep reservations"). Uses its OWN new airline and moderator,
// never Demo Air. The deactivated airline and the two accounts stay in the database (no delete endpoint).
test("FL-33 after the admin deactivates an airline its flight leaves the search; the existing hold stays readable", async ({ page, browser, baseURL, isMobile }) => {
  test.skip(isMobile, "creates an airline");
  test.setTimeout(120_000);
  const admin = await sessionAs(browser, baseURL, "admin");
  const stamp = Date.now().toString(36);
  const code = `Z${stamp.slice(-2).toUpperCase()}`;
  const rnd = () => crypto.randomUUID().replace(/-/g, "");
  const temp = `Tmp${rnd().slice(0, 8)}9`;
  const strong = `Np${rnd().slice(0, 10)}9A`;
  const moderatorEmail = `audit.fl33.${stamp}@example.test`;
  const mod = await browser.newContext({ baseURL });
  try {
    const airline = await admin.request.post("/api/airlines", { multipart: { name: `Audit Air ${stamp}`, code } });
    expect(airline.status(), "create airline").toBe(201);
    const airlineId = ((await airline.json()) as { id: string }).id;
    const made = await admin.request.post("/api/admin/moderators", { data: { name: "Audit Airline Mod", email: moderatorEmail, role: "airline_moderator", providerId: airlineId, temporaryPassword: temp } });
    expect(made.status(), "create moderator").toBe(201);
    expect((await mod.request.post("/api/auth/login", { data: { email: moderatorEmail, password: temp } })).status()).toBe(200);
    expect((await mod.request.patch("/api/auth/change-password", { data: { currentPassword: temp, newPassword: strong } })).status()).toBe(200);
    expect((await mod.request.post("/api/auth/login", { data: { email: moderatorEmail, password: strong } })).status()).toBe(200);
    expect((await mod.request.put(`/api/airlines/${airlineId}/baggage-policy`, { data: { extraBagPrice: 5000, maxExtraBagsPerPassenger: 2 } })).status()).toBe(200);
    expect((await mod.request.put(`/api/airlines/${airlineId}/cancellation-policy`, { data: { tiers: [{ daysBefore: 7, refundPercentage: 100 }] } })).status()).toBe(200);
    const f = await createFlight(mod.request, { ...route, dayOffset: fixtureDay(), cabins: ECON(5) });

    await loginAsDemo(page, TRAVELER);
    const q = `origin=RUH&destination=DXB&departureDate=${f.date}`;
    expect((await searchApi(page.request, q)).items.map((i) => i.id)).toContain(f.id);
    const held = await holdApi(page.request, [{ flightId: f.id, cabinClass: "economy" }], [adult()]);
    expect(held.status()).toBe(201);
    const booking = (await held.json()) as { id: string };

    const off = await admin.request.patch(`/api/admin/providers/airline/${airlineId}/deactivate`);
    expect(off.status(), "deactivate").toBe(200);

    expect((await searchApi(page.request, q)).items.map((i) => i.id)).not.toContain(f.id);
    expect((await page.request.get(`/api/flights/${f.id}`)).status()).toBe(404);
    expect((await page.goto(`/flights/${f.id}`))?.status()).toBe(404);
    expect([400, 404, 409]).toContain((await holdApi(page.request, [{ flightId: f.id, cabinClass: "economy" }], [adult("Second Try")])).status());
    // the existing booking is still valid and readable by its owner
    const kept = await page.request.get(`/api/flight-bookings/${booking.id}`);
    expect(kept.status()).toBe(200);
    expect(((await kept.json()) as { status: string }).status).toMatch(/pending_payment|expired/);
  } finally {
    await mod.close();
    await admin.context.close();
  }
});

// source: Excel FLT-19 actor "Registered User" and ACC-11 role rules (only a registered user books); details are public: whether the
// staff roles may open them is not in source (Q0, Q-p7-fl-2): pinned as open.
test("FL-34 admin, airline moderator and hotel moderator are sent to /forbidden on the booking page; the API answers 403", async ({ browser, baseURL }) => {
  const guest = await browser.newContext({ baseURL });
  const d = await demoDetails(guest.request);
  await guest.close();
  const cabin = d.cabins.find((c) => !c.soldOut)!.cabinClass;
  for (const who of ["admin", AIRLINE_MOD, "demo.hotel.cairo@yallaway.local"]) {
    const s = await sessionAs(browser, baseURL, who);
    try {
      await s.page.goto(bookUrl(d.id, cabin, "&adults=1"));
      await expect(s.page).toHaveURL(/\/forbidden/);
      const res = await holdApi(s.request, [{ flightId: d.id, cabinClass: cabin }], [adult()]);
      expect(res.status(), `${who} hold`).toBe(403);
      expect((await s.page.goto(`/flights/${d.id}`))?.status(), `${who} details page`).toBe(200);
    } finally {
      await s.context.close();
    }
  }
});
