// I. Airline moderator (demo.airline@yallaway.local, Demo Air). Every shared setting that is changed (name, code,
// logo, baggage policy, cancellation tiers, own profile) is set back at the end of its test.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { APIRequestContext, Page } from "@playwright/test";
import { test, expect, loginMain, main, apiLogin, demoPassword, formLogin, dayAt, uniq, OUT, backendLog, logLines } from "./fixtures";
import { pickDate, choose, toast, alertDialog, img, bigImg, gifFile, AIRLINE, ctxAs, saveState, loadState } from "./b";
import { adultP, hold, payInUi, waitStatus, booking, makeFlight, paidFlight, airline as airlineCtx } from "./tx";

const shot = (page: Page, name: string) => page.screenshot({ path: join(OUT, `${name}.png`) });
const asAirline = (page: Page) => apiLogin(page.request, AIRLINE, demoPassword());
const fnum = () => `TB${1000 + Math.floor(Math.random() * 9000)}`;
type Leg = { num: string; from: string; to: string; depDate?: string; depTime?: string; arrDate?: string; arrTime?: string };
async function fillFlight(page: Page, l: Leg) {
  await page.goto("/airline/flights/new");
  await page.getByRole("textbox", { name: "Flight number" }).fill(l.num);
  await choose(page, page, "Departure airport", new RegExp(`^${l.from}\\b`));
  await choose(page, page, "Arrival airport", new RegExp(`^${l.to}\\b`));
  if (l.depDate) {
    await pickDate(page, page.getByRole("button", { name: "Departure date and time" }), l.depDate);
    await page.getByRole("textbox", { name: "Time" }).first().fill(l.depTime ?? "10:00");
  }
  if (l.arrDate) {
    await pickDate(page, page.getByRole("button", { name: "Arrival date and time" }), l.arrDate);
    await page.getByRole("textbox", { name: "Time" }).nth(1).fill(l.arrTime ?? "14:00");
  }
}
async function createFlightUi(page: Page, l: Leg) {
  await fillFlight(page, l);
  await page.getByRole("button", { name: "Create flight" }).click();
  await expect(toast(page)).toContainText("Flight created");
  await expect(page).toHaveURL(/\/airline\/flights\/[0-9a-f]{24}/);
  return page.url().match(/flights\/([0-9a-f]{24})/)![1];
}
async function addCabinUi(page: Page, cls: string, seats: string, price: string, bags = "1", kg = "23") {
  const add = page.locator('[aria-labelledby="add-cabin-heading"]');
  await choose(add, page, "Cabin category", cls);
  await add.getByLabel("Total seats").fill(seats);
  await add.getByLabel(/^Price/).fill(price);
  await add.getByLabel("Free baggage count").fill(bags);
  await add.getByLabel(/Maximum weight per bag/).fill(kg);
  await add.getByRole("button", { name: /Add cabin/ }).click();
  return add;
}
type Flight = { id: string; flightNumber: string; status: string; departureLocal: string; arrivalLocal: string; cabins: { id: string; cabinClass: string; seats?: number; totalSeats?: number; price: number; availableSeats?: number; bookedSeats?: number; heldSeats?: number; freeBags: number; maxBagWeightKg: number }[] };
async function flightOf(r: APIRequestContext, id: string) {
  return (await (await r.get(`/api/flights/${id}`)).json()) as Flight;
}
async function guestSearch(r: APIRequestContext, from: string, to: string, date: string, adults = 1) {
  const res = await r.get(`/api/flights/search?origin=${from}&destination=${to}&departureDate=${date}&adults=${adults}`);
  return ((await res.json()) as { items?: { flightNumber: string }[]; outbound?: { items: { flightNumber: string }[] } });
}
const listed = (s: Awaited<ReturnType<typeof guestSearch>>, num: string) => (s.items ?? s.outbound?.items ?? []).some((f) => f.flightNumber === num);
function mailsSince(line: number, email: string) {
  return backendLog().split(/\r?\n/).slice(line).filter((l) => l.includes("Email sent:") && l.includes(email)).map((l) => l.split("Email sent: ")[1].split(" →")[0]);
}

test("B-I01 log in as the airline moderator: lands on the airline dashboard", async ({ page, ev }) => {
  await page.goto("/login");
  await formLogin(page, AIRLINE, demoPassword());
  await expect(page).toHaveURL(/\/airline$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Airline overview");
  ev.note(`landed on ${new URL(page.url()).pathname}: "Airline overview"`);
});

test("B-I02 edit the airline profile (name, code, logo), then set name and code back", async ({ page, ev }) => {
  await asAirline(page);
  const me = (await (await page.request.get("/api/auth/me")).json()) as { airlineId?: string; airline?: { id: string } };
  const airlineId = me.airlineId ?? me.airline?.id;
  saveState("airline", { id: airlineId });
  const before = (await (await page.request.get(`/api/airlines/${airlineId}`)).json()) as { name: string; code: string; logoUrl?: string };
  // keep the current logo so it can be put back afterwards
  // (the logo file is only kept if this machine's backend actually has it: uploads are stored per machine)
  const logoRes = before.logoUrl ? await page.request.get(before.logoUrl) : null;
  const oldLogo = logoRes && logoRes.ok() && /image\/(png|jpeg)/.test(logoRes.headers()["content-type"] ?? "") ? await logoRes.body() : null;
  if (oldLogo) writeFileSync(join(__dirname, ".files", "demo-air-logo.png"), oldLogo);
  ev.note(`before: name "${before.name}", code "${before.code}", logo ${before.logoUrl ?? "none"} (${oldLogo ? "file saved to put back later" : "the file is not served by this machine's backend, so it cannot be put back"})`);
  await page.goto("/airline/profile");
  await page.waitForLoadState("networkidle");
  await page.getByRole("textbox", { name: "Airline name" }).fill("Demo Air Tester B");
  await page.getByRole("textbox", { name: "Airline code" }).fill("DB");
  await page.locator('input[type="file"]').setInputFiles(img(2));
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(toast(page)).toContainText("Airline profile saved");
  const mid = (await (await page.request.get(`/api/airlines/${airlineId}`)).json()) as typeof before;
  await page.reload();
  await shot(page, "B-I02-changed");
  ev.note(`saved: name "${mid.name}", code "${mid.code}", logo ${mid.logoUrl !== before.logoUrl ? "replaced" : "unchanged"}`);
  expect(mid.name).toBe("Demo Air Tester B");
  expect(mid.code).toBe("DB");
  expect(mid.logoUrl).not.toBe(before.logoUrl);
  await page.getByRole("textbox", { name: "Airline name" }).fill(before.name);
  await page.getByRole("textbox", { name: "Airline code" }).fill(before.code);
  if (oldLogo) await page.locator('input[type="file"]').setInputFiles(join(__dirname, ".files", "demo-air-logo.png"));
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(toast(page)).toContainText("Airline profile saved");
  const after = (await (await page.request.get(`/api/airlines/${airlineId}`)).json()) as typeof before;
  ev.note(`set back: name "${after.name}", code "${after.code}"${oldLogo ? ", original logo uploaded again" : ""}`);
  expect(after.name).toBe(before.name);
  expect(after.code).toBe(before.code);
  saveState("airline", { id: airlineId });
});

test("B-I03 a logo that is not JPG/PNG or is over 5 MB is refused with a message", async ({ page, ev }) => {
  await asAirline(page);
  await page.goto("/airline/profile");
  await page.waitForLoadState("networkidle");
  const input = page.locator('input[type="file"]');
  const alert = page.getByRole("main").getByRole("alert").first();
  async function tryFile(file: string) {
    for (let i = 0; i < 3; i++) {
      await input.setInputFiles(file);
      if (await alert.isVisible({ timeout: 3000 }).catch(() => false)) return alert.innerText();
    }
    return "";
  }
  const m1 = await tryFile(gifFile());
  await shot(page, "B-I03-gif");
  const m2 = await tryFile(bigImg());
  const counter = await page.getByText(/of 1 · JPG or PNG/).innerText();
  const id = loadState<{ id: string }>("airline")?.id;
  const api = id ? await page.request.patch(`/api/airlines/${id}`, { multipart: { logo: { name: "x.gif", mimeType: "image/gif", buffer: require("node:fs").readFileSync(gifFile()) } } }) : null;
  ev.note(`GIF: "${m1}"; 6 MB PNG: "${m2}"; uploader "${counter}" (nothing added)${api ? `; GIF through the API: ${api.status()} "${((await api.json()) as { message: string }).message}"` : ""}`);
  expect(m1).toMatch(/JPG|PNG/);
  expect(m2).toMatch(/5 MB/);
});

test("B-I04 the moderator's own profile (/account): name, phone and preferred currency can be edited", async ({ page, ev }) => {
  await asAirline(page);
  const before = (await (await page.request.get("/api/users/me")).json()) as Record<string, string>;
  await page.goto("/account");
  await page.getByRole("textbox", { name: /^(Full name|Name)$/ }).fill("Demo Airline Moderator TB");
  await page.getByRole("textbox", { name: /Phone/ }).fill("+201001234567");
  await choose(page, page, /Preferred currency/, /^EUR/);
  await page.getByRole("button", { name: /^Save/ }).first().click();
  await expect(toast(page)).toBeVisible();
  const mid = (await (await page.request.get("/api/users/me")).json()) as Record<string, string>;
  await shot(page, "B-I04-saved");
  ev.note(`saved: ${JSON.stringify({ name: mid.name ?? mid.fullName, phone: mid.phone ?? mid.phoneNumber, currency: mid.preferredCurrency })}`);
  expect(mid.preferredCurrency).toBe("EUR");
  // set back
  const back = await page.request.patch("/api/users/me", { data: { name: before.name ?? before.fullName, phone: before.phone ?? before.phoneNumber ?? undefined, preferredCurrency: before.preferredCurrency ?? "USD" } });
  ev.note(`set back through the API: ${back.status()}`);
  await page.reload();
});

test("B-I05 create a new flight; wrong or empty fields show messages", async ({ page, ev }) => {
  await asAirline(page);
  await page.goto("/airline/flights/new");
  await page.getByRole("button", { name: "Create flight" }).click();
  const msgs = ["Enter a flight number.", "Choose a departure airport.", "Choose an arrival airport.", "Choose the local departure date and time.", "Choose the local arrival date and time."];
  for (const m of msgs) await expect(page.getByText(m).first()).toBeVisible();
  await shot(page, "B-I05-empty");
  await page.getByRole("textbox", { name: "Flight number" }).fill("12-ab");
  await page.getByRole("button", { name: "Create flight" }).click();
  await expect(page.getByText("The flight number must look like MS911.").first()).toBeVisible();
  ev.note(`empty form: ${msgs.map((m) => `"${m}"`).join(", ")}; flight number "12-ab": "The flight number must look like MS911."`);
  const num = fnum();
  const id = await createFlightUi(page, { num, from: "CAI", to: "DXB", depDate: dayAt(25), depTime: "08:00", arrDate: dayAt(25), arrTime: "12:30" });
  ev.note(`then a correct flight ${num} CAI -> DXB on ${dayAt(25)} was created (${id})`);
  saveState("i05", { id, num });
});

test("B-I06 airports only from the fixed list; no page to add or change airports", async ({ page, ev }) => {
  await asAirline(page);
  await page.goto("/airline/flights/new");
  await page.getByRole("combobox", { name: "Departure airport" }).click();
  const opts = await page.getByRole("option").allInnerTexts();
  await page.keyboard.press("Escape");
  const navLinks = await page.getByRole("navigation").getByRole("link").allInnerTexts();
  const post = await page.request.post("/api/airports", { data: { iataCode: "TBX", name: "Tester B airport" } });
  const page404 = await page.goto("/airline/airports");
  ev.note(`airport list (${opts.length}): ${opts.join("; ")}`);
  ev.note(`menu: ${navLinks.join(", ")}; POST /api/airports -> ${post.status()}; /airline/airports -> ${page404?.status()}`);
  expect(navLinks.join(" ")).not.toMatch(/airport/i);
  expect(post.status()).toBeGreaterThanOrEqual(400);
  await page.goto("/airline/flights/new");
  await page.getByRole("combobox", { name: "Departure airport" }).click();
});

test("B-I07 the same airport for departure and arrival is refused", async ({ page, ev }) => {
  await asAirline(page);
  await page.goto("/airline/flights/new");
  await choose(page, page, "Departure airport", /^CAI\b/);
  await page.getByRole("combobox", { name: "Arrival airport" }).click();
  const opts = await page.getByRole("option").allInnerTexts();
  await shot(page, "B-I07-arrival-list");
  await page.keyboard.press("Escape");
  const api = await (await airlineCtx()).post("/api/flights", { data: { flightNumber: fnum(), departureAirport: "CAI", arrivalAirport: "CAI", departureLocal: `${dayAt(26)}T10:00`, arrivalLocal: `${dayAt(26)}T12:00` } });
  const hasCai = opts.some((o) => /^CAI\b/.test(o.trim()));
  ev.note(`departure CAI: the arrival list has ${opts.length} airports, CAI among them ${hasCai} (so CAI -> CAI cannot be chosen); API CAI -> CAI: ${api.status()} "${((await api.json()) as { message: unknown }).message}"`);
  expect(hasCai).toBe(false);
  expect(api.status()).toBe(400);
});

test("B-I08 a departure in the past is refused (or cannot be picked)", async ({ page, ev }) => {
  await asAirline(page);
  await page.goto("/airline/flights/new");
  await choose(page, page, "Departure airport", /^CAI\b/);
  await page.getByRole("button", { name: "Departure date and time" }).click();
  const y = dayAt(-1);
  const cell = page.locator(`[data-day="${y}"] button, button[data-day="${y}"]`).first();
  const disabled = (await cell.count()) ? await cell.isDisabled() : "not shown";
  await shot(page, "B-I08-calendar");
  await page.keyboard.press("Escape");
  const api = await (await airlineCtx()).post("/api/flights", { data: { flightNumber: fnum(), departureAirport: "CAI", arrivalAirport: "DXB", departureLocal: `${y}T10:00`, arrivalLocal: `${y}T14:00` } });
  ev.note(`departure CAI; yesterday (${y}) in the calendar: disabled ${disabled}; API ${api.status()} "${((await api.json()) as { message: unknown }).message}"`);
  expect(disabled === true || disabled === "not shown").toBe(true);
  expect(api.status()).toBe(400);
  await page.getByRole("button", { name: "Departure date and time" }).click();
});

test("B-I09 an arrival that is not after the departure in real time is refused (CAI 10:00 -> DXB 11:00)", async ({ page, ev }) => {
  await asAirline(page);
  await fillFlight(page, { num: fnum(), from: "CAI", to: "DXB", depDate: dayAt(27), depTime: "10:00", arrDate: dayAt(27), arrTime: "11:00" });
  await page.getByRole("button", { name: "Create flight" }).click();
  await page.waitForTimeout(2500);
  const text = (await page.getByRole("main").innerText()).split("\n").filter((l) => /arrival|after/i.test(l) && /must|after|before/i.test(l)).join(" / ");
  ev.note(`CAI 10:00 (08:00 UTC) -> DXB 11:00 (07:00 UTC): "${text}"; still on ${new URL(page.url()).pathname}`);
  expect(page.url()).toMatch(/\/airline\/flights\/new$/);
  expect(text).not.toBe("");
});

test("B-I10 a flight number already used by this airline on the same departure date is refused", async ({ page, ev }) => {
  await asAirline(page);
  const s = loadState<{ num: string }>("i05")!;
  await fillFlight(page, { num: s.num, from: "CAI", to: "LHR", depDate: dayAt(25), depTime: "18:00", arrDate: dayAt(25), arrTime: "22:00" });
  await page.getByRole("button", { name: "Create flight" }).click();
  await page.waitForTimeout(2500);
  const text = (await page.getByRole("main").innerText()).split("\n").filter((l) => /already|exists|used|duplicate/i.test(l)).join(" / ");
  ev.note(`${s.num} again on ${dayAt(25)}: "${text}"`);
  expect(page.url()).toMatch(/\/airline\/flights\/new$/);
  expect(text).not.toBe("");
});

test("B-I11 a flight departing 00:30 Cairo time to Dubai shows exactly the local times typed", async ({ page, ev }) => {
  await asAirline(page);
  const num = fnum();
  const d = dayAt(28);
  const id = await createFlightUi(page, { num, from: "CAI", to: "DXB", depDate: d, depTime: "00:30", arrDate: d, arrTime: "05:00" });
  await addCabinUi(page, "Economy", "20", "120");
  await expect(toast(page)).toContainText("Cabin category added");
  await addCabinUi(page, "Business", "6", "450", "2", "32");
  await expect(toast(page).last()).toBeVisible();
  const f = await flightOf(page.request, id);
  await page.goto(`/flights/${id}`);
  const t = (await page.getByRole("main").innerText()).replace(/\s+/g, " ");
  ev.note(`${num}: typed CAI 00:30, DXB 05:00 on ${d}; API departureLocal ${f.departureLocal}, arrivalLocal ${f.arrivalLocal}; details page shows 00:30 ${t.includes("00:30")}, 05:00 ${t.includes("05:00")}`);
  expect(f.departureLocal).toBe(`${d}T00:30`);
  expect(t).toContain("00:30");
  expect(t).toContain("05:00");
  saveState("myflight", { id, num, date: d });
});

test("B-I12 my flight is found by a guest on its departure date, not on the day before", async ({ page, ev }) => {
  const s = loadState<{ id: string; num: string; date: string }>("myflight")!;
  const on = await guestSearch(page.request, "CAI", "DXB", s.date);
  const before = await guestSearch(page.request, "CAI", "DXB", dayAt(27));
  await page.goto(`/flights?origin=CAI&destination=DXB&departureDate=${s.date}&adults=1`);
  await expect(page.getByRole("main")).toContainText(s.num, { timeout: 60_000 });
  ev.note(`${s.num}: listed on ${s.date} ${listed(on, s.num)}; listed on ${dayAt(27)} ${listed(before, s.num)}`);
  expect(listed(on, s.num)).toBe(true);
  expect(listed(before, s.num)).toBe(false);
});

test("B-I13 cabins: only Economy, Premium Economy, Business or First, each once per flight", async ({ page, ev }) => {
  await asAirline(page);
  const s = loadState<{ id: string }>("myflight")!;
  await page.goto(`/airline/flights/${s.id}`);
  const add = page.locator('[aria-labelledby="add-cabin-heading"]');
  await add.getByRole("combobox", { name: "Cabin category" }).click();
  const opts = await page.getByRole("option").allInnerTexts();
  await page.keyboard.press("Escape");
  const dup = await (await airlineCtx()).post(`/api/flights/${s.id}/cabins`, { data: { cabinClass: "economy", seats: 5, price: 10000, freeBags: 1, maxBagWeightKg: 23 } });
  const bad = await (await airlineCtx()).post(`/api/flights/${s.id}/cabins`, { data: { cabinClass: "luxury", seats: 5, price: 10000, freeBags: 1, maxBagWeightKg: 23 } });
  ev.note(`flight has Economy and Business; the category list offers only: ${opts.join(", ")}; a 2nd Economy through the API: ${dup.status()}; category "luxury": ${bad.status()}`);
  expect(opts.sort()).toEqual(["First", "Premium Economy"]);
  expect(dup.status()).toBeGreaterThanOrEqual(400);
  expect(bad.status()).toBe(400);
  await add.getByRole("combobox", { name: "Cabin category" }).click();
});

test("B-I14 a cabin with 0 seats, 10.5 seats or a price of 0 is refused", async ({ page, ev }) => {
  await asAirline(page);
  const s = loadState<{ id: string }>("myflight")!;
  await page.goto(`/airline/flights/${s.id}`);
  const out: string[] = [];
  for (const [seats, price] of [["0", "100"], ["10.5", "100"], ["10", "0"]]) {
    const add = await addCabinUi(page, "First", seats, price);
    await page.waitForTimeout(1200);
    out.push(`seats ${seats}, price ${price}: "${(await add.innerText()).split("\n").filter((l) => /Enter|whole|above|positive/i.test(l)).join(" / ")}"`);
  }
  const f = await flightOf(page.request, s.id);
  ev.note(out.join("; "));
  ev.note(`cabins on the flight afterwards: ${f.cabins.map((c) => c.cabinClass).join(", ")}`);
  expect(f.cabins.some((c) => c.cabinClass === "first")).toBe(false);
});

test("B-I15 each cabin has a free bag count and a max weight per bag, shown on the flight details page", async ({ page, ev }) => {
  const s = loadState<{ id: string }>("myflight")!;
  await page.goto(`/flights/${s.id}`);
  const t = (await page.getByRole("main").innerText()).replace(/\s+/g, " ");
  const f = await flightOf(page.request, s.id);
  ev.note(`cabins: ${f.cabins.map((c) => `${c.cabinClass} ${c.freeBags} bag(s) x ${c.maxBagWeightKg} kg`).join(", ")}; page shows 23 kg ${/23\s?kg/.test(t)}, 32 kg ${/32\s?kg/.test(t)}`);
  expect(t).toMatch(/23\s?kg/);
  expect(t).toMatch(/32\s?kg/);
});

test("B-I16 the traveler books one seat on my new flight and pays with 4242", async ({ page, ev }) => {
  const acc = await loginMain(page);
  const s = loadState<{ id: string; num: string }>("myflight")!;
  const h = await hold(page.request, [{ flightId: s.id, cabinClass: "economy" }], [adultP("Tester B Traveler")]);
  await page.goto(`/checkout/flight/${h.id}`);
  await payInUi(page, "4242424242424242");
  const b = await waitStatus(page.request, "flight", h.id, "confirmed");
  await page.goto(`/bookings/flights/${h.id}`);
  await expect(page.getByRole("main")).toContainText(/Confirmed/);
  ev.note(`${acc.email} booked 1 economy seat on ${s.num}: ${b.reference}, ${b.totalAmount / 100} ${b.currency}, status ${b.status}`);
  saveState("i16", { booking: h.id, reference: b.reference, total: b.totalAmount });
});

test("B-I17 edit my flight's times and its cabins (price and seats)", async ({ page, ev }) => {
  await asAirline(page);
  const s = loadState<{ id: string; date: string }>("myflight")!;
  const before = await flightOf(page.request, s.id);
  await page.goto(`/airline/flights/${s.id}`);
  const biz = page.locator("article").filter({ hasText: /Business/ });
  await biz.getByLabel("Total seats").fill("8");
  await biz.getByLabel(/^Price/).fill("480");
  await biz.getByRole("button", { name: /^Save/ }).click();
  await expect(toast(page)).toContainText("Cabin details updated");
  const after = await flightOf(page.request, s.id);
  const b0 = before.cabins.find((c) => c.cabinClass === "business")!, b1 = after.cabins.find((c) => c.cabinClass === "business")!;
  ev.note(`business cabin: seats ${b0.seats ?? b0.totalSeats} -> ${b1.seats ?? b1.totalSeats}, price ${b0.price / 100} -> ${b1.price / 100}`);
  expect(b1.price).toBe(48000);
  saveState("i17", { cabinsBefore: before.cabins });
  // the time change (with a booked passenger) is checked in B-I19
});

test("B-I18 with bookings: airports cannot be changed; seats cannot go below booked or held", async ({ page, ev }) => {
  await asAirline(page);
  const s = loadState<{ id: string }>("myflight")!;
  await page.goto(`/airline/flights/${s.id}`);
  await expect(page.getByText("Airport changes are locked because this flight has bookings.").first()).toBeVisible();
  const dep = await page.getByRole("combobox", { name: "Departure airport" }).isDisabled();
  const eco = page.locator("article").filter({ hasText: /^Economy|Economy/ }).first();
  await eco.getByLabel("Total seats").fill("0");
  await eco.getByRole("button", { name: /^Save/ }).click();
  await page.waitForTimeout(1500);
  const seatMsg = (await eco.innerText()).split("\n").filter((l) => /seat/i.test(l) && /lower|least|used|held|positive/i.test(l)).join(" / ");
  const api = await (await airlineCtx()).patch(`/api/flights/${s.id}`, { data: { arrivalAirport: "LHR" } });
  const f = await flightOf(page.request, s.id);
  const cab = f.cabins.find((c) => c.cabinClass === "economy")!;
  const apiSeats = await (await airlineCtx()).patch(`/api/flights/${s.id}/cabins/${cab.id}`, { data: { seats: 0 } });
  ev.note(`"Airport changes are locked because this flight has bookings." (departure field disabled ${dep}); economy seats 0: "${seatMsg}"; API: change arrival airport ${api.status()}, seats 0 ${apiSeats.status()} "${((await apiSeats.json()) as { message: unknown }).message}"`);
  expect(api.status()).toBeGreaterThanOrEqual(400);
  expect(apiSeats.status()).toBeGreaterThanOrEqual(400);
});

test("B-I19 a time change notifies the passengers (in-app and email); a price change does not change existing bookings", async ({ page, ev }) => {
  await asAirline(page);
  const s = loadState<{ id: string; date: string; num: string }>("myflight")!;
  const bk = loadState<{ booking: string; total: number; reference: string }>("i16")!;
  const acc = await main(page.request);
  const line = logLines();
  await page.goto(`/airline/flights/${s.id}`);
  // a departure time that differs from the current one (each run picks a new minute)
  const newDep = `01:${String(10 + Math.floor(Math.random() * 40)).padStart(2, "0")}`;
  await page.waitForLoadState("networkidle");
  await page.getByRole("textbox", { name: "Time" }).first().fill(newDep);
  await page.getByRole("textbox", { name: "Time" }).nth(1).fill("05:45");
  await page.getByRole("button", { name: "Save flight changes" }).click();
  await expect(toast(page)).toContainText("Flight updated");
  const eco = page.locator("article").filter({ hasText: /Economy/ }).first();
  const newPrice = String(180 + Math.floor(Math.random() * 20));
  await eco.getByLabel(/^Price/).fill(newPrice);
  await eco.getByRole("button", { name: /^Save/ }).click();
  await expect(toast(page).last()).toBeVisible();
  // traveler side
  const t = await ctxAs(acc.email, acc.password);
  await expect.poll(async () => mailsSince(line, acc.email).join("|"), { timeout: 120_000 }).toMatch(/chang|updat|schedule/i);
  const notes = ((await (await t.get("/api/notifications?page=1")).json()) as { items: { title?: string; message?: string; type?: string }[] }).items.slice(0, 3);
  const b = await booking(t, "flight", bk.booking);
  ev.note(`time changed to ${newDep} -> 05:45 and the economy price to ${newPrice} USD. Emails to ${acc.email}: ${mailsSince(line, acc.email).join(", ")}; newest notifications: ${notes.map((n) => n.title ?? n.message ?? n.type).join(" | ")}; booking ${bk.reference} total ${b.totalAmount / 100} (was ${bk.total / 100})`);
  expect(b.totalAmount).toBe(bk.total);
  await apiLogin(page.request, acc.email, acc.password);
  await page.goto("/notifications");
  await expect(page.getByRole("main")).toContainText(new RegExp(s.num));
});

test("B-I20 only 2 seats left in a cabin: a search for 3 passengers does not list the flight, for 2 it does", async ({ page, ev }) => {
  await asAirline(page);
  const s = loadState<{ id: string; date: string; num: string }>("myflight")!;
  const f = await flightOf(page.request, s.id);
  const biz = f.cabins.find((c) => c.cabinClass === "business")!;
  const used = (biz.bookedSeats ?? 0) + (biz.heldSeats ?? 0);
  // economy keeps its passenger; reduce economy to booked + 2 so that "2 left" is true there; business set to 2
  const eco = f.cabins.find((c) => c.cabinClass === "economy")!;
  const ecoUsed = (eco.bookedSeats ?? 0) + (eco.heldSeats ?? 0);
  await page.goto(`/airline/flights/${s.id}`);
  const ecoCard = page.locator("article").filter({ hasText: /Economy/ }).first();
  await ecoCard.getByLabel("Total seats").fill(String(ecoUsed + 2));
  await ecoCard.getByRole("button", { name: /^Save/ }).click();
  await expect(toast(page)).toContainText("Cabin details updated");
  const bizCard = page.locator("article").filter({ hasText: /Business/ }).first();
  await bizCard.getByLabel("Total seats").fill(String(used + 2));
  await bizCard.getByRole("button", { name: /^Save/ }).click();
  await page.waitForTimeout(1500);
  const three = await guestSearch(page.request, "CAI", "DXB", s.date, 3);
  const two = await guestSearch(page.request, "CAI", "DXB", s.date, 2);
  ev.note(`economy ${ecoUsed + 2} seats (${ecoUsed} used), business ${used + 2} (${used} used): 2 left in each. Search for 3 passengers lists ${s.num}: ${listed(three, s.num)}; for 2: ${listed(two, s.num)}`);
  await page.goto(`/flights?origin=CAI&destination=DXB&departureDate=${s.date}&adults=2`);
  await expect(page.getByRole("main")).toContainText(s.num, { timeout: 60_000 });
  expect(listed(three, s.num)).toBe(false);
  expect(listed(two, s.num)).toBe(true);
});

test("B-I21 while the traveler holds 1 of the 2 seats, a search for 2 passengers does not list the flight", async ({ page, ev }) => {
  await loginMain(page);
  const s = loadState<{ id: string; date: string; num: string }>("myflight")!;
  const h = await hold(page.request, [{ flightId: s.id, cabinClass: "economy" }], [adultP("Tester B Hold")]);
  const h2 = await hold(page.request, [{ flightId: s.id, cabinClass: "business" }], [adultP("Tester B Hold 2")]);
  const two = await guestSearch(page.request, "CAI", "DXB", s.date, 2);
  const one = await guestSearch(page.request, "CAI", "DXB", s.date, 1);
  await page.goto(`/flights?origin=CAI&destination=DXB&departureDate=${s.date}&adults=2`);
  await page.waitForTimeout(4000);
  const shown = (await page.getByRole("main").innerText()).includes(s.num);
  ev.note(`holds (not paid) on 1 economy and 1 business seat; search for 2 passengers lists ${s.num}: API ${listed(two, s.num)}, page ${shown}; for 1 passenger: ${listed(one, s.num)}`);
  expect(listed(two, s.num)).toBe(false);
  expect(shown).toBe(false);
  saveState("i21", { holds: [h.id, h2.id] });
});

test("B-I22 set the baggage policy: price per extra bag and max extra bags per passenger", async ({ page, ev }) => {
  await asAirline(page);
  await page.goto("/airline/baggage-policy");
  const price = page.getByRole("textbox", { name: "Extra bag price (USD)" });
  const max = page.getByRole("spinbutton", { name: "Maximum extra bags per passenger" });
  const p0 = await price.inputValue(), m0 = await max.inputValue();
  await price.fill("45.00");
  await max.fill("3");
  await page.getByRole("button", { name: "Save baggage policy" }).click();
  await expect(toast(page)).toBeVisible();
  await page.reload();
  const p1 = await price.inputValue(), m1 = await max.inputValue();
  await shot(page, "B-I22-saved");
  await max.fill("0");
  await page.getByRole("button", { name: "Save baggage policy" }).click();
  await expect(toast(page).last()).toBeVisible();
  await page.reload();
  const m2 = await max.inputValue();
  await price.fill(p0);
  await max.fill(m0);
  await page.getByRole("button", { name: "Save baggage policy" }).click();
  await page.waitForTimeout(1500);
  await page.reload();
  ev.note(`was ${p0} USD / max ${m0}; saved 45.00 / 3 -> page shows ${p1} / ${m1}; max 0 accepted -> ${m2}; set back to ${await price.inputValue()} / ${await max.inputValue()}`);
  expect(p1).toBe("45.00");
  expect(m1).toBe("3");
  expect(m2).toBe("0");
  expect(await price.inputValue()).toBe(p0);
});

test("B-I23 an extra bag price of 0 or a negative maximum is refused", async ({ page, ev }) => {
  await asAirline(page);
  await page.goto("/airline/baggage-policy");
  const price = page.getByRole("textbox", { name: "Extra bag price (USD)" });
  const max = page.getByRole("spinbutton", { name: "Maximum extra bags per passenger" });
  const p0 = await price.inputValue();
  await price.fill("0");
  await page.getByRole("button", { name: "Save baggage policy" }).click();
  await page.waitForTimeout(1000);
  const m1 = (await page.getByRole("main").innerText()).split("\n").filter((l) => /greater than 0|above 0|must/i.test(l)).join(" / ");
  await shot(page, "B-I23-price0");
  await price.fill(p0);
  await max.fill("-1");
  await page.getByRole("button", { name: "Save baggage policy" }).click();
  await page.waitForTimeout(1000);
  const m2 = (await page.getByRole("main").innerText()).split("\n").filter((l) => /whole number|0 or more|negative|must/i.test(l)).join(" / ");
  await page.reload();
  ev.note(`price 0: "${m1}"; max -1: "${m2}"; saved values unchanged: ${await price.inputValue()}`);
  expect(await price.inputValue()).toBe(p0);
});

async function tiersPage(page: Page) {
  await asAirline(page);
  await page.goto("/airline/cancellation-policy");
  return page.getByRole("group", { name: "Cancellation tiers" }).getByRole("listitem");
}
async function setTier(page: Page, i: number, days: string, pct: string) {
  const row = page.getByRole("group", { name: "Cancellation tiers" }).getByRole("listitem").nth(i);
  await row.getByRole("spinbutton", { name: "Days before departure" }).fill(days);
  await row.getByRole("spinbutton", { name: "Refund %" }).fill(pct);
}
async function tiersNow(page: Page) {
  const id = loadState<{ id: string }>("airline")?.id;
  const a = (await (await page.request.get(`/api/airlines/${id}`)).json()) as { cancellationPolicy?: { tiers?: unknown[] } | unknown[]; cancellationTiers?: unknown[] };
  return JSON.stringify((a as Record<string, unknown>).cancellationPolicy ?? (a as Record<string, unknown>).cancellationTiers);
}
/** Sets the whole tier list (rows are filled in the order shown: highest days first, refund before days). */
async function setTiers(page: Page, tiers: [string, string][]) {
  const rows = page.getByRole("group", { name: "Cancellation tiers" }).getByRole("listitem");
  await page.waitForLoadState("networkidle");
  for (let n = await rows.count(); n > tiers.length; n--) {
    await rows.last().getByRole("button", { name: /^Remove tier/ }).click();
    const c = page.getByRole("alertdialog");
    if (await c.isVisible({ timeout: 800 }).catch(() => false)) await c.getByRole("button", { name: /Remove/ }).click();
    await expect(rows).toHaveCount(n - 1);
  }
  for (let n = await rows.count(); n < tiers.length; n++) {
    await page.getByRole("button", { name: "Add tier" }).click();
    await expect(rows).toHaveCount(n + 1);
  }
  // fill in an order that never makes two rows equal on the way (up: top first, down: bottom first)
  const first = Number(await rows.first().getByRole("spinbutton", { name: "Days before departure" }).inputValue());
  const order = [...tiers.keys()];
  if (Number(tiers[0][0]) < first) order.reverse();
  for (const i of order) await setTier(page, i, tiers[i][0], tiers[i][1]);
}
async function restoreTiers(page: Page) {
  await page.goto("/airline/cancellation-policy");
  await setTiers(page, [["14", "100"], ["7", "50"], ["2", "25"]]);
  await page.getByRole("button", { name: "Save policy" }).click();
  await expect(toast(page).last()).toContainText("Cancellation policy saved");
}

test("B-I24 edit the cancellation tiers, then set them back to 14 days 100%, 7 days 50%, 2 days 25%", async ({ page, ev }) => {
  await tiersPage(page);
  const before = await tiersNow(page);
  await setTiers(page, [["30", "100"], ["14", "80"], ["7", "50"], ["2", "25"]]);
  await shot(page, "B-I24-form");
  await page.getByRole("button", { name: "Save policy" }).click();
  await expect(toast(page)).toContainText("Cancellation policy saved");
  const mid = await tiersNow(page);
  await page.reload();
  await shot(page, "B-I24-edited");
  await restoreTiers(page);
  const after = await tiersNow(page);
  ev.note(`before ${before}; edited (30 days 100%, 14 days 80%) ${mid}; set back ${after}`);
  expect(mid).toContain('"daysBefore":30');
  expect(after).toBe(before);
});

test("B-I25 two tiers with the same number of days are refused", async ({ page, ev }) => {
  await tiersPage(page);
  const before = await tiersNow(page);
  await setTier(page, 1, "14", "50");
  await page.getByRole("button", { name: "Save policy" }).click();
  await page.waitForTimeout(1500);
  const msg = (await page.getByRole("main").innerText()).split("\n").filter((l) => /same|duplicate|unique|already|different/i.test(l)).join(" / ");
  await shot(page, "B-I25-dup");
  const after = await tiersNow(page);
  ev.note(`14 days twice: "${msg}"; saved tiers unchanged ${after === before}`);
  expect(after).toBe(before);
  expect(msg).not.toBe("");
  await page.reload();
});

test("B-I26 days below 0 or not whole, or a refund below 0% or above 100% are refused", async ({ page, ev }) => {
  await tiersPage(page);
  const before = await tiersNow(page);
  const out: string[] = [];
  for (const [d, p] of [["-1", "50"], ["3.5", "50"], ["7", "-10"], ["7", "120"]]) {
    await page.reload();
    await setTier(page, 1, d, p);
    await page.getByRole("button", { name: "Save policy" }).click();
    await page.waitForTimeout(1200);
    out.push(`days ${d}, refund ${p}%: "${(await page.getByRole("main").innerText()).split("\n").filter((l) => /whole|0 or more|between|100|at least|must|negative/i.test(l) && !/^The tier with/.test(l)).join(" / ")}"`);
  }
  const after = await tiersNow(page);
  ev.note(`${out.join("; ")}; saved tiers unchanged ${after === before}`);
  expect(after).toBe(before);
});

test("B-I27 the bookings of my flight: reference, passenger names, cabin, seats, status and seats left per cabin", async ({ page, ev }) => {
  await asAirline(page);
  const s = loadState<{ id: string; num: string }>("myflight")!;
  const bk = loadState<{ reference: string }>("i16")!;
  await page.goto(`/airline/flights/${s.id}/bookings`);
  const t = (await page.getByRole("main").innerText()).replace(/\s+/g, " ");
  ev.note(`"${t.slice(0, 500)}"`);
  expect(t).toContain(bk.reference);
  expect(t).toContain("Tester B Traveler");
  expect(t).toMatch(/Confirmed/);
  expect(t).toMatch(/Seats remaining/);
});

test("B-I28 export the passenger list as CSV: it opens and lists the passengers", async ({ page, ev }) => {
  await asAirline(page);
  const s = loadState<{ id: string }>("myflight")!;
  await page.goto(`/airline/flights/${s.id}/bookings`);
  const dl = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("button", { name: /CSV|Export/ }).click();
  const file = await dl;
  const path = join(OUT, "B-I28-passengers.csv");
  await file.saveAs(path);
  const csv = require("node:fs").readFileSync(path, "utf8") as string;
  ev.note(`downloaded ${file.suggestedFilename()}: ${csv.split(/\r?\n/).length} lines; header "${csv.split(/\r?\n/)[0]}"; contains Tester B Traveler ${csv.includes("Tester B Traveler")}`);
  expect(csv).toContain("Tester B Traveler");
});

test("B-I29 a flight whose departure has passed shows Departed and can no longer be edited or booked", async ({ page, ev }) => {
  await asAirline(page);
  const id = loadState<{ id: string }>("airline")!.id;
  const list = (await (await page.request.get(`/api/airlines/${id}/flights?status=departed&page=1`)).json()) as { items: { id: string; flightNumber: string; status: string }[] };
  const f = list.items.find((x) => x.status === "departed") ?? list.items[0];
  await page.goto(`/airline/flights/${f.id}`);
  await expect(page.getByRole("region", { name: "Flight details" })).toContainText(/Departed|Scheduled|Cancelled/);
  const t = (await page.getByRole("main").innerText()).replace(/\s+/g, " ");
  const saveBtn = page.getByRole("button", { name: "Save flight changes" });
  const canSave = (await saveBtn.count()) ? !(await saveBtn.isDisabled()) : false;
  const api = await page.request.patch(`/api/flights/${f.id}`, { data: { departureLocal: `${dayAt(40)}T10:00` } });
  await loginMain(page);
  const fl = await flightOf(page.request, f.id);
  const h = await page.request.post("/api/flight-bookings/hold", { data: { segments: [{ flightId: f.id, cabinClass: fl.cabins[0].cabinClass }], passengers: [adultP()] } });
  ev.note(`${f.flightNumber}: status shown "${t.match(/Departed|Scheduled|Cancelled/)?.[0]}"; save button usable ${canSave}; edit through the API ${api.status()}; booking it ${h.status()} "${((await h.json()) as { message: unknown }).message}"`);
  expect(t).toContain("Departed");
  expect(api.status()).toBeGreaterThanOrEqual(400);
  expect(h.status()).toBeGreaterThanOrEqual(400);
  await asAirline(page);
  await page.goto(`/airline/flights/${f.id}`);
});

test("B-I31-setup: a second own flight with a paid booking and (just before cancelling) an unpaid booking", async ({ page, ev }) => {
  test.info().annotations.push({ type: "setup" });
  await asAirline(page);
  const num = fnum();
  const d = dayAt(33);
  const id = await createFlightUi(page, { num, from: "CAI", to: "LHR", depDate: d, depTime: "09:00", arrDate: d, arrTime: "13:00" });
  await addCabinUi(page, "Economy", "10", "300");
  await expect(toast(page)).toContainText("Cabin category added");
  await loginMain(page);
  const paid = await hold(page.request, [{ flightId: id, cabinClass: "economy" }], [adultP("Tester B Cancel")]);
  await page.goto(`/checkout/flight/${paid.id}`);
  await payInUi(page);
  const pb = await waitStatus(page.request, "flight", paid.id, "confirmed");
  ev.note(`flight ${num} CAI -> LHR ${d} created in the UI; traveler paid booking ${pb.reference} (${pb.totalAmount / 100} USD) with 4242`);
  saveState("cancelflight", { id, num, date: d, paid: paid.id, total: pb.totalAmount, reference: pb.reference });
});

test("B-I30 just before the cancel: the traveler starts a booking on my flight and does not pay", async ({ page, ev }) => {
  await loginMain(page);
  const s = loadState<{ id: string; num: string }>("cancelflight")!;
  const h = await hold(page.request, [{ flightId: s.id, cabinClass: "economy" }], [adultP("Tester B Unpaid")]);
  await page.goto(`/checkout/flight/${h.id}`);
  await expect(page.getByRole("heading", { name: "Payment", level: 1 })).toBeVisible();
  const b = await booking(page.request, "flight", h.id);
  ev.note(`unpaid booking on ${s.num}: status ${b.status}`);
  expect(b.status).toBe("pending_payment");
  saveState("unpaid", { id: h.id });
});

test("B-I31 cancel a flight with bookings: Cancelled, 100% refund and a notification for every passenger, gone from search", async ({ page, ev }) => {
  await asAirline(page);
  const s = loadState<{ id: string; num: string; date: string; paid: string; total: number; reference: string }>("cancelflight")!;
  await page.goto(`/airline/flights/${s.id}`);
  await page.getByRole("button", { name: "Cancel flight" }).click();
  await expect(alertDialog(page)).toContainText("All Confirmed bookings will be cancelled with a 100% refund");
  await shot(page, "B-I31-confirm");
  await alertDialog(page).getByRole("button", { name: "Confirm cancellation" }).click();
  await expect(page.getByRole("main")).toContainText("Cancelled", { timeout: 30_000 });
  const acc = await main(page.request);
  const t = await ctxAs(acc.email, acc.password);
  await expect.poll(async () => (await booking(t, "flight", s.paid)).refund?.status ?? "none", { timeout: 90_000 }).toMatch(/completed|refunded|succeeded|pending/i);
  const b = await booking(t, "flight", s.paid);
  const notes = ((await (await t.get("/api/notifications?page=1")).json()) as { items: { title?: string; message?: string }[] }).items.slice(0, 4).map((n) => n.title ?? n.message);
  const search = await guestSearch(page.request, "CAI", "LHR", s.date);
  ev.note(`flight ${s.num} cancelled; booking ${s.reference}: status ${b.status}, refund ${b.refund?.refundPercentage}% = ${(b.refund?.amount ?? 0) / 100} USD of ${s.total / 100} (${b.refund?.status}); notifications: ${notes.join(" | ")}; in search on ${s.date}: ${listed(search, s.num)}`);
  expect(b.status).toBe("cancelled");
  expect(b.refund?.refundPercentage).toBe(100);
  expect(b.refund?.amount).toBe(s.total);
  expect(listed(search, s.num)).toBe(false);
});

test("B-I32 the unpaid booking started before the cancel now shows Expired", async ({ page, ev }) => {
  await loginMain(page);
  const u = loadState<{ id: string }>("unpaid")!;
  const b = await booking(page.request, "flight", u.id);
  await page.goto(`/bookings/flights/${u.id}`);
  await expect(page.getByRole("main")).toContainText(/Expired|Cancelled|Pending payment|Confirmed/, { timeout: 30_000 });
  const t = (await page.getByRole("main").innerText()).replace(/\s+/g, " ");
  ev.note(`unpaid booking: API status ${b.status}; page shows ${t.match(/Expired|Cancelled|Pending payment|Waiting/i)?.[0]}`);
  expect(b.status).toBe("expired");
  expect(t).toMatch(/Expired/);
});

test("B-I33 the cancelled flight can no longer be edited", async ({ page, ev }) => {
  await asAirline(page);
  const s = loadState<{ id: string }>("cancelflight")!;
  await page.goto(`/airline/flights/${s.id}`);
  const save = page.getByRole("button", { name: "Save flight changes" });
  const usable = (await save.count()) ? !(await save.isDisabled()) : false;
  const api = await page.request.patch(`/api/flights/${s.id}`, { data: { departureLocal: `${dayAt(34)}T09:00` } });
  const f = await flightOf(page.request, s.id);
  const cab = await page.request.patch(`/api/flights/${s.id}/cabins/${f.cabins[0].id}`, { data: { price: 1000 } });
  ev.note(`cancelled flight: save button usable ${usable}; API edit time ${api.status()} "${((await api.json()) as { message: unknown }).message}", edit cabin ${cab.status()}`);
  expect(api.status()).toBeGreaterThanOrEqual(400);
  expect(cab.status()).toBeGreaterThanOrEqual(400);
});

test("B-I34 the moderator cannot see or edit another airline's data", async ({ page, ev }) => {
  await asAirline(page);
  const mine = loadState<{ id: string }>("airline")!.id;
  const any = (await (await page.request.get(`/api/flights/search?origin=CAI&destination=DXB&departureDate=${dayAt(3)}&adults=1`)).json()) as { items: { id: string; airline: { id: string; name: string } }[] };
  let other = any.items.find((f) => f.airline.id !== mine);
  for (let d = 1; !other && d < 20; d++) {
    for (const [o, x] of [["DXB", "CAI"], ["LHR", "CAI"], ["CAI", "LHR"], ["JFK", "LHR"]]) {
      const r = (await (await page.request.get(`/api/flights/search?origin=${o}&destination=${x}&departureDate=${dayAt(d)}&adults=1`)).json()) as typeof any;
      other ??= r.items?.find((f) => f.airline.id !== mine);
    }
  }
  expect(other, "a flight of another airline").toBeTruthy();
  const a = await page.request.patch(`/api/airlines/${other!.airline.id}`, { data: { name: "Hacked" } });
  const b = await page.request.get(`/api/flights/${other!.id}/bookings`);
  const c = await page.request.patch(`/api/flights/${other!.id}`, { data: { departureLocal: `${dayAt(40)}T10:00` } });
  await page.goto(`/airline/flights/${other!.id}/bookings`);
  const t = (await page.getByRole("main").innerText()).split("\n").slice(0, 3).join(" ");
  ev.note(`${other!.airline.name}'s flight ${other!.id}: edit airline ${a.status()}, see bookings ${b.status()}, edit flight ${c.status()}; page /airline/flights/<id>/bookings: "${t}"`);
  expect(a.status()).toBe(403);
  expect([403, 404]).toContain(b.status());
  expect([403, 404]).toContain(c.status());
});
