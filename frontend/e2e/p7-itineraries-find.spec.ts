// Phase 7 browser pass, area itineraries: hotels and flights found from the editor (ITN-25, ITN-26) and the two Bonus items
// ITN-27 (link bookings) and ITN-28 (PDF). Sources: Requirements UPDATED.xlsx ITN-25, ITN-26, ITN-27, ITN-28, FLT-11, FLT-12,
// HTL-11 (quoted in .claude/notes/full-audit/01a-mandatory-2.md and 01b-bonus.md); Q6, Q25, Q34. Scenario ids:
// 07-browser/itineraries.md. Own accounts and itineraries; own hotel and own flights (created and cleaned up by the test).
import { expect, test } from "@playwright/test";
import { cancelFlights, createFlight as createAirlineFlight, fixtureDay, sessionAs, AIRLINE_MOD } from "./support/p7-flights";
import { adminApi, createHotel, deactivate } from "./support/p7-hotels";
import { holdOne, openFlight, paidFlight } from "./support/p7-bookings";
import { addDays, base, choose, createItinerary, dayCard, getItinerary, getSummary, isoIn, makeTraveler, money, removeAll, shown } from "./support/p7-itineraries";

// source: ITN-25 "pick a city group ... view hotels available for that group's dates (check-in = date of the group's first day,
// check-out = the day after its last day) and a guest count and number of rooms they enter, reusing hotel search (HTL-11)"
test("IT-27 Find hotels on a city group uses its first day as check-in, the day after its last day as check-out, and the guests and rooms entered", async ({ page, playwright }, info) => {
  test.setTimeout(150_000);
  const admin = await adminApi(playwright, base(info));
  const hotel = await createHotel(playwright, base(info), admin, {
    tag: "itn", cityId: "riyadh", countryCode: "SA",
    rooms: [{ roomNumber: "1", type: "Single", beds: 1, maxOccupancy: 2, pricePerNight: 9000 }],
  });
  const start = isoIn(5);
  await makeTraveler(page.request, "it27");
  const made = await createItinerary(page.request, { startDate: start, cities: ["riyadh", "riyadh", "dubai"] });
  try {
    await page.goto(`/my/itineraries/${made.id}`);
    await page.getByRole("button", { name: `Find hotels in Riyadh, starting ${shown(start)}` }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(`Check-in ${shown(start)}`);
    await expect(dialog).toContainText(`Check-out ${shown(addDays(start, 2))}`);
    await dialog.getByRole("button", { name: "More guests" }).click();
    const request = page.waitForRequest((r) => r.url().includes(`/api/itineraries/${made.id}/hotels`));
    await dialog.getByRole("button", { name: "Search hotels" }).click();
    const query = new URL((await request).url()).searchParams;
    expect([query.get("dayId"), query.get("guests"), query.get("rooms")]).toEqual([made.dayIds[0], "2", "1"]);
    await expect(dialog.getByText(hotel.name)).toBeVisible({ timeout: 30_000 });
    const api = (await (await page.request.get(`/api/itineraries/${made.id}/hotels?dayId=${made.dayIds[0]}&guests=2&rooms=1`)).json()) as { checkIn: string; checkOut: string; items: { id: string }[] };
    expect([api.checkIn, api.checkOut]).toEqual([start, addDays(start, 2)]);
    expect(api.items.map((h) => h.id)).toContain(hotel.id);

    // the Dubai group is a different group with its own dates
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Find hotels in Dubai/ }).click();
    await expect(page.getByRole("dialog")).toContainText(`Check-in ${shown(addDays(start, 2))}`);
    await expect(page.getByRole("dialog")).toContainText(`Check-out ${shown(addDays(start, 3))}`);
  } finally {
    await removeAll(page.request, [made.id]);
    await deactivate(admin, hotel.id);
  }
});

// source: ITN-26 "search one-way or round-trip flights from a chosen origin airport to any airport in the city of the itinerary's
// first day. The outbound date defaults to the start date and the return date to the last day's date; the search reuses FLT-11
// and FLT-12"
test("IT-28 Find flights defaults the outbound date to the start date and the return date to the last day, one way and round trip", async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  const out = fixtureDay();
  const start = isoIn(out);
  const airline = await sessionAs(browser, base(info), AIRLINE_MOD);
  const cabins = [{ cabinClass: "economy", seats: 10, price: 15000 }];
  const outbound = await createAirlineFlight(airline.request, { from: "RUH", to: "DXB", dayOffset: out, time: "10:00", durationMin: 120, cabins });
  const back = await createAirlineFlight(airline.request, { from: "DXB", to: "RUH", dayOffset: out + 1, time: "10:00", durationMin: 120, cabins });
  await makeTraveler(page.request, "it28");
  const made = await createItinerary(page.request, { startDate: start, cities: ["dubai", "dubai"] });
  try {
    await page.goto(`/my/itineraries/${made.id}`);
    const panel = page.getByRole("heading", { name: "Find flights" }).locator("xpath=..");
    await expect(panel).toContainText("Destination: Dubai");
    await choose(panel, /^Origin airport/, /^RUH/);
    await expect(panel.getByRole("button", { name: /^Departure date/ })).toContainText(shown(start));
    await panel.getByRole("button", { name: "Search flights" }).click();
    await expect(panel.getByText(outbound.flightNumber).first()).toBeVisible({ timeout: 30_000 });
    const oneWay = (await (await page.request.get(`/api/itineraries/${made.id}/flights?origin=RUH&tripType=one_way&departureDate=${start}`)).json()) as { items: { id: string }[] };
    expect(oneWay.items.map((f) => f.id)).toContain(outbound.id);

    await choose(panel, /^Trip type/, "Round trip");
    await expect(panel.getByRole("button", { name: /^Return date/ })).toContainText(shown(addDays(start, 1)));
    await panel.getByRole("button", { name: "Search flights" }).click();
    await expect(panel.getByText(outbound.flightNumber).first()).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByText(back.flightNumber).first()).toBeVisible();
    const round = (await (await page.request.get(`/api/itineraries/${made.id}/flights?origin=RUH&tripType=round_trip&departureDate=${start}&returnDate=${addDays(start, 1)}`)).json()) as { outbound: { items: { id: string }[] }; return: { items: { id: string }[] } };
    expect(round.outbound.items.map((f) => f.id)).toContain(outbound.id);
    expect(round.return.items.map((f) => f.id)).toContain(back.id);
  } finally {
    await removeAll(page.request, [made.id]);
    await cancelFlights(airline.request, [outbound, back]);
    await airline.context.close();
  }
});

// source: ITN-27 (Bonus) "booked flights and hotels linked to itinerary days, feeding the budget"; Q25 linkable = Confirmed +
// Completed; Q34 unlinking is kept (DELETE /api/itineraries/:id/bookings/:linkId). A Pending Payment booking is refused.
// Paid through the API with Stripe's test card (needs `stripe listen`: the booking is confirmed by the webhook, 90 s).
test("IT-29 a Confirmed flight booking is linked to a day, feeds the budget and can be unlinked; a Pending Payment one cannot be linked", async ({ page }) => {
  test.setTimeout(240_000);
  await makeTraveler(page.request, "it29");
  const dayOut = 20 + Math.floor(Math.random() * 30);
  const confirmed = await openFlight(page.request, "CAI", "DXB", dayOut);
  const pendingFlight = await openFlight(page.request, "CAI", "DXB", dayOut + 1);
  const made = await createItinerary(page.request, { startDate: isoIn(dayOut), cities: ["dubai"] });
  try {
    const paid = await paidFlight(page.request, confirmed);
    const pending = await holdOne(page.request, pendingFlight);

    await page.goto(`/my/itineraries/${made.id}`);
    const card = dayCard(page, 1);
    await card.getByRole("button", { name: "Link a booking" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: `Link ${confirmed.flightNumber}` })).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByRole("button", { name: `Link ${pendingFlight.flightNumber}` })).toHaveCount(0);
    const refused = await page.request.post(`/api/itineraries/${made.id}/bookings`, { data: { bookingType: "flight", bookingId: pending.id, dayId: made.dayIds[0] } });
    expect(refused.status()).toBeGreaterThanOrEqual(400);
    expect(refused.status()).toBeLessThan(500);

    await dialog.getByRole("button", { name: `Link ${confirmed.flightNumber}` }).click();
    await expect(card.getByRole("button", { name: "Unlink" })).toBeVisible({ timeout: 30_000 });
    const stored = await getItinerary(page.request, made.id);
    expect(stored.linkedBookings?.map((l) => [l.bookingType, l.bookingId, l.dayId, l.status])).toEqual([["flight", paid.id, made.dayIds[0], "confirmed"]]);
    const summary = await getSummary(page.request, made.id);
    expect(summary.linkedBookings?.total[paid.currency]).toBeCloseTo(paid.totalAmount / 100, 2);
    await expect(page.getByRole("complementary", { name: "Itinerary budget" })).toContainText(money(paid.currency, paid.totalAmount / 100));

    await card.getByRole("button", { name: "Unlink" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Unlink" }).click();
    await expect.poll(async () => (await getItinerary(page.request, made.id)).linkedBookings ?? []).toHaveLength(0);
    expect((await (await page.request.get(`/api/flight-bookings/${paid.id}`)).json()).status, "the booking itself stays Confirmed").toBe("confirmed");
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-28 (Bonus) "export or print an itinerary as PDF"; Q6 (PDF export). The PDF's inner text is compressed and no PDF
// reader is installed: the content (days, activities, budget) is NOT checked here; the file type, name and owner-only access are.
test("IT-30 Export PDF downloads a PDF named after the itinerary, Open / Print opens it in a tab, and another user cannot get it", async ({ page, playwright }, info) => {
  await makeTraveler(page.request, "it30");
  const made = await createItinerary(page.request, { title: `P7 pdf ${Date.now()}`, startDate: "2027-06-01", cities: ["cairo"] });
  const other = await (await import("./support/p7-itineraries")).otherTraveler(playwright, base(info), "it30b");
  try {
    await page.goto(`/my/itineraries/${made.id}`);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export PDF" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^itinerary-.*\.pdf$/);
    const bytes = (await import("node:fs")).readFileSync((await file.path())!);
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");

    const api = await page.request.get(`/api/itineraries/${made.id}/pdf`);
    expect(api.status()).toBe(200);
    expect(api.headers()["content-type"]).toContain("application/pdf");
    expect((await api.body()).length).toBeGreaterThan(500);

    const popup = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Open / Print" }).click();
    expect((await popup).url()).toBeTruthy();

    expect([403, 404]).toContain((await other.get(`/api/itineraries/${made.id}/pdf`)).status());
  } finally {
    await removeAll(page.request, [made.id]);
  }
});
