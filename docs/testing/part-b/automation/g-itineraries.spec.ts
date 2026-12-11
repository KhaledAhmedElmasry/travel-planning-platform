// S01 (own traveler account) and G (itineraries) of Part B.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect, loginMain, main, apiLogin, linkFromLog, dayAt, uniq, strongPassword, demoPassword, type Account } from "./fixtures";
import { pickDate, choose, toast, dialog, alertDialog, img, bigImg, gifFile, newItin, getItin, budgetSummary, publicSearch, asTraveler1, other, ctxAs, saveState, loadState, type Itin } from "./b";
import { makeFlight, paidFlight, makeRoom, paidStay } from "./tx";

const STATE = join(__dirname, ".state");
const dayCard = (page: Page, n: number) => page.locator('[data-slot="card"]').filter({ has: page.getByText(`Day ${n}`, { exact: true }) }).first();
const editor = (page: Page, id: string) => page.goto(`/my/itineraries/${id}`);
const fmt = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).replace(",", ",");
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
async function addDayUi(page: Page, city: string, notes = "") {
  await page.getByRole("button", { name: "Add day" }).click();
  const d = dialog(page);
  await choose(d, page, "City", city);
  if (notes) await d.getByRole("textbox", { name: "Notes" }).fill(notes);
  await d.getByRole("button", { name: "Save" }).click();
  await expect(d).toBeHidden();
}
async function dayLines(page: Page) {
  return (await page.locator('[data-slot="card-title"]').allInnerTexts()).map((s) => s.replace(/\s+/g, " ").trim()).filter((s) => /^Day \d+/.test(s));
}

test("B-S01 sign up at /signup and verify the email with the link", async ({ page, ev }) => {
  const f = join(STATE, "main.json");
  const a: Account = { name: "Tester B", email: `tester.b.main.${uniq()}@yallaway.local`, password: strongPassword() };
  await page.goto("/signup");
  await page.getByRole("textbox", { name: "Name" }).fill(a.name);
  await page.getByRole("textbox", { name: "Email" }).fill(a.email);
  await page.getByRole("textbox", { name: "Password" }).fill(a.password);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByRole("button", { name: /^Account menu for / })).toBeVisible({ timeout: 30_000 });
  writeFileSync(f, JSON.stringify(a));
  await expect(page.getByText(/Please verify your email address/)).toBeVisible();
  await page.goto(await linkFromLog("Verification", a.email));
  await expect(page.getByRole("main")).toContainText(/verified/i);
  await page.goto("/home");
  await expect(page.getByText(/Please verify your email address/)).toHaveCount(0);
  ev.note(`signed up as ${a.email} (a test address, not a real inbox: the verification link was taken from the backend's dev log); verified, banner gone`);
  ev.note(existsSync(f) ? "this account is used for G, H, I, J and K" : "");
});

test("B-G01 create an itinerary (title, countries, start date); private; empty title, over 100 characters or no country refused", async ({ page, ev }) => {
  await loginMain(page);
  await page.goto("/my/itineraries/new");
  await page.getByRole("button", { name: "Create itinerary" }).click();
  const main_ = page.getByRole("main");
  for (const m of ["Enter a title.", "Choose at least one country.", "Choose a start date."]) await expect(main_.getByText(m).first()).toBeVisible();
  ev.note("empty form: \"Enter a title.\", \"Choose at least one country.\", \"Choose a start date.\"");
  await page.screenshot({ path: join(__dirname, "..", "..", "..", "Tester-B", "B-G01-empty.png") });
  const title = page.getByRole("textbox", { name: "Title" });
  await title.fill("x".repeat(101));
  const typed = (await title.inputValue()).length;
  const api = await page.request.post("/api/itineraries", { data: { title: "x".repeat(101), countryCodes: ["EG"], startDate: dayAt(30) } });
  const noCountry = await page.request.post("/api/itineraries", { data: { title: "No country", countryCodes: [], startDate: dayAt(30) } });
  ev.note(`101-character title: the field keeps only ${typed} characters; the API refuses it (${api.status()} "${((await api.json()) as { message: unknown }).message}"); no country via the API: ${noCountry.status()}`);
  expect(typed).toBe(100);
  expect(api.status()).toBe(400);
  expect(noCountry.status()).toBe(400);
  await title.fill(`Tester B Egypt trip ${uniq()}`);
  await page.getByRole("button", { name: "Countries" }).click();
  await page.getByRole("option", { name: "Egypt" }).click();
  await page.keyboard.press("Escape");
  await pickDate(page, page.getByRole("button", { name: "Start date" }), dayAt(45));
  await page.getByRole("button", { name: "Create itinerary" }).click();
  await expect(page).toHaveURL(/\/my\/itineraries\/[0-9a-f]{24}$/);
  await expect(page.getByRole("combobox", { name: "Visibility" })).toHaveText("Private");
  const id = page.url().split("/").pop()!;
  const it = await getItin(page.request, id);
  expect(it.visibility).toBe("private");
  saveState("g01", { id });
  ev.note(`created "${it.title}" (${it.countryCodes.join(", ")}, ${it.startDate}); visibility ${it.visibility}`);
});

test("B-G02 edit the title, countries and start date", async ({ page, ev }) => {
  await loginMain(page);
  const it = await newItin(page.request, `Tester B edit me ${uniq()}`, dayAt(50), [], ["EG"]);
  await editor(page, it.id);
  const newTitle = `Tester B edited ${uniq()}`;
  await page.getByRole("textbox", { name: "Title" }).fill(newTitle);
  await page.getByRole("button", { name: "Countries" }).click();
  await page.getByRole("option", { name: "France" }).click();
  await page.keyboard.press("Escape");
  await pickDate(page, page.getByRole("button", { name: "Start date" }), dayAt(52));
  await page.getByRole("button", { name: "Save itinerary" }).click();
  await expect(toast(page)).toContainText("Itinerary saved");
  const after = await getItin(page.request, it.id);
  ev.note(`title "${it.title}" -> "${after.title}"; countries ${it.countryCodes} -> ${after.countryCodes}; start ${it.startDate} -> ${after.startDate}`);
  expect(after.title).toBe(newTitle);
  expect(after.countryCodes.sort()).toEqual(["EG", "FR"]);
  expect(after.startDate).toBe(dayAt(52));
  await page.reload();
});

test("B-G03 list shows title, countries, start date, days and visibility, most recently changed first; open one", async ({ page, ev }) => {
  await loginMain(page);
  const a = await newItin(page.request, `Tester B older ${uniq()}`, dayAt(60), ["cairo", "cairo"], ["EG"]);
  const b = await newItin(page.request, `Tester B newer ${uniq()}`, dayAt(70), ["dubai"], ["AE"]);
  await page.waitForTimeout(1200);
  expect((await page.request.patch(`/api/itineraries/${a.id}`, { data: { title: `${a.title} (changed)` } })).ok()).toBe(true);
  await page.goto("/my/itineraries");
  const items = page.getByRole("main").getByRole("listitem");
  await expect(page.getByRole("main")).toContainText(`${a.title} (changed)`);
  const all = (await page.getByRole("main").innerText()).replace(/\s+/g, " ");
  const ia = all.indexOf(`${a.title} (changed)`), ib = all.indexOf(b.title);
  const first = all.slice(ia, ia + 160);
  ev.note(`row of the changed one: "${first}"; it is above "${b.title}" (created later, not changed): ${ia < ib}`);
  expect(ia).toBeGreaterThanOrEqual(0);
  expect(ia).toBeLessThan(ib);
  expect(first).toMatch(/Egypt|EG/);
  expect(first).toMatch(/2 days/i);
  expect(first).toMatch(/Private/i);
  await page.screenshot({ path: join(__dirname, "..", "..", "..", "Tester-B", "B-G03-list.png") });
  await page.getByRole("main").getByRole("link", { name: new RegExp(`${a.title} \\(changed\\)`) }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(a.title);
  ev.note(`opened: heading "${await page.getByRole("heading", { level: 1 }).innerText()}", ${(await dayLines(page)).length} days shown`);
  await page.goto("/my/itineraries");
});

test("B-G04 add days with a city and notes, edit one; days numbered 1, 2, 3 with consecutive dates", async ({ page, ev }) => {
  await loginMain(page);
  const start = dayAt(80);
  const it = await newItin(page.request, `Tester B days ${uniq()}`, start);
  await editor(page, it.id);
  await addDayUi(page, "Cairo", "Pyramids");
  await addDayUi(page, "Cairo", "Museum");
  await addDayUi(page, "Dubai", "Desert");
  const card = dayCard(page, 2);
  await card.getByRole("button", { name: "Edit day" }).click();
  const d = dialog(page);
  await choose(d, page, "City", "Dubai");
  await d.getByRole("textbox", { name: "Notes" }).fill("Changed: Burj Khalifa");
  await d.getByRole("button", { name: "Save" }).click();
  await expect(d).toBeHidden();
  const after = await getItin(page.request, it.id);
  const lines = after.days.map((x) => `Day ${x.number} ${x.date} ${x.cityId} "${x.notes}"`);
  ev.note(lines.join("; "));
  expect(after.days.map((x) => x.number)).toEqual([1, 2, 3]);
  expect(after.days.map((x) => x.date)).toEqual([start, addDays(start, 1), addDays(start, 2)]);
  expect(after.days[1].cityId).toBe("dubai");
  expect(after.days[1].notes).toBe("Changed: Burj Khalifa");
  await expect(dayCard(page, 2)).toContainText("Changed: Burj Khalifa");
  ev.note(`on screen: ${(await dayLines(page)).join(" | ")}`);
  saveState("g04", { id: it.id });
});

test("B-G05 a day's city can only be picked from the list; a day without a city cannot be saved", async ({ page, ev }) => {
  await loginMain(page);
  const it = await newItin(page.request, `Tester B no city ${uniq()}`, dayAt(85));
  await editor(page, it.id);
  await page.getByRole("button", { name: "Add day" }).click();
  const d = dialog(page);
  const city = d.getByRole("combobox", { name: "City" });
  const tag = await city.evaluate((el) => el.tagName);
  ev.note(`the City field is a ${tag.toLowerCase()} with role combobox (a list, no typing)`);
  await city.click();
  const opts = await page.getByRole("option").allInnerTexts();
  ev.note(`its options: ${opts.join(", ")}`);
  await page.keyboard.press("Escape");
  await d.getByRole("button", { name: "Save" }).click();
  await page.waitForTimeout(1500);
  const stillOpen = await d.isVisible();
  const msgs = (await d.innerText()).split("\n").filter((l) => /city/i.test(l) && /required|choose|select|must/i.test(l));
  ev.note(`Save without a city: dialog still open ${stillOpen}; message: "${msgs.join(" / ")}"`);
  const api = await page.request.post(`/api/itineraries/${it.id}/days`, { data: { cityId: "atlantis" } });
  ev.note(`API with a city not in the list ("atlantis"): ${api.status()} ${(await api.text()).slice(0, 120)}`);
  expect(stillOpen).toBe(true);
  expect((await getItin(page.request, it.id)).days.length).toBe(0);
  expect(api.status()).toBeGreaterThanOrEqual(400);
});

test("B-G06 change the start date: all day dates move with it", async ({ page, ev }) => {
  await loginMain(page);
  const it = await newItin(page.request, `Tester B move dates ${uniq()}`, dayAt(90), ["cairo", "cairo", "dubai"]);
  await editor(page, it.id);
  const before = await dayLines(page);
  await pickDate(page, page.getByRole("button", { name: "Start date" }), dayAt(95));
  await page.getByRole("button", { name: "Save itinerary" }).click();
  await expect(toast(page)).toContainText("Itinerary saved");
  await page.reload();
  const after = await dayLines(page);
  const api = await getItin(page.request, it.id);
  ev.note(`before: ${before.join(" | ")}; after: ${after.join(" | ")}`);
  expect(api.days.map((d) => d.date)).toEqual([dayAt(95), dayAt(96), dayAt(97)]);
});

async function itinWithDay(page: Page, title: string, day = 100) {
  await loginMain(page);
  return newItin(page.request, `${title} ${uniq()}`, dayAt(day), ["cairo"]);
}
async function addActivityUi(page: Page, o: { name: string; description: string; time?: string; cost?: string; currency?: string }) {
  await dayCard(page, 1).getByRole("button", { name: "Add activity" }).click();
  const d = dialog(page);
  await d.getByRole("textbox", { name: "Name" }).fill(o.name);
  await d.getByRole("textbox", { name: "Description" }).fill(o.description);
  if (o.time) await d.getByLabel("Time").fill(o.time);
  if (o.cost) {
    await d.getByRole("spinbutton", { name: "Cost" }).fill(o.cost);
    if (o.currency) await choose(d, page, "Currency", new RegExp(`^${o.currency}`));
  }
  await d.getByRole("button", { name: "Save" }).click();
  await expect(d).toBeHidden();
}
const activityCard = (page: Page, name: string) => page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name, exact: true }) }).last();

test("B-G07 add activities (name, description, time, cost, photo), edit and delete them", async ({ page, ev }) => {
  const it = await itinWithDay(page, "Tester B activities");
  await editor(page, it.id);
  await addActivityUi(page, { name: "Pyramids tour", description: "Guided tour of Giza", time: "09:30", cost: "40", currency: "USD" });
  await addActivityUi(page, { name: "Nile dinner", description: "Dinner cruise", time: "20:00", cost: "55", currency: "USD" });
  const card = activityCard(page, "Pyramids tour");
  await card.locator('input[type="file"]').setInputFiles(img(0));
  await expect(toast(page)).toContainText(/Photos? added/);
  await expect(card.getByRole("button", { name: /^Remove photo 1/ })).toBeVisible();
  await card.getByRole("button", { name: "Edit activity" }).click();
  const d = dialog(page);
  await d.getByRole("textbox", { name: "Name" }).fill("Pyramids and Sphinx tour");
  await d.getByRole("spinbutton", { name: "Cost" }).fill("45");
  await d.getByRole("button", { name: "Save" }).click();
  await expect(d).toBeHidden();
  await expect(activityCard(page, "Pyramids and Sphinx tour")).toBeVisible();
  const dels: string[] = [];
  page.on("response", (resp) => { if (resp.request().method() === "DELETE") dels.push(`${resp.status()} ${new URL(resp.url()).pathname}`); });
  await activityCard(page, "Nile dinner").getByRole("button", { name: "Delete activity" }).click();
  await expect(alertDialog(page)).toContainText("Delete activity?");
  await alertDialog(page).getByRole("button", { name: "Delete activity" }).click();
  await expect(page.getByRole("heading", { name: "Nile dinner", exact: true })).toHaveCount(0);
  await page.waitForTimeout(1500);
  ev.note(`DELETE requests sent by the page: ${dels.join(", ") || "(none)"}`);
  const day = (await getItin(page.request, it.id)).days[0] as unknown as { activities: { name: string; time?: string; cost?: number; currency?: string; images: unknown[] }[] };
  ev.note(`added 2 activities with time, cost and currency, a photo on the first; edited it to ${JSON.stringify(day.activities.map((a) => ({ name: a.name, time: a.time, cost: a.cost, currency: a.currency, photos: a.images.length })))}; deleted "Nile dinner" after the confirm pop-up`);
  expect(day.activities).toHaveLength(1);
  expect(day.activities[0].cost).toBe(45);
  expect(day.activities[0].images).toHaveLength(1);
  await activityCard(page, "Pyramids and Sphinx tour").scrollIntoViewIfNeeded();
  saveState("g07", { id: it.id });
});

test("B-G08 an activity without a time and without a cost is saved", async ({ page, ev }) => {
  const it = await itinWithDay(page, "Tester B free activity");
  await editor(page, it.id);
  await addActivityUi(page, { name: "Walk in Zamalek", description: "Free walk along the Nile" });
  await expect(toast(page)).toContainText("Added");
  const a = (await getItin(page.request, it.id)).days[0].activities[0] as unknown as Record<string, unknown>;
  ev.note(`saved: name "${a.name}", time ${a.time ?? "(none)"}, cost ${a.cost ?? "(none)"}`);
  expect(a.name).toBe("Walk in Zamalek");
  await activityCard(page, "Walk in Zamalek").scrollIntoViewIfNeeded();
});

test("B-G09 remove the photo from an activity", async ({ page, ev }) => {
  const it = await itinWithDay(page, "Tester B photo remove");
  await editor(page, it.id);
  await addActivityUi(page, { name: "Citadel", description: "Saladin citadel" });
  const card = activityCard(page, "Citadel");
  await card.locator('input[type="file"]').setInputFiles(img(1));
  await expect(card.getByRole("button", { name: /^Remove photo 1/ })).toBeVisible();
  await card.getByRole("button", { name: /^Remove photo 1/ }).click();
  await expect(alertDialog(page)).toContainText("Remove this photo?");
  await alertDialog(page).getByRole("button", { name: "Remove photo" }).click();
  await expect(toast(page)).toContainText("Photo removed");
  await expect(card.getByRole("button", { name: /^Remove photo/ })).toHaveCount(0);
  const n = (await getItin(page.request, it.id)).days[0].activities[0].images.length;
  ev.note(`photo uploaded, then "Remove photo 1" -> confirm "Remove this photo?" -> "Photo removed"; photos left: ${n}`);
  expect(n).toBe(0);
});

test("B-G10 a 6th photo, a non-JPG/PNG file or a file over 5 MB is refused with a message", async ({ page, ev }) => {
  const it = await itinWithDay(page, "Tester B photo limits");
  await editor(page, it.id);
  await addActivityUi(page, { name: "Khan el Khalili", description: "Market" });
  const card = activityCard(page, "Khan el Khalili");
  const input = card.locator('input[type="file"]');
  await input.setInputFiles([img(0), img(1), img(2), img(3), img(4)]);
  await expect(card.getByRole("button", { name: /^Remove photo 5/ })).toBeVisible({ timeout: 60_000 });
  const inputAfter5 = await input.count();
  ev.note(`5 photos uploaded; after that the file picker is ${inputAfter5 ? "still there" : "gone (no 6th photo can be chosen)"}`);
  if (inputAfter5) {
    await input.setInputFiles(img(5));
    await expect(card.getByRole("alert")).toBeVisible();
    ev.note(`6th photo: "${await card.getByRole("alert").innerText()}"`);
  }
  const actId = (await getItin(page.request, it.id)).days[0].activities[0].id;
  const sixth = await page.request.post(`/api/activities/${actId}/images`, { multipart: { image: { name: "6.png", mimeType: "image/png", buffer: require("node:fs").readFileSync(img(5)) } } });
  ev.note(`6th photo through the API: ${sixth.status()} "${((await sixth.json()) as { message: string }).message}"`);
  expect(sixth.status()).toBe(400);
  // a fresh activity for the file type and size checks
  await addActivityUi(page, { name: "Al-Azhar park", description: "Park" });
  const card2 = activityCard(page, "Al-Azhar park");
  await card2.locator('input[type="file"]').setInputFiles(gifFile());
  await expect(card2.getByRole("alert")).toBeVisible();
  const gifMsg = await card2.getByRole("alert").innerText();
  await card2.locator('input[type="file"]').setInputFiles(bigImg());
  await expect(card2.getByRole("alert")).toContainText(/5 MB/);
  const bigMsg = await card2.getByRole("alert").innerText();
  ev.note(`GIF file: "${gifMsg}"; 6 MB PNG: "${bigMsg}"`);
  const act2 = (await getItin(page.request, it.id)).days[0].activities.find((a) => a.name === "Al-Azhar park")!;
  expect(act2.images).toHaveLength(0);
  await card2.scrollIntoViewIfNeeded();
});

async function addBudgetUi(page: Page, n: number, category: string, amount: string, currency: string) {
  await dayCard(page, n).getByRole("button", { name: "Add budget entry" }).click();
  const d = dialog(page);
  await choose(d, page, "Category", category);
  await d.getByRole("spinbutton", { name: "Amount" }).fill(amount);
  await choose(d, page, "Currency", new RegExp(`^${currency}`));
  await d.getByRole("button", { name: "Save" }).click();
  return d;
}

test("B-G11 add, edit and delete budget items in four categories and chosen currencies; negative amounts refused", async ({ page, ev }) => {
  const it = await itinWithDay(page, "Tester B budget");
  await editor(page, it.id);
  for (const [cat, amt, cur] of [["Food", "30", "USD"], ["Accommodation", "120", "EUR"], ["In-city transport", "15", "EGP"], ["Activities", "25", "GBP"]] as const) {
    const d = await addBudgetUi(page, 1, cat, amt, cur);
    await expect(d).toBeHidden();
  }
  let day = (await getItin(page.request, it.id)).days[0];
  ev.note(`added: ${day.budgets.map((b) => `${b.category} ${b.amount} ${b.currency}`).join(", ")}`);
  expect(day.budgets.map((b) => b.category).sort()).toEqual(["accommodation", "activities", "food", "in_city_transport"]);
  const neg = await addBudgetUi(page, 1, "Food", "-5", "USD");
  await page.waitForTimeout(1500);
  const negOpen = await neg.isVisible();
  const negText = negOpen ? (await neg.innerText()).split("\n").filter((l) => /negative|greater|positive|at least|0|amount/i.test(l)).join(" / ") : "";
  const amountBox = neg.getByLabel(/Amount/).first();
  const native = negOpen ? await amountBox.evaluate((el) => (el as HTMLInputElement).validationMessage ?? "").catch(() => "") : "";
  const invalid = negOpen ? await amountBox.getAttribute("aria-invalid").catch(() => null) : null;
  if (negOpen) await page.screenshot({ path: join(__dirname, "..", "..", "..", "Tester-B", "B-G11-negative.png") });
  ev.note(`amount -5: dialog stays open ${negOpen}, text in the dialog "${negText}", aria-invalid ${invalid}, browser message "${native}"`);
  if (negOpen) await neg.getByRole("button", { name: "Cancel" }).click();
  expect((await getItin(page.request, it.id)).days[0].budgets).toHaveLength(4);
  // edit the food entry, delete the transport one
  const order = (await getItin(page.request, it.id)).days[0].budgets.map((b) => b.category);
  await dayCard(page, 1).getByRole("button", { name: "Edit budget entry" }).nth(order.indexOf("food")).click();
  const d = dialog(page);
  await d.getByRole("spinbutton", { name: "Amount" }).fill("35");
  await d.getByRole("button", { name: "Save" }).click();
  await expect(d).toBeHidden();
  await dayCard(page, 1).getByRole("button", { name: "Delete budget entry" }).nth(order.indexOf("in_city_transport")).click();
  await alertDialog(page).getByRole("button", { name: "Delete budget entry" }).click();
  await expect(toast(page)).toContainText("Removed");
  day = (await getItin(page.request, it.id)).days[0];
  ev.note(`after edit and delete: ${day.budgets.map((b) => `${b.category} ${b.amount} ${b.currency}`).join(", ")}`);
  expect(day.budgets.find((b) => b.category === "food")?.amount).toBe(35);
  expect(day.budgets.some((b) => b.category === "in_city_transport")).toBe(false);
  saveState("g11", { id: it.id });
});

test("B-G12 add, edit and delete a transport cost between cities (mode, from, to, amount, currency, day)", async ({ page, ev }) => {
  await loginMain(page);
  const it = await newItin(page.request, `Tester B transport ${uniq()}`, dayAt(105), ["cairo", "dubai"]);
  await editor(page, it.id);
  await dayCard(page, 2).getByRole("button", { name: "Add transport cost" }).click();
  const d = dialog(page);
  await choose(d, page, "Mode", /flight/i);
  await choose(d, page, "From city", "Cairo");
  await choose(d, page, "To city", "Dubai");
  await d.getByRole("spinbutton", { name: "Amount" }).fill("210");
  await choose(d, page, "Currency", /^USD/);
  await d.getByRole("button", { name: "Save" }).click();
  await expect(d).toBeHidden();
  let t = (await (await page.request.get(`/api/itineraries/${it.id}`)).json()) as { transportCosts: { id: string; mode: string; fromCityId: string; toCityId: string; amount: number; currency: string; dayId: string }[] };
  ev.note(`added: ${JSON.stringify(t.transportCosts.map(({ mode, fromCityId, toCityId, amount, currency }) => ({ mode, fromCityId, toCityId, amount, currency })))} on day 2`);
  expect(t.transportCosts).toHaveLength(1);
  await dayCard(page, 2).getByRole("button", { name: /^Edit transport/ }).first().click();
  const e = dialog(page);
  await choose(e, page, "Mode", /bus/i);
  await e.getByRole("spinbutton", { name: "Amount" }).fill("80");
  await e.getByRole("button", { name: "Save" }).click();
  await expect(e).toBeHidden();
  t = (await (await page.request.get(`/api/itineraries/${it.id}`)).json()) as typeof t;
  ev.note(`edited: mode ${t.transportCosts[0].mode}, amount ${t.transportCosts[0].amount}`);
  expect(t.transportCosts[0].amount).toBe(80);
  await page.screenshot({ path: join(__dirname, "..", "..", "..", "Tester-B", "B-G12-edited.png") });
  await dayCard(page, 2).getByRole("button", { name: "Delete transport cost" }).click();
  await alertDialog(page).getByRole("button", { name: "Delete transport cost" }).click();
  await expect(toast(page)).toContainText("Removed");
  t = (await (await page.request.get(`/api/itineraries/${it.id}`)).json()) as typeof t;
  ev.note(`deleted: ${t.transportCosts.length} transport costs left`);
  expect(t.transportCosts).toHaveLength(0);
});

test("B-G13 budget total by category and by day; activity costs under Activities; transport included", async ({ page, ev }) => {
  await loginMain(page);
  const r = page.request;
  const it = await newItin(r, `Tester B budget summary ${uniq()}`, dayAt(110), ["cairo", "cairo", "dubai"]);
  const [d1, d2, d3] = it.days;
  await r.post(`/api/itineraries/${it.id}/days/${d1.id}/budgets`, { data: { category: "food", amount: 30, currency: "USD" } });
  await r.post(`/api/itineraries/${it.id}/days/${d2.id}/budgets`, { data: { category: "accommodation", amount: 100, currency: "USD" } });
  await r.post(`/api/itineraries/${it.id}/days/${d1.id}/activities`, { data: { name: "Museum", description: "Egyptian museum", cost: 20, currency: "USD" } });
  await r.post(`/api/itineraries/${it.id}/transport-costs`, { data: { dayId: d3.id, mode: "flight", fromCityId: "cairo", toCityId: "dubai", amount: 200, currency: "USD" } });
  const s = await budgetSummary(r, it.id, "USD");
  writeFileSync(join(STATE, "g13-summary.json"), JSON.stringify(s, null, 1));
  ev.note(`setup through the API: day 1 food 30 + activity cost 20, day 2 accommodation 100, day 3 transport 200 (all USD). Summary: ${JSON.stringify(s).slice(0, 400)}`);
  await editor(page, it.id);
  await choose(page, page, "Budget currency", /^USD/);
  const aside = page.getByRole("complementary", { name: "Itinerary budget" });
  await expect(aside).toContainText(/350/);
  const text = (await aside.innerText()).replace(/\s+/g, " ");
  ev.note(`on screen: "${text.slice(0, 400)}"`);
  expect(text).toMatch(/Activities[^0-9]*\$?20/);
  expect(text).toMatch(/By day/);
  await aside.scrollIntoViewIfNeeded();
});

test("B-G14 consecutive days in the same city form one group with its day count and budget subtotal", async ({ page, ev }) => {
  await loginMain(page);
  const r = page.request;
  const it = await newItin(r, `Tester B groups ${uniq()}`, dayAt(115), ["cairo", "cairo", "dubai", "cairo"]);
  await r.post(`/api/itineraries/${it.id}/days/${it.days[0].id}/budgets`, { data: { category: "food", amount: 10, currency: "USD" } });
  await r.post(`/api/itineraries/${it.id}/days/${it.days[1].id}/budgets`, { data: { category: "food", amount: 15, currency: "USD" } });
  const g = (await getItin(r, it.id)).cityGroups;
  ev.note(`groups: ${g.map((x) => `${x.cityId} days ${x.dayNumbers.join(",")} (${x.dayCount}) subtotal ${JSON.stringify(x.budgetSubtotal)}`).join("; ")}`);
  expect(g.map((x) => `${x.cityId}:${x.dayCount}`)).toEqual(["cairo:2", "dubai:1", "cairo:1"]);
  await editor(page, it.id);
  const heads = await page.getByRole("main").locator("section section").evaluateAll((els) => els.map((e) => (e.querySelector("h2")?.parentElement?.textContent ?? "").replace(/\s+/g, " ").slice(0, 80)));
  ev.note(`on screen: ${heads.join(" | ")}`);
  await expect(page.getByRole("heading", { name: "Cairo", level: 2 })).toHaveCount(2);
  await expect(page.getByText("2 days").first()).toBeVisible();
  const sub = await page.getByRole("main").getByText(/25(\.00)?/).count();
  ev.note(`the Cairo group shows the 25 USD subtotal: ${sub > 0}`);
});

test("B-G15 delete a day (confirm): days renumbered, later days one date earlier, budget total drops", async ({ page, ev }) => {
  await loginMain(page);
  const r = page.request;
  const start = dayAt(120);
  const it = await newItin(r, `Tester B delete day ${uniq()}`, start, ["cairo", "dubai", "london"]);
  await r.post(`/api/itineraries/${it.id}/days/${it.days[1].id}/budgets`, { data: { category: "food", amount: 40, currency: "USD" } });
  await r.post(`/api/itineraries/${it.id}/days/${it.days[2].id}/budgets`, { data: { category: "food", amount: 60, currency: "USD" } });
  const before = JSON.stringify(await budgetSummary(r, it.id, "USD"));
  await editor(page, it.id);
  await dayCard(page, 2).getByRole("button", { name: "Delete day" }).click();
  await expect(alertDialog(page)).toContainText("Delete day?");
  await alertDialog(page).getByRole("button", { name: "Delete day" }).click();
  await expect(toast(page)).toContainText("Removed");
  const after = await getItin(r, it.id);
  const sAfter = JSON.stringify(await budgetSummary(r, it.id, "USD"));
  ev.note(`after deleting day 2 (Dubai, 40 USD): ${after.days.map((d) => `Day ${d.number} ${d.date} ${d.cityId}`).join(", ")}; budget before ${before.slice(0, 160)} after ${sAfter.slice(0, 160)}`);
  expect(after.days.map((d) => [d.number, d.date, d.cityId])).toEqual([[1, start, "cairo"], [2, addDays(start, 1), "london"]]);
  expect(sAfter).toContain("60");
  expect(sAfter).not.toMatch(/\b100\b/);
});

test("B-G16 move a day to another position: renumbered, dates and city groups update", async ({ page, ev }) => {
  await loginMain(page);
  const start = dayAt(125);
  const it = await newItin(page.request, `Tester B move day ${uniq()}`, start, ["cairo", "dubai", "cairo"]);
  await editor(page, it.id);
  await page.getByRole("button", { name: "Move day 3 up" }).click();
  await expect(toast(page)).toContainText("Day moved");
  const after = await getItin(page.request, it.id);
  ev.note(`before: cairo, dubai, cairo (3 groups); after "Move day 3 up": ${after.days.map((d) => `Day ${d.number} ${d.date} ${d.cityId}`).join(", ")}; groups ${after.cityGroups.map((g) => `${g.cityId}(${g.dayCount})`).join(", ")}`);
  expect(after.days.map((d) => d.cityId)).toEqual(["cairo", "cairo", "dubai"]);
  expect(after.days.map((d) => d.date)).toEqual([start, addDays(start, 1), addDays(start, 2)]);
  expect(after.cityGroups.map((g) => g.dayCount)).toEqual([2, 1]);
  await page.reload();
  await expect(page.getByText("2 days").first()).toBeVisible();
});

test("B-G17 preferred currency: the itinerary budget is shown in it with the rate date; flight and hotel prices stay USD", async ({ page, ev }) => {
  const acc = await loginMain(page);
  await page.goto("/account");
  await choose(page, page, /Preferred currency/i, /^EUR/);
  await page.getByRole("button", { name: /^Save/ }).first().click();
  await expect(toast(page)).toBeVisible();
  const x = await newItin(page.request, `Tester B currency ${uniq()}`, dayAt(130), ["cairo"]);
  await page.request.post(`/api/itineraries/${x.id}/days/${x.days[0].id}/budgets`, { data: { category: "food", amount: 50, currency: "USD" } });
  await page.request.post(`/api/itineraries/${x.id}/days/${x.days[0].id}/budgets`, { data: { category: "accommodation", amount: 2000, currency: "EGP" } });
  const it = x.id;
  await editor(page, it);
  const aside = page.getByRole("complementary", { name: "Itinerary budget" });
  await expect(aside).toContainText(/EUR|€/);
  const text = (await aside.innerText()).replace(/\s+/g, " ");
  ev.note(`${acc.email} set to EUR; itinerary budget: "${text.slice(0, 300)}"`);
  expect(text).toMatch(/rate|as of|\d{1,2} \w{3} \d{4}/i);
  await page.screenshot({ path: join(__dirname, "..", "..", "..", "Tester-B", "B-G17-budget.png") });
  await page.goto(`/flights?origin=CAI&destination=DXB&departureDate=${dayAt(30)}&adults=1`);
  await expect(page.getByRole("main")).toContainText(/USD/, { timeout: 60_000 });
  const flights = (await page.getByRole("main").innerText()).match(/[$€£]?[\d,]+\.\d{2}\s?(USD|EUR)/g)?.slice(0, 3) ?? [];
  await page.screenshot({ path: join(__dirname, "..", "..", "..", "Tester-B", "B-G17-flights.png") });
  const hotelId = readFileSync(join(__dirname, ".state", "cairo-hotel.txt"), "utf8").trim();
  await page.goto(`/hotels/${hotelId}?checkIn=${dayAt(30)}&checkOut=${dayAt(31)}`);
  await expect(page.getByRole("main")).toContainText(/USD/, { timeout: 90_000 });
  const hotels = (await page.getByRole("main").innerText()).match(/[$€£]?[\d,]+\.\d{2}\s?(USD|EUR)/g)?.slice(0, 3) ?? [];
  ev.note(`with EUR preferred: flight search prices ${flights.join(", ")}; hotel room prices ${hotels.join(", ")}`);
  expect(flights.length).toBeGreaterThan(0);
  expect([...flights, ...hotels].join(" ")).not.toMatch(/EUR|€/);
  // back to USD for the other tests
  await page.goto("/account");
  await choose(page, page, /Preferred currency/i, /^USD/);
  await page.getByRole("button", { name: /^Save/ }).first().click();
  await page.goto(`/my/itineraries/${it}`);
  await choose(page, page, "Budget currency", /Preferred/);
  await page.goto(`/flights?origin=CAI&destination=DXB&departureDate=${dayAt(30)}&adults=1`);
});

test("B-G18 search hotels from a city group: check-in is its first day, check-out the day after its last day", async ({ page, ev }) => {
  await loginMain(page);
  const start = dayAt(20);
  const it = await newItin(page.request, `Tester B hotels from trip ${uniq()}`, start, ["cairo", "cairo", "dubai"]);
  await editor(page, it.id);
  await page.getByRole("button", { name: /^Find hotels in Cairo/ }).click();
  const panel = dialog(page);
  await expect(panel).toContainText("Check-in");
  const head = (await panel.innerText()).replace(/\s+/g, " ").slice(0, 160);
  ev.note(`pop-up: "${head}"`);
  await panel.getByRole("button", { name: /More guests|Increase guests|Add guest/i }).first().click().catch(async () => panel.locator("button").filter({ has: page.locator("svg") }).nth(2).click());
  const reqP = page.waitForRequest((q) => q.url().includes(`/api/itineraries/${it.id}/hotels`), { timeout: 60_000 });
  await panel.getByRole("button", { name: "Search hotels" }).click();
  const req = new URL((await reqP).url());
  ev.note(`request: ${req.pathname}${req.search}`);
  const res = await (await page.request.get(`/api/itineraries/${it.id}/hotels?dayId=${it.days[0].id}&guests=2&rooms=1`, { timeout: 90_000 })).json() as Record<string, unknown>;
  ev.note(`API answer: checkIn ${res.checkIn ?? (res as { search?: { checkIn?: string } }).search?.checkIn}, checkOut ${res.checkOut ?? (res as { search?: { checkOut?: string } }).search?.checkOut}; first results ${JSON.stringify((res.items as { name: string }[] | undefined)?.slice(0, 2).map((h) => h.name))}`);
  await expect(page.getByText(/Demo Hotel Cairo|No available hotels/).first()).toBeVisible({ timeout: 90_000 });
  const expectIn = fmt(start), expectOut = fmt(addDays(start, 2));
  ev.note(`group Cairo = days 1-2 (${start}, ${addDays(start, 1)}): expected check-in ${expectIn}, check-out ${expectOut}`);
  expect(head).toContain(`Check-in ${expectIn}`);
  expect(head).toContain(`Check-out ${expectOut}`);
  expect(req.search).toContain("guests=2");
});

test("B-G19 search flights from the itinerary: origin chosen, destination in day 1's city, dates from the trip; one-way and round trip", async ({ page, ev }) => {
  await loginMain(page);
  const start = dayAt(30);
  const it = await newItin(page.request, `Tester B flights from trip ${uniq()}`, start, ["dubai", "dubai", "dubai"]);
  await editor(page, it.id);
  const main_ = page.getByRole("main");
  await expect(main_.getByText("Destination: Dubai")).toBeVisible();
  await choose(main_, page, "Origin airport", /^CAI/);
  const p1 = page.waitForRequest((q) => q.url().includes(`/api/itineraries/${it.id}/flights`), { timeout: 60_000 });
  await main_.getByRole("button", { name: "Search flights" }).click();
  const oneWay = new URL((await p1).url());
  await page.waitForTimeout(3000);
  ev.note(`one-way request: ${oneWay.search}`);
  await choose(main_, page, "Trip type", /Round/i);
  const p2 = page.waitForRequest((q) => q.url().includes(`/api/itineraries/${it.id}/flights`), { timeout: 60_000 });
  await main_.getByRole("button", { name: "Search flights" }).click();
  const round = new URL((await p2).url());
  ev.note(`round-trip request: ${round.search}`);
  const api = (await (await page.request.get(`/api/itineraries/${it.id}/flights?origin=CAI&tripType=round_trip`)).json()) as Record<string, unknown>;
  ev.note(`API answer (round trip): ${JSON.stringify(api).slice(0, 300)}`);
  await page.waitForTimeout(3000);
  expect(oneWay.search).toContain("origin=CAI");
  expect(oneWay.search).toMatch(new RegExp(`departureDate=${start}|tripType=one_way`));
  expect(round.search).toContain(`returnDate=${addDays(start, 2)}`);
  expect(round.search).toContain(`departureDate=${start}`);
  expect(JSON.stringify(api)).toContain("DXB");
});

test("B-G20 link a confirmed flight and hotel booking to days; budget includes them; unlink", async ({ page, ev }) => {
  test.setTimeout(8 * 60_000);
  const acc = await loginMain(page);
  const r = page.request;
  const f = await makeFlight("CAI", "DXB", 40);
  const fb = await paidFlight(r, f);
  const room = await makeRoom(r, 41, 2);
  const hb = await paidStay(r, [room]);
  ev.note(`booked with ${acc.email}: flight ${f.flightNumber} (${fb.reference}, ${fb.totalAmount / 100} USD) and room ${room.roomNumber} (${hb.reference}, ${hb.totalAmount / 100} USD), paid with the 4242 test card through the API`);
  const it = await newItin(r, `Tester B linked bookings ${uniq()}`, dayAt(40), ["cairo", "cairo"]);
  await editor(page, it.id);
  await dayCard(page, 1).getByRole("button", { name: "Link a booking" }).click();
  let d = dialog(page);
  await d.getByText(new RegExp(f.flightNumber)).first().click();
  await d.getByRole("button", { name: /^Link/ }).last().click();
  await expect(toast(page)).toContainText("Booking linked to Day 1");
  await dayCard(page, 2).getByRole("button", { name: "Link a booking" }).click();
  d = dialog(page);
  await d.getByRole("tab", { name: "Hotels" }).click();
  await d.getByText(/Demo Hotel Cairo/).first().click();
  await d.getByRole("button", { name: /^Link/ }).last().click();
  await expect(toast(page)).toContainText("Booking linked to Day 2");
  const s = await budgetSummary(r, it.id, "USD");
  ev.note(`budget with both linked: ${JSON.stringify(s).slice(0, 300)}`);
  await page.reload();
  await page.screenshot({ path: join(__dirname, "..", "..", "..", "Tester-B", "B-G20-linked.png"), fullPage: true });
  const total = (fb.totalAmount + hb.totalAmount) / 100;
  expect(JSON.stringify(s)).toMatch(new RegExp(String(total).replace(".", "\\.")));
  await dayCard(page, 1).getByRole("button", { name: /^Unlink/ }).first().click();
  await alertDialog(page).getByRole("button", { name: "Unlink" }).click();
  await expect(toast(page)).toContainText("Booking unlinked");
  const after = await getItin(r, it.id) as unknown as { linkedBookings: unknown[] };
  ev.note(`after unlinking the flight: ${after.linkedBookings.length} linked booking left; budget ${JSON.stringify(await budgetSummary(r, it.id, "USD")).slice(0, 200)}`);
  expect(after.linkedBookings).toHaveLength(1);
  saveState("g20", { flightBooking: fb.id, hotelBooking: hb.id, flightId: f.id });
});

test("B-G21 export the itinerary as a PDF", async ({ page, ev }) => {
  await loginMain(page);
  const id = loadState<{ id: string }>("g04")?.id ?? (await newItin(page.request, `Tester B pdf ${uniq()}`, dayAt(80), ["cairo"])).id;
  await editor(page, id);
  const dl = page.waitForEvent("download", { timeout: 60_000 }).catch(() => null);
  await page.getByRole("button", { name: "Export PDF" }).click();
  const file = await dl;
  const res = await page.request.get(`/api/itineraries/${id}/pdf`);
  const buf = await res.body();
  ev.note(`download: ${file ? file.suggestedFilename() : "(no download event)"}; API ${res.status()} ${res.headers()["content-type"]}, ${buf.length} bytes, starts with "${buf.subarray(0, 5).toString()}"`);
  if (file) await file.saveAs(join(__dirname, "..", "..", "..", "Tester-B", "B-G21-itinerary.pdf"));
  expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
  await expect(toast(page)).toContainText(/PDF/);
});

test("B-G22 make it public: in the public search; make it private: gone from the search at once", async ({ page, ev }) => {
  await loginMain(page);
  const title = `Tester B public toggle ${uniq()}`;
  const it = await newItin(page.request, title, dayAt(60), ["cairo"]);
  await editor(page, it.id);
  await choose(page, page, "Visibility", "Public");
  await page.getByRole("button", { name: "Save itinerary" }).click();
  await expect(toast(page)).toContainText("Itinerary saved");
  await page.goto(`/itineraries?keyword=${encodeURIComponent(title)}`);
  await expect(page.getByRole("main")).toContainText(title);
  await page.screenshot({ path: join(__dirname, "..", "..", "..", "Tester-B", "B-G22-public.png") });
  await editor(page, it.id);
  await choose(page, page, "Visibility", "Private");
  await page.getByRole("button", { name: "Save itinerary" }).click();
  await expect(toast(page)).toContainText("Itinerary saved");
  await page.goto(`/itineraries?keyword=${encodeURIComponent(title)}`);
  await expect(page.getByRole("main")).not.toContainText(title);
  ev.note(`public: found in /itineraries search; private: gone at once (API search: ${(await publicSearch(page.request, title)).length} results)`);
});

test("B-G23 someone else's public itinerary is read-only; their private itinerary address is not found", async ({ page, ev }) => {
  await loginMain(page);
  const t1 = await asTraveler1();
  const mine = (await (await t1.get("/api/itineraries")).json()) as { items: { id: string; title: string; visibility: string }[] };
  const pub = mine.items.find((i) => i.visibility === "public")!;
  const o = await other(page.request);
  const oc = await ctxAs(o.email, o.password);
  const priv = await newItin(oc, `Tester B other private ${uniq()}`, dayAt(60), ["cairo"]);
  await page.goto(`/itineraries/${pub.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(pub.title);
  const edits = await page.getByRole("button", { name: /Edit|Delete|Save|Add day|Add activity/ }).count();
  ev.note(`demo.traveler1's public "${pub.title}": ${edits} edit/delete buttons`);
  expect(edits).toBe(0);
  await page.screenshot({ path: join(__dirname, "..", "..", "..", "Tester-B", "B-G23-public.png") });
  await page.goto(`/itineraries/${priv.id}`);
  await expect(page.getByRole("main")).toContainText(/not found|doesn.t exist|could not find|can.t find|404/i);
  const edit = await page.request.get(`/api/itineraries/${priv.id}`);
  ev.note(`another user's private itinerary /itineraries/${priv.id}: "${(await page.getByRole("main").innerText()).split("\n")[0]}"; API ${edit.status()}`);
});

test("B-G24 browse public itineraries; clone one: own private copy crediting the author, with days, activities and budget", async ({ page, ev }) => {
  await loginMain(page);
  const t1 = await asTraveler1();
  const list = (await (await t1.get("/api/itineraries")).json()) as { items: { id: string; title: string; visibility: string }[] };
  const ids = list.items.filter((i) => i.visibility === "public").map((i) => i.id);
  let src: Itin | null = null;
  for (const id of ids) {
    const x = await getItin(t1, id);
    if (x.days.some((d) => d.activities.length) && x.days.some((d) => d.budgets.length)) { src = x; break; }
  }
  src ??= await getItin(t1, ids[0]);
  await page.goto("/itineraries");
  const cards = await page.getByRole("main").getByRole("listitem").count();
  ev.note(`/itineraries lists ${cards} public itineraries`);
  await page.goto(`/itineraries/${src.id}`);
  await page.getByRole("button", { name: /Clone|Copy/ }).first().click();
  await expect(page).toHaveURL(/\/my\/itineraries\/[0-9a-f]{24}/, { timeout: 60_000 });
  const list2 = (await (await page.request.get("/api/itineraries")).json()) as { items: { id: string; title: string; updatedAt?: string }[] };
  const clone = await getItin(page.request, page.url().split("/").pop()!);
  const count = (x: Itin) => ({ days: x.days.length, activities: x.days.reduce((n, d) => n + d.activities.length, 0), budgets: x.days.reduce((n, d) => n + d.budgets.length, 0), transport: x.transportCosts.length });
  ev.note(`source "${src.title}" ${JSON.stringify(count(src))}; clone "${clone.title}" ${JSON.stringify(count(clone))}, visibility ${clone.visibility}, credit: ${JSON.stringify((clone as unknown as Record<string, unknown>).clonedFrom ?? (clone as unknown as Record<string, unknown>).copiedFrom ?? null)}`);
  expect(clone.visibility).toBe("private");
  expect(count(clone)).toEqual(count(src));
  await page.goto(`/my/itineraries/${clone.id}`);
  const credit = await page.getByText(/Copied from|Cloned from|by /i).first().innerText().catch(() => "");
  ev.note(`credit on the page: "${credit}"`);
  expect(credit).not.toBe("");
  saveState("g24", { clone: clone.id, source: src.id, sourceTitle: src.title, sourceUpdated: JSON.stringify(src) });
});

test("B-G25 edit your clone; the original does not change", async ({ page, ev }) => {
  await loginMain(page);
  const s = loadState<{ clone: string; source: string; sourceUpdated: string }>("g24");
  expect(s, "B-G24 must run first").toBeTruthy();
  await editor(page, s!.clone);
  await page.getByRole("textbox", { name: "Title" }).fill(`Tester B my version ${uniq()}`);
  await page.getByRole("button", { name: "Save itinerary" }).click();
  await expect(toast(page)).toContainText("Itinerary saved");
  await dayCard(page, 1).getByRole("button", { name: "Delete day" }).click();
  await alertDialog(page).getByRole("button", { name: "Delete day" }).click();
  await expect(toast(page)).toContainText("Removed");
  const t1 = await asTraveler1();
  const src = await getItin(t1, s!.source);
  const before = JSON.parse(s!.sourceUpdated) as Itin;
  ev.note(`clone: title changed and day 1 deleted; original: title "${src.title}" (was "${before.title}"), ${src.days.length} days (was ${before.days.length})`);
  expect(src.title).toBe(before.title);
  expect(src.days.length).toBe(before.days.length);
});

test("B-G26 demo.traveler1 clones my public itinerary; I delete my original; their clone is unchanged; then delete that clone", async ({ page, browser, baseURL, ev }) => {
  await loginMain(page);
  const r = page.request;
  const title = `Tester B shared trip ${uniq()}`;
  const it = await newItin(r, title, dayAt(70), ["cairo", "dubai"]);
  await r.post(`/api/itineraries/${it.id}/days/${it.days[0].id}/activities`, { data: { name: "Felucca ride", description: "Sunset on the Nile", cost: 15, currency: "USD" } });
  expect((await r.patch(`/api/itineraries/${it.id}`, { data: { visibility: "public" } })).ok()).toBe(true);
  // "private window": a separate browser context logged in as demo.traveler1
  const ctx = await browser.newContext({ baseURL });
  const t = await ctx.newPage();
  await apiLogin(t.request, "demo.traveler1@yallaway.local", demoPassword());
  await t.goto(`/itineraries/${it.id}`);
  await t.getByRole("button", { name: /Clone|Copy/ }).first().click();
  await expect(t).toHaveURL(/\/my\/itineraries\/[0-9a-f]{24}/, { timeout: 60_000 });
  const tl = (await (await t.request.get("/api/itineraries")).json()) as { items: { id: string; title: string }[] };
  const clone = tl.items.find((i) => i.title.includes(title))!;
  const cloneBefore = await getItin(t.request, clone.id);
  await editor(page, it.id);
  await page.getByRole("button", { name: "Delete itinerary" }).click();
  await expect(alertDialog(page)).toContainText("Delete this itinerary?");
  await alertDialog(page).getByRole("button", { name: "Delete itinerary" }).click();
  await expect(toast(page)).toContainText("Itinerary deleted");
  const cloneAfter = await getItin(t.request, clone.id);
  ev.note(`traveler1's clone "${clone.title}" before: ${cloneBefore.days.length} days, ${cloneBefore.days[0].activities.length} activity; after my original was deleted: ${cloneAfter.days.length} days, ${cloneAfter.days[0].activities.length} activity`);
  expect(JSON.stringify(cloneAfter.days)).toBe(JSON.stringify(cloneBefore.days));
  await t.goto(`/my/itineraries/${clone.id}`);
  ev.use(t);
  await t.screenshot({ path: join(__dirname, "..", "..", "..", "Tester-B", "B-G26-clone-still-there.png") });
  await t.getByRole("button", { name: "Delete itinerary" }).click();
  await alertDialog(t).getByRole("button", { name: "Delete itinerary" }).click();
  await expect(toast(t)).toContainText("Itinerary deleted");
  ev.note(`then traveler1's clone deleted: API ${(await t.request.get(`/api/itineraries/${clone.id}`)).status()}`);
});

test("B-G27 delete a public itinerary (confirm): no longer in the public search", async ({ page, ev }) => {
  await loginMain(page);
  const title = `Tester B delete public ${uniq()}`;
  const it = await newItin(page.request, title, dayAt(75), ["cairo"]);
  expect((await page.request.patch(`/api/itineraries/${it.id}`, { data: { visibility: "public" } })).ok()).toBe(true);
  expect((await publicSearch(page.request, title)).length).toBe(1);
  await editor(page, it.id);
  await page.getByRole("button", { name: "Delete itinerary" }).click();
  await expect(alertDialog(page)).toContainText("This permanently deletes your itinerary");
  await page.screenshot({ path: join(__dirname, "..", "..", "..", "Tester-B", "B-G27-confirm.png") });
  await alertDialog(page).getByRole("button", { name: "Delete itinerary" }).click();
  await expect(toast(page)).toContainText("Itinerary deleted");
  await page.goto(`/itineraries?keyword=${encodeURIComponent(title)}`);
  await expect(page.getByRole("main")).not.toContainText(title);
  ev.note(`deleted after the confirm pop-up; public search for "${title}": ${(await publicSearch(page.request, title)).length} results`);
});

test("B-G28 an itinerary can have 60 days; a 61st day is refused", async ({ page, ev }) => {
  test.setTimeout(10 * 60_000);
  await loginMain(page);
  const it = await newItin(page.request, `Tester B 60 days ${uniq()}`, dayAt(140));
  for (let i = 0; i < 59; i++) expect((await page.request.post(`/api/itineraries/${it.id}/days`, { data: { cityId: i % 2 ? "cairo" : "dubai" } })).status()).toBe(201);
  await editor(page, it.id);
  await addDayUi(page, "Cairo", "Day 60");
  expect((await getItin(page.request, it.id)).days.length).toBe(60);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Days", level: 2 })).toBeVisible();
  const addBtns = page.getByRole("button", { name: "Add day" });
  const nBtn = await addBtns.count();
  const btnState = nBtn ? `present, disabled ${await addBtns.first().isDisabled()}` : "not shown";
  const hint = (await page.getByRole("main").innerText()).split("\n").filter((l) => /\b60\b|maximum|at most|limit/i.test(l)).join(" / ");
  if (nBtn && !(await addBtns.first().isDisabled())) {
    await addBtns.first().click();
    const d = dialog(page);
    await choose(d, page, "City", "Cairo");
    await d.getByRole("button", { name: "Save" }).click();
    await page.waitForTimeout(2000);
  }
  const api = await page.request.post(`/api/itineraries/${it.id}/days`, { data: { cityId: "cairo" } });
  const apiMsg = ((await api.json()) as { message: unknown }).message;
  const n = (await getItin(page.request, it.id)).days.length;
  ev.note(`days 1-59 added through the API (to save time), day 60 in the editor. With 60 days the "Add day" button is ${btnState}; text on the page: "${hint}"; a 61st day through the API: ${api.status()} "${apiMsg}"; days now ${n}`);
  expect(n).toBe(60);
  expect(api.status()).toBeGreaterThanOrEqual(400);
  await page.getByRole("heading", { name: "Days", level: 2 }).scrollIntoViewIfNeeded();
});
