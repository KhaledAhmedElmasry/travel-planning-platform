// Phase 7 browser pass, area itineraries: days, city groups, activities and activity images in the editor
// (/my/itineraries/[id]). Sources: Requirements UPDATED.xlsx ITN-05, ITN-07, ITN-08, ITN-09, ITN-10, ITN-12, GEN-02, GEN-03,
// GEN-08, GEN-16 (quoted in .claude/notes/full-audit/01a-mandatory-2.md). Scenario ids: 07-browser/itineraries.md.
// Every test uses its OWN new account and its own itinerary (deleted in finally), so it may run in both projects.
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  JPG, PNG, addActivity, addBudget, addDays, choose, createItinerary, dayCard, getItinerary, getSummary, makeTraveler, money, removeAll, shown,
} from "./support/p7-itineraries";

const START = "2027-06-01";
const activityCard = (page: Page, name: string): Locator =>
  page.getByRole("heading", { level: 4, name }).locator("xpath=ancestor::*[@data-slot='card'][1]");
const groupHeaders = (page: Page) => page.locator("main header").filter({ has: page.locator("h2") });

// source: ITN-05 scenario 1 "add a day with a city from the predefined city list; it gets the next sequential number and its
// date = start date + (number - 1)"; scenario 3 notes
test("IT-08 adding three days numbers them 1..3 and derives their dates from the start date", async ({ page }) => {
  await makeTraveler(page.request, "it08");
  const made = await createItinerary(page.request, { startDate: START });
  try {
    await page.goto(`/my/itineraries/${made.id}`);
    await expect(page.getByText("No days yet")).toBeVisible();
    for (const [i, city] of ["Cairo", "Dubai", "Cairo"].entries()) {
      await page.getByRole("button", { name: "Add day", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await choose(dialog, /^City/, city);
      await dialog.getByLabel("Notes").fill(`Note ${i + 1}`);
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(dayCard(page, i + 1)).toContainText(`Note ${i + 1}`);
    }
    for (const n of [1, 2, 3]) {
      await expect(dayCard(page, n)).toContainText(shown(addDays(START, n - 1)));
    }
    const days = (await getItinerary(page.request, made.id)).days;
    expect(days.map((d) => [d.number, d.date.slice(0, 10), d.cityId, d.notes])).toEqual([
      [1, "2027-06-01", "cairo", "Note 1"],
      [2, "2027-06-02", "dubai", "Note 2"],
      [3, "2027-06-03", "cairo", "Note 3"],
    ]);
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-05 "an itinerary has at most 60 days" (scenario 5: day 60 allowed, 61 rejected). What the screen shows at 60 days
// is not in source (Q0): the page offers no "Add day" button; the API answers 409 (status not in source (Q0)).
test("IT-09 an itinerary of 60 days offers no more days and the API refuses the 61st; day 60 is on page 6", async ({ page }) => {
  test.setTimeout(240_000);
  await makeTraveler(page.request, "it09");
  const made = await createItinerary(page.request, { startDate: START });
  try {
    for (let i = 0; i < 60; i++) {
      const res = await page.request.post(`/api/itineraries/${made.id}/days`, { data: { cityId: "cairo", notes: "" } });
      expect(res.status(), `day ${i + 1}`).toBe(201);
    }
    const overflow = await page.request.post(`/api/itineraries/${made.id}/days`, { data: { cityId: "cairo", notes: "" } });
    expect(overflow.status()).toBe(409);
    expect(JSON.stringify(((await overflow.json()) as { message: unknown }).message)).toContain("60");
    expect((await getItinerary(page.request, made.id)).days).toHaveLength(60);

    await page.goto(`/my/itineraries/${made.id}`);
    await expect(page.getByRole("heading", { name: "Days", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add day", exact: true })).toHaveCount(0);
    await page.goto(`/my/itineraries/${made.id}?dayPage=6`);
    await expect(dayCard(page, 60)).toContainText(shown(addDays(START, 59)));
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-09 scenario 1 "A day without a city is rejected"; ITN-05 scenario 2 "City not in the predefined list rejected".
// Status codes are not in source (Q0): 400 observed.
test("IT-10 a day cannot be saved without a city (form and API) nor with a city outside the list", async ({ page }) => {
  await makeTraveler(page.request, "it10");
  const made = await createItinerary(page.request, { startDate: START });
  try {
    await page.goto(`/my/itineraries/${made.id}`);
    await page.getByRole("button", { name: "Add day", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Notes").fill("no city");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeVisible(); // the required City stops the submit
    expect((await getItinerary(page.request, made.id)).days, "no day was stored").toHaveLength(0);

    expect((await page.request.post(`/api/itineraries/${made.id}/days`, { data: { notes: "x" } })).status()).toBe(400);
    expect((await page.request.post(`/api/itineraries/${made.id}/days`, { data: { cityId: "", notes: "x" } })).status()).toBe(400);
    const unknown = await page.request.post(`/api/itineraries/${made.id}/days`, { data: { cityId: "atlantis", notes: "x" } });
    expect(unknown.status()).toBe(400);
    expect(JSON.stringify(((await unknown.json()) as { message: unknown }).message)).toContain("not in the list of cities");
    expect((await getItinerary(page.request, made.id)).days).toHaveLength(0);
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-09 "display consecutive days in the same city as a group, with the group's day count and budget subtotal";
// scenarios 2, 3 (non-consecutive = separate groups); Q33 "convert city-group subtotals ... to the viewer's preferred currency"
test("IT-11 days Cairo, Cairo, Paris, Cairo make three groups, each with its day count and budget subtotal (also converted)", async ({ page }) => {
  await makeTraveler(page.request, "it11");
  expect((await page.request.patch("/api/users/me", { data: { preferredCurrency: "EUR" } })).status()).toBe(200);
  const made = await createItinerary(page.request, { startDate: START, cities: ["cairo", "cairo", "paris", "cairo"] });
  try {
    await addBudget(page.request, made.id, made.dayIds[0], "food", 100);
    await addBudget(page.request, made.id, made.dayIds[1], "food", 50);
    await addBudget(page.request, made.id, made.dayIds[2], "accommodation", 200);
    await addBudget(page.request, made.id, made.dayIds[3], "food", 20);
    const converted = (await getSummary(page.request, made.id)).convertedTotal;
    expect(converted, "budget-summary has a converted total in the preferred currency EUR (exchange rates available)").not.toBeNull();

    await page.goto(`/my/itineraries/${made.id}`);
    const headers = groupHeaders(page);
    await expect(headers).toHaveCount(3);
    await expect(headers.locator("h2")).toHaveText(["Cairo", "Paris", "Cairo"]);
    const groups: [string, number][] = [["2 days", 150], ["1 day", 200], ["1 day", 20]];
    for (const [i, [days, usd]] of groups.entries()) {
      await expect(headers.nth(i)).toContainText(days);
      await expect(headers.nth(i)).toContainText(money("USD", usd));
      const eur = converted!.totalsByCityGroup?.[i]?.totals.EUR;
      expect(eur, `group ${i + 1} has a converted EUR subtotal`).toBeDefined();
      await expect(headers.nth(i)).toContainText(money("EUR", eur!));
    }
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-07 "delete a day after confirmation. Remaining days are renumbered, and dates and budget totals are recalculated"
// (scenarios 1, 2, 3, 5); GEN-03
test("IT-12 deleting day 2 of 3 after confirming renumbers the days, moves the dates and drops its budget from the totals", async ({ page }) => {
  await makeTraveler(page.request, "it12");
  const made = await createItinerary(page.request, { startDate: START, cities: ["cairo", "dubai", "paris"] });
  try {
    await addBudget(page.request, made.id, made.dayIds[1], "food", 100);
    await addBudget(page.request, made.id, made.dayIds[2], "food", 30);
    await page.goto(`/my/itineraries/${made.id}`);
    await expect(page.getByRole("complementary", { name: "Itinerary budget" })).toContainText(money("USD", 130));

    await dayCard(page, 2).getByRole("button", { name: "Delete day", exact: true }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.getByRole("alertdialog").getByRole("button", { name: "Go back" }).click();
    expect((await getItinerary(page.request, made.id)).days, "cancel keeps all days").toHaveLength(3);

    await dayCard(page, 2).getByRole("button", { name: "Delete day", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete day" }).click();

    await expect.poll(async () => (await getItinerary(page.request, made.id)).days.length).toBe(2);
    const stored = await getItinerary(page.request, made.id);
    expect(stored.days.map((d) => [d.number, d.date.slice(0, 10), d.id])).toEqual([
      [1, "2027-06-01", made.dayIds[0]],
      [2, "2027-06-02", made.dayIds[2]],
    ]);
    expect((await getSummary(page.request, made.id)).grandTotal).toEqual({ USD: 30 });
    await expect(dayCard(page, 2)).toContainText(shown("2027-06-02"));
    await expect(page.getByText("Day 3", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("complementary", { name: "Itinerary budget" })).toContainText(money("USD", 30));
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-08 "move a day to a new position, with days renumbered and dates and groupings recalculated" (scenarios 1, 2, 3)
test("IT-13 moving day 3 to position 1 renumbers the days, recalculates the dates and splits the city groups again", async ({ page }) => {
  await makeTraveler(page.request, "it13");
  const made = await createItinerary(page.request, { startDate: START, cities: ["cairo", "cairo", "paris"] });
  try {
    await page.goto(`/my/itineraries/${made.id}`);
    await expect(groupHeaders(page).locator("h2")).toHaveText(["Cairo", "Paris"]);
    const card = dayCard(page, 3);
    await choose(card, /^Move to position/, "Day 1");
    await card.getByRole("button", { name: "Move day", exact: true }).click();

    await expect.poll(async () => (await getItinerary(page.request, made.id)).days.map((d) => d.cityId)).toEqual(["paris", "cairo", "cairo"]);
    const stored = await getItinerary(page.request, made.id);
    expect(stored.days.map((d) => [d.number, d.date.slice(0, 10), d.id])).toEqual([
      [1, "2027-06-01", made.dayIds[2]],
      [2, "2027-06-02", made.dayIds[0]],
      [3, "2027-06-03", made.dayIds[1]],
    ]);
    expect(stored.cityGroups.map((g) => [g.cityId, g.dayCount])).toEqual([["paris", 1], ["cairo", 2]]);
    await expect(groupHeaders(page).locator("h2")).toHaveText(["Paris", "Cairo"]);
    await expect(groupHeaders(page).nth(0)).toContainText("1 day");
    await expect(groupHeaders(page).nth(1)).toContainText("2 days");
    await expect(dayCard(page, 1)).toContainText(shown("2027-06-01"));
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-10 scenarios 1-4 "add an activity with name, description, time and cost", "without time and without cost
// (optional)", "edit", "delete (confirmation, GEN-03)"
test("IT-14 an activity can be added with and without time and cost, edited and deleted after confirming", async ({ page }) => {
  await makeTraveler(page.request, "it14");
  const made = await createItinerary(page.request, { startDate: START, cities: ["cairo"] });
  try {
    await page.goto(`/my/itineraries/${made.id}`);
    // the activity without time and cost is added first: the Add dialog keeps typed values (IT-17, bug), which would fill them in
    await page.getByRole("button", { name: "Add activity", exact: true }).click();
    let dialog = page.getByRole("dialog");
    await dialog.getByLabel(/^Name/).fill("Free walk");
    await dialog.getByLabel(/^Description/).fill("Along the Nile.");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("heading", { level: 4, name: "Free walk" })).toBeVisible();

    await page.getByRole("button", { name: "Add activity", exact: true }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel(/^Name/).fill("Khan el-Khalili");
    await dialog.getByLabel(/^Description/).fill("Walk the bazaar.");
    await dialog.getByLabel(/^Time/).fill("09:30");
    await dialog.getByLabel(/^Cost/).fill("25");
    await choose(dialog, /^Currency/, /^USD/);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("heading", { level: 4, name: "Khan el-Khalili" })).toBeVisible();
    await expect(activityCard(page, "Khan el-Khalili")).toContainText("09:30");
    await expect(activityCard(page, "Khan el-Khalili")).toContainText(money("USD", 25));

    let activities = (await getItinerary(page.request, made.id)).days[0].activities;
    expect(activities.map((a) => [a.name, a.description, a.time, a.cost, a.currency])).toEqual([
      ["Free walk", "Along the Nile.", undefined, undefined, undefined],
      ["Khan el-Khalili", "Walk the bazaar.", "09:30", 25, "USD"],
    ]);

    await activityCard(page, "Khan el-Khalili").getByRole("button", { name: "Edit activity" }).click();
    dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel(/^Name/)).toHaveValue("Khan el-Khalili");
    await dialog.getByLabel(/^Name/).fill("Khan el-Khalili bazaar");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("heading", { level: 4, name: "Khan el-Khalili bazaar" })).toBeVisible();
    activities = (await getItinerary(page.request, made.id)).days[0].activities;
    expect(activities.map((a) => a.name)).toEqual(["Free walk", "Khan el-Khalili bazaar"]);

    await activityCard(page, "Free walk").getByRole("button", { name: "Delete activity" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Go back" }).click();
    expect((await getItinerary(page.request, made.id)).days[0].activities).toHaveLength(2);
    await activityCard(page, "Free walk").getByRole("button", { name: "Delete activity" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete activity" }).click();
    await expect(page.getByRole("heading", { level: 4, name: "Free walk" })).toHaveCount(0);
    await expect.poll(async () => (await getItinerary(page.request, made.id)).days[0].activities.map((a) => a.name)).toEqual(["Khan el-Khalili bazaar"]);
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-10 scenarios 5 (negative cost rejected; "not stated in this row": not in source (Q0)) and 7 (name, description
// required); GEN-02 "field-level validation messages on all forms". The activity form relies on the browser's own validation
// (required, min=0): no message is rendered in the page. Question for Khaled: does the browser bubble count as GEN-02?
test("IT-15 an activity with no name, or a negative cost, is not saved (form and API)", async ({ page }) => {
  await makeTraveler(page.request, "it15");
  const made = await createItinerary(page.request, { startDate: START, cities: ["cairo"] });
  try {
    await page.goto(`/my/itineraries/${made.id}`);
    await page.getByRole("button", { name: "Add activity", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeVisible();
    expect(await dialog.getByLabel(/^Name/).evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);

    await dialog.getByLabel(/^Name/).fill("Bad cost");
    await dialog.getByLabel(/^Description/).fill("Negative.");
    await dialog.getByLabel(/^Cost/).fill("-1");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeVisible();
    expect(await dialog.getByLabel(/^Cost/).evaluate((el: HTMLInputElement) => el.validity.rangeUnderflow)).toBe(true);
    expect((await getItinerary(page.request, made.id)).days[0].activities, "nothing stored").toHaveLength(0);

    const url = `/api/itineraries/${made.id}/days/${made.dayIds[0]}/activities`;
    const noName = await page.request.post(url, { data: { name: "", description: "d" } });
    expect(noName.status()).toBe(400);
    expect(JSON.stringify(await noName.json())).toContain("name");
    expect((await page.request.post(url, { data: { name: "n", description: "d", cost: -1, currency: "USD" } })).status()).toBe(400);
    expect((await page.request.post(url, { data: { name: "n", description: "d", time: "25:00" } })).status()).toBe(400);
    expect((await getItinerary(page.request, made.id)).days[0].activities).toHaveLength(0);
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-12 + GEN-08 "JPG or PNG, up to 5 MB each, up to 5 images per ... activity ... served by URL. Uploads outside these
// limits are rejected with an error." Removing a photo after confirming is itinerary-editor.spec.ts:46.
test("IT-16 a JPG and a PNG are stored and served; a 6th image, a 6 MB file and a GIF are refused with a message", async ({ page }) => {
  test.setTimeout(120_000);
  await makeTraveler(page.request, "it16");
  const made = await createItinerary(page.request, { startDate: START, cities: ["cairo"] });
  try {
    const first = await addActivity(page.request, made.id, made.dayIds[0], { name: "Photo activity" });
    const second = await addActivity(page.request, made.id, made.dayIds[0], { name: "Refused files" });
    const images = async (activityId: string) =>
      (await getItinerary(page.request, made.id)).days[0].activities.find((a) => a.id === activityId)!.images;
    await page.goto(`/my/itineraries/${made.id}`);

    // JPG and PNG are accepted and served by URL
    await activityCard(page, "Photo activity").locator('input[type="file"]').setInputFiles([
      { name: "one.jpg", mimeType: "image/jpeg", buffer: JPG },
      { name: "two.png", mimeType: "image/png", buffer: PNG },
    ]);
    await expect(page.getByRole("button", { name: "Remove photo 2" })).toBeVisible({ timeout: 15_000 }); // the list refreshes after the upload toast
    await expect.poll(async () => (await images(first)).length).toBe(2);
    for (const image of await images(first)) expect((await page.request.get(image.url)).status(), image.url).toBe(200);

    // up to 5: three more through the API, then a 6th is refused by the page and by the API
    for (let i = 3; i <= 5; i++) {
      const res = await page.request.post(`/api/activities/${first}/images`, { multipart: { image: { name: `p${i}.png`, mimeType: "image/png", buffer: PNG } } });
      expect(res.status(), `image ${i}`).toBe(201);
    }
    await page.reload();
    await activityCard(page, "Photo activity").locator('input[type="file"]').setInputFiles({ name: "six.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByText(/Only 5 photos allowed/)).toBeVisible();
    const sixth = await page.request.post(`/api/activities/${first}/images`, { multipart: { image: { name: "six.png", mimeType: "image/png", buffer: PNG } } });
    expect(sixth.status()).toBe(400);
    expect(await images(first)).toHaveLength(5);

    // 6 MB and not JPG/PNG: message in the page, 4xx from the API, nothing stored
    const big = Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]);
    await activityCard(page, "Refused files").locator('input[type="file"]').setInputFiles({ name: "big.png", mimeType: "image/png", buffer: big });
    await expect(page.getByText("big.png: larger than 5 MB.")).toBeVisible();
    await activityCard(page, "Refused files").locator('input[type="file"]').setInputFiles({ name: "anim.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") });
    await expect(page.getByText("anim.gif: only JPG or PNG images are allowed.")).toBeVisible();
    await activityCard(page, "Refused files").locator('input[type="file"]').setInputFiles({ name: "doc.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
    await expect(page.getByText("doc.pdf: only JPG or PNG images are allowed.")).toBeVisible();
    const apiBig = await page.request.post(`/api/activities/${second}/images`, { multipart: { image: { name: "big.png", mimeType: "image/png", buffer: big } } });
    expect([400, 413], "6 MB file refused (status not in source (Q0))").toContain(apiBig.status());
    for (const [name, mimeType, buffer] of [["anim.gif", "image/gif", Buffer.from("GIF89a")], ["doc.pdf", "application/pdf", Buffer.from("%PDF-1.4")]] as const) {
      const res = await page.request.post(`/api/activities/${second}/images`, { multipart: { image: { name, mimeType, buffer } } });
      expect(res.status(), name).toBe(400);
    }
    expect(await images(second)).toHaveLength(0);
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: explicit Phase 7 check F-fe-itineraries U-1 (03-frontend-itineraries.md l.288): after a successful add (and after
// closing a dialog without saving) the Add dialogs must start empty. GEN-16 "prevent common input errors" (a kept value is a
// double-entry risk). EXPECTED FAILURE (suspected): day-card.tsx:32-33, activity-card.tsx:32-36, budget-row.tsx:27-30,
// transport-row.tsx:24-29 keep the typed state of the Add instance.
test("IT-17 the Add day / activity / budget entry / transport cost dialogs start empty again after saving and after cancelling", async ({ page }) => {
  test.setTimeout(120_000); // four dialogs, each saved and cancelled: longer than the 30 s default on this build
  await makeTraveler(page.request, "it17");
  const made = await createItinerary(page.request, { startDate: START, cities: ["cairo"] });
  try {
    await page.goto(`/my/itineraries/${made.id}`);
    const card = dayCard(page, 1);

    // activity: cancel without saving, then reopen
    await card.getByRole("button", { name: "Add activity", exact: true }).click();
    await page.getByRole("dialog").getByLabel(/^Name/).fill("Typed then cancelled");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await card.getByRole("button", { name: "Add activity", exact: true }).click();
    await expect.soft(page.getByRole("dialog").getByLabel(/^Name/), "activity name after Cancel").toHaveValue("");
    // activity: save, then reopen
    await page.getByRole("dialog").getByLabel(/^Name/).fill("Saved activity");
    await page.getByRole("dialog").getByLabel(/^Description/).fill("Saved.");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("heading", { level: 4, name: "Saved activity" })).toBeVisible();
    await card.getByRole("button", { name: "Add activity", exact: true }).click();
    await expect.soft(page.getByRole("dialog").getByLabel(/^Name/), "activity name after Save").toHaveValue("");
    await expect.soft(page.getByRole("dialog").getByLabel(/^Description/), "activity description after Save").toHaveValue("");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

    // budget entry
    await card.getByRole("button", { name: "Add budget entry", exact: true }).click();
    let dialog = page.getByRole("dialog");
    await choose(dialog, /^Category/, "Food");
    await dialog.getByLabel(/^Amount/).fill("5");
    await choose(dialog, /^Currency/, /^USD/);
    await dialog.getByLabel("Description").fill("old description");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(card.getByText("Food · old description")).toBeVisible();
    await card.getByRole("button", { name: "Add budget entry", exact: true }).click();
    dialog = page.getByRole("dialog");
    await expect.soft(dialog.getByLabel(/^Amount/), "budget amount after Save").toHaveValue("");
    await expect.soft(dialog.getByLabel("Description"), "budget description after Save").toHaveValue("");
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // transport cost
    await card.getByRole("button", { name: "Add transport cost", exact: true }).click();
    dialog = page.getByRole("dialog");
    await choose(dialog, /^Mode/, "Train");
    await choose(dialog, /^From city/, "Cairo");
    await choose(dialog, /^To city/, "Dubai");
    await dialog.getByLabel(/^Amount/).fill("12");
    await choose(dialog, /^Currency/, /^USD/);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(card.getByText(/Train Cairo to Dubai/)).toBeVisible();
    await card.getByRole("button", { name: "Add transport cost", exact: true }).click();
    dialog = page.getByRole("dialog");
    await expect.soft(dialog.getByLabel(/^Amount/), "transport amount after Save").toHaveValue("");
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // day
    await page.getByRole("button", { name: "Add day", exact: true }).click();
    dialog = page.getByRole("dialog");
    await choose(dialog, /^City/, "Dubai");
    await dialog.getByLabel("Notes").fill("typed day note");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(dayCard(page, 2)).toContainText("typed day note");
    await page.getByRole("button", { name: "Add day", exact: true }).click();
    dialog = page.getByRole("dialog");
    await expect.soft(dialog.getByLabel("Notes"), "day notes after Save").toHaveValue("");
    await expect.soft(dialog.getByRole("combobox", { name: /^City/ }), "day city after Save").toContainText("Choose city");
  } finally {
    await removeAll(page.request, [made.id]);
  }
});
