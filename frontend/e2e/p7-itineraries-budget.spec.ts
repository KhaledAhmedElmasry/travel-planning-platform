// Phase 7 browser pass, area itineraries: budget entries, transport costs and currency conversion in the editor.
// Sources: Requirements UPDATED.xlsx ITN-14, ITN-16, ITN-18, GEN-02 (quoted in .claude/notes/full-audit/01a-mandatory-2.md);
// Q33. Scenario ids: 07-browser/itineraries.md. Own new account and own itinerary per test, deleted in finally.
import { expect, test } from "@playwright/test";
import { addActivity, addBudget, choose, createItinerary, dayCard, getItinerary, getSummary, makeTraveler, money, removeAll, shown, totalOf } from "./support/p7-itineraries";

const START = "2027-06-01";

// source: ITN-14 "add, edit and delete ... budget entries for each day across food, accommodation, in-city transport and
// activities in a selected currency, and show the total broken down by category and by day. Totals include budget entries,
// activity costs from ITN-10 (counted under Activities) and intercity transport entries (ITN-16)."
test("IT-18 budget entries are added, edited and deleted in the editor; totals by category and by day include activity costs and intercity transport", async ({ page }) => {
  test.setTimeout(120_000);
  await makeTraveler(page.request, "it18");
  const made = await createItinerary(page.request, { startDate: START, cities: ["cairo", "cairo"] });
  try {
    // 1. one entry through the dialog, edited, then deleted
    await page.goto(`/my/itineraries/${made.id}`);
    const card = dayCard(page, 1);
    await card.getByRole("button", { name: "Add budget entry", exact: true }).click();
    let dialog = page.getByRole("dialog");
    await choose(dialog, /^Category/, "Food");
    await dialog.getByLabel(/^Amount/).fill("10");
    await choose(dialog, /^Currency/, /^USD/);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(card.getByText("Food")).toBeVisible();
    await expect(card).toContainText(money("USD", 10));
    await card.getByRole("button", { name: "Edit budget entry" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel(/^Amount/).fill("15");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(card).toContainText(money("USD", 15));
    await expect.poll(async () => (await getItinerary(page.request, made.id)).days[0].budgets.map((b) => [b.category, b.amount, b.currency])).toEqual([["food", 15, "USD"]]);
    await card.getByRole("button", { name: "Delete budget entry" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete budget entry" }).click();
    await expect.poll(async () => (await getItinerary(page.request, made.id)).days[0].budgets).toHaveLength(0);

    // 2. all four categories + an activity cost + intercity transport: totals by category and by day
    const [d1, d2] = made.dayIds;
    await addBudget(page.request, made.id, d1, "food", 10);
    await addBudget(page.request, made.id, d1, "accommodation", 20);
    await addBudget(page.request, made.id, d2, "in_city_transport", 30);
    await addBudget(page.request, made.id, d2, "activities", 40);
    await addActivity(page.request, made.id, d2, { name: "Paid", cost: 5, currency: "USD" });
    const tc = await page.request.post(`/api/itineraries/${made.id}/transport-costs`, { data: { dayId: d2, mode: "train", fromCityId: "cairo", toCityId: "dubai", amount: 7, currency: "USD" } });
    expect(tc.status()).toBe(201);
    await page.reload();
    for (const [name, usd] of [["Food", 10], ["Accommodation", 20], ["In-city transport", 30], ["Activities", 45], ["Intercity transport", 7], ["Total", 112]] as const) {
      await expect(totalOf(page, name), name).toContainText(money("USD", usd));
    }
    const summary = await getSummary(page.request, made.id);
    expect(summary.grandTotal).toEqual({ USD: 112 });
    expect(summary.totalsByCategory.activities).toEqual({ USD: 45 });
    const byDay = summary.totalsByDay.filter((d) => Object.keys(d.totals).length > 0);
    expect(byDay.length).toBeGreaterThan(0);
    for (const day of byDay) {
      await expect(page.getByRole("complementary", { name: "Itinerary budget" })).toContainText(`Day ${day.dayNumber} · ${shown(day.date.slice(0, 10))}`);
    }
    expect(byDay.reduce((sum, d) => sum + (d.totals.USD ?? 0), 0)).toBe(112);
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-14 "non-negative budget entries": -1 refused, 0 allowed. "huge number": not in source (Q0), not tested.
test("IT-19 a negative budget amount is refused (form and API) and 0 is accepted", async ({ page }) => {
  await makeTraveler(page.request, "it19");
  const made = await createItinerary(page.request, { startDate: START, cities: ["cairo"] });
  try {
    await page.goto(`/my/itineraries/${made.id}`);
    const card = dayCard(page, 1);
    await card.getByRole("button", { name: "Add budget entry", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await choose(dialog, /^Category/, "Food");
    await choose(dialog, /^Currency/, /^USD/);
    await dialog.getByLabel(/^Amount/).fill("-1");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeVisible();
    expect(await dialog.getByLabel(/^Amount/).evaluate((el: HTMLInputElement) => el.validity.rangeUnderflow)).toBe(true);
    expect((await getItinerary(page.request, made.id)).days[0].budgets).toHaveLength(0);
    const api = await page.request.post(`/api/itineraries/${made.id}/days/${made.dayIds[0]}/budgets`, { data: { category: "food", amount: -1, currency: "USD" } });
    expect(api.status()).toBe(400);
    expect(JSON.stringify(await api.json())).toContain("non-negative");

    await dialog.getByLabel(/^Amount/).fill("0");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => (await getItinerary(page.request, made.id)).days[0].budgets.map((b) => b.amount)).toEqual([0]);
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-16 "intercity transport entries": mode, from-city, to-city, amount, currency, day; listed on its day, counted in
// the total (ITN-14 "intercity transport entries (ITN-16)")
test("IT-20 a transport cost is added, edited and deleted; it is listed on its day and counted in the total", async ({ page }) => {
  await makeTraveler(page.request, "it20");
  const made = await createItinerary(page.request, { startDate: START, cities: ["cairo", "dubai"] });
  try {
    await page.goto(`/my/itineraries/${made.id}`);
    const card = dayCard(page, 2);
    await card.getByRole("button", { name: "Add transport cost", exact: true }).click();
    let dialog = page.getByRole("dialog");
    await choose(dialog, /^Mode/, "Train");
    await choose(dialog, /^From city/, "Cairo");
    await choose(dialog, /^To city/, "Dubai");
    await dialog.getByLabel(/^Amount/).fill("50");
    await choose(dialog, /^Currency/, /^USD/);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(card.getByText(/Train Cairo to Dubai/)).toContainText(money("USD", 50));
    let stored = (await getItinerary(page.request, made.id)).transportCosts;
    expect(stored.map((t) => [t.dayId, t.mode, t.fromCityId, t.toCityId, t.amount, t.currency])).toEqual([[made.dayIds[1], "train", "cairo", "dubai", 50, "USD"]]);
    await expect(totalOf(page, "Intercity transport")).toContainText(money("USD", 50));
    await expect(totalOf(page, "Total")).toContainText(money("USD", 50));

    await card.getByRole("button", { name: "Edit transport cost" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel(/^Amount/).fill("60");
    await choose(dialog, /^Mode/, "Bus");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(card.getByText(/Bus Cairo to Dubai/)).toContainText(money("USD", 60));
    await expect(totalOf(page, "Total")).toContainText(money("USD", 60));

    await card.getByRole("button", { name: "Delete transport cost" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete transport cost" }).click();
    await expect.poll(async () => (await getItinerary(page.request, made.id)).transportCosts).toHaveLength(0);
    stored = (await getItinerary(page.request, made.id)).transportCosts;
    expect(stored).toEqual([]);
    expect((await getSummary(page.request, made.id)).grandTotal).toEqual({});
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-18 "convert all itinerary budget amounts to the user's preferred currency ... using exchange rates fetched once
// per day ... cached in the database, and show the rate date"; Q33. The once-a-day cache is checked through the API only
// (two reads, same rate date and totals); the database itself is not read.
test("IT-21 the editor shows the budget converted to the preferred currency with the rate date, and to a currency chosen on the page", async ({ page }) => {
  await makeTraveler(page.request, "it21");
  expect((await page.request.patch("/api/users/me", { data: { preferredCurrency: "EUR" } })).status()).toBe(200);
  const made = await createItinerary(page.request, { startDate: START, cities: ["cairo"] });
  try {
    await addBudget(page.request, made.id, made.dayIds[0], "food", 100);
    const first = (await getSummary(page.request, made.id)).convertedTotal;
    const second = (await getSummary(page.request, made.id)).convertedTotal;
    expect(first?.currency).toBe("EUR");
    expect(second?.rateDate).toBe(first?.rateDate);
    expect(second?.grandTotal).toEqual(first?.grandTotal);

    await page.goto(`/my/itineraries/${made.id}`);
    const aside = page.getByRole("complementary", { name: "Itinerary budget" });
    await expect(aside.getByRole("heading", { name: "Converted to EUR" })).toBeVisible();
    await expect(aside).toContainText(`Exchange rates from ${shown(first!.rateDate.slice(0, 10))}`);
    await expect(aside).toContainText(money("EUR", first!.grandTotal.EUR));

    await choose(page, /^Budget currency/, /^GBP/);
    await expect(page).toHaveURL(/currency=GBP/);
    await expect(aside.getByRole("heading", { name: "Converted to GBP" })).toBeVisible();
    const gbp = (await getSummary(page.request, made.id, "GBP")).convertedTotal;
    await expect(aside).toContainText(money("GBP", gbp!.grandTotal.GBP));
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-18 "If the API is unavailable, the last cached rates are used". Needs the backend restarted with an invalid
// exchange-rate key (Q-p7-it-3 is unanswered): BLOCKED, nothing is written.
