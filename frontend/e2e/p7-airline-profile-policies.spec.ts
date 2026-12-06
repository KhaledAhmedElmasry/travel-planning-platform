// Phase 7 browser pass, area airline: overview links, profile, baggage policy, cancellation policy (AL-02 .. AL-09).
// Sources: Excel FLT-01, FLT-08, FLT-09, GEN-02, GEN-03, GEN-08, GEN-14 (quoted in .claude/notes/full-audit/01a-mandatory-1.md
// and 01a-mandatory-2.md). Everything that CHANGES data uses the worker's OWN airline and moderator (support/p7-airline.ts),
// never Demo Air; every Playwright project (desktop, mobile) has its own workers, so each gets its own airline and they never
// meet. Demo Air is only read. Values the sources do not give are labelled "not in source (Q0)".
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { cancelFlights, createFlight, fixtureDay, priceText, sessionAs } from "./support/p7-flights";
import { DEMO_AIR_MOD, PNG_1X1, bigPng, loginOwn, sharedAirline } from "./support/p7-airline";

type Tier = { daysBefore: number; refundPercentage: number };
type AirlineJson = {
  id: string;
  name: string;
  code: string;
  logoUrl: string | null;
  baggagePolicy: { extraBagPrice: number | null; maxExtraBagsPerPassenger: number };
  cancellationTiers: Tier[];
};
const airlineApi = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/airlines/${id}`)).json()) as AirlineJson;
const alert = (page: Page) => page.getByRole("main").getByRole("alert");
const ECON = [{ cabinClass: "economy", seats: 5, price: 20000 }];

// source: GEN-14 (navigation/IA: every page reachable, none a dead end); ACC-04 role home. Each link of the overview and of
// the sidebar (the menu sheet on a phone) is clicked and must open the page it names (heading), never the not-found page.
test("AL-02 every card, quick action and sidebar link of the airline overview opens its page", async ({ page, isMobile, browser, baseURL }) => {
  test.setTimeout(180_000);
  // The worker's own airline with one own flight: /airline loads every Scheduled flight of the airline (all pages, for the
  // "Seats left" card), and Demo Air keeps gaining flights from other specs, so its overview got slower on every run.
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const flight = await createFlight(page.request, { from: "RUH", to: "DXB", dayOffset: fixtureDay(), time: "11:00", durationMin: 150, cabins: ECON });
  try {
    const sidebar = [
      ["Overview", "/airline", "Airline overview"],
      ["My airline", "/airline/profile", "My airline"],
      ["Flights", "/airline/flights", "Flights"],
      ["Baggage policy", "/airline/baggage-policy", "Baggage policy"],
      ["Cancellation policy", "/airline/cancellation-policy", "Cancellation policy"],
    ] as const;
    for (const [label, href, title] of sidebar) {
      await page.goto("/airline", { waitUntil: "domcontentloaded" });
      if (isMobile) await page.getByRole("button", { name: "Open menu" }).click();
      const nav = page.getByRole("navigation", { name: isMobile ? "Main" : "Dashboard" });
      await nav.getByRole("link", { name: label, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${href}$`));
      await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
    }
    const cards = [
      [/Scheduled flights/, "/airline/flights", "Flights"],
      ["See all", "/airline/flights", "Flights"],
      ["Create flight", "/airline/flights/new", "Create flight"],
      ["Baggage policy", "/airline/baggage-policy", "Baggage policy"],
      ["Cancellation policy", "/airline/cancellation-policy", "Cancellation policy"],
    ] as const;
    for (const [name, href, title] of cards) {
      await page.goto("/airline");
      await page.getByRole("main").getByRole("link", { name }).first().click();
      await expect(page).toHaveURL(new RegExp(`${href}$`));
      await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
    }
    await page.goto("/airline");
    await page.getByRole("main").getByRole("region", { name: "Upcoming flights" }).getByRole("list").getByRole("link").first().click();
    await expect(page).toHaveURL(/\/airline\/flights\/[0-9a-f]{24}$/);
    await expect(page.getByRole("heading", { level: 1, name: /^Flight [A-Z0-9]+$/ })).toBeVisible();
  } finally {
    await cancelFlights(page.request, [flight]);
  }
});

// source: Excel FLT-01 "an airline moderator to edit their airline's profile (name, code, logo)"; GEN-08 1 logo per airline.
// The new code is random (2 or 3 letters or digits, the form's own rule: not in source (Q0)).
test("AL-03 the moderator saves a new name, code and logo; a reload keeps them and the logo is served by URL", async ({ page, browser, baseURL }) => {
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const name = `${a.name} edited`;
  const code = `Q${Math.random().toString(36).slice(2, 4).toUpperCase()}`;
  await page.goto("/airline/profile");
  await expect(page.getByLabel("Airline name")).toHaveValue(a.name);
  await page.getByLabel("Airline name").fill(name);
  await page.getByLabel("Airline code").fill(code);
  await page.locator('input[type="file"]').setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG_1X1 });
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Airline profile saved")).toBeVisible();
  const saved = await airlineApi(page.request, a.airlineId);
  expect(saved).toMatchObject({ name, code });
  expect(saved.logoUrl, "a logo URL").toMatch(/^\/uploads\/airlines\/.+\.png$/);
  const logo = await page.request.get(saved.logoUrl!);
  expect(logo.status()).toBe(200);
  expect(logo.headers()["content-type"]).toContain("image/png");

  await page.reload();
  await expect(page.getByLabel("Airline name")).toHaveValue(name);
  await expect(page.getByLabel("Airline code")).toHaveValue(code);
  await expect(page.getByText("Current logo", { exact: true })).toBeVisible();
  a.name = name;
  a.code = code;
});

// source: Excel FLT-01 (name, code), GEN-02 field-level messages, GEN-08 "up to ... 1 logo per airline. Uploads outside these
// limits are rejected with an error" (JPG or PNG, 5 MB). Duplicate code: the sources do not say codes are unique (01a-1 FLT-01
// item 8 UNSPECIFIED): the rule and its message are the backend's own, not in source (Q0).
test("AL-04 an empty name, a code another airline uses, a 6 MB logo and a GIF logo are refused; a second logo replaces the first", async ({ page, browser, baseURL }) => {
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const demo = await sessionAs(browser, baseURL, DEMO_AIR_MOD);
  const demoMe = (await (await demo.request.get("/api/auth/me")).json()) as { airlineId: string };
  const demoCode = (await airlineApi(demo.request, demoMe.airlineId)).code;
  await demo.context.close();
  const before = await airlineApi(page.request, a.airlineId);

  await page.goto("/airline/profile");
  await page.getByLabel("Airline name").fill("");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Enter the airline name.").first()).toBeVisible();
  await page.getByRole("button", { name: "Discard changes" }).click();

  await page.getByLabel("Airline code").fill(demoCode);
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Another airline already uses this code.").first()).toBeVisible();
  await page.getByRole("button", { name: "Discard changes" }).click();

  await page.locator('input[type="file"]').setInputFiles({ name: "big.png", mimeType: "image/png", buffer: bigPng(6) });
  await expect(alert(page)).toContainText("big.png: larger than 5 MB.");
  await page.locator('input[type="file"]').setInputFiles({ name: "logo.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") });
  await expect(alert(page)).toContainText("logo.gif: only JPG or PNG images are allowed.");

  // the same rules at the API: nothing is saved
  const tooBig = await page.request.patch(`/api/airlines/${a.airlineId}`, { multipart: { logo: { name: "big.png", mimeType: "image/png", buffer: bigPng(6) } } });
  expect(tooBig.status(), "6 MB logo").toBe(400);
  const gif = await page.request.patch(`/api/airlines/${a.airlineId}`, { multipart: { logo: { name: "logo.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") } } });
  expect(gif.status(), "GIF logo").toBe(400);
  expect(await airlineApi(page.request, a.airlineId)).toMatchObject({ name: before.name, code: before.code, logoUrl: before.logoUrl });

  // exactly one logo: with one chosen the add button is gone; saving a second logo replaces the first (the old file is gone)
  await page.reload();
  // a file chosen before the page is hydrated is lost (the snapshot showed "0 of 1"): retry until the counter shows it
  await expect(async () => {
    await page.locator('input[type="file"]').setInputFiles({ name: "one.png", mimeType: "image/png", buffer: PNG_1X1 });
    await expect(page.getByText("1 of 1 · JPG or PNG, up to 5 MB each")).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Add logo" })).toHaveCount(0);
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Airline profile saved")).toBeVisible();
  const first = (await airlineApi(page.request, a.airlineId)).logoUrl!;
  await page.reload();
  await expect(async () => {
    await page.locator('input[type="file"]').setInputFiles({ name: "two.png", mimeType: "image/png", buffer: PNG_1X1 });
    await expect(page.getByText("1 of 1 · JPG or PNG, up to 5 MB each")).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Airline profile saved")).toBeVisible();
  const second = (await airlineApi(page.request, a.airlineId)).logoUrl!;
  expect(second).not.toBe(first);
  expect((await page.request.get(first)).status(), "the replaced logo file").toBe(404);
  expect((await page.request.get(second)).status()).toBe(200);
});

// source: Excel FLT-08 "a price per extra bag (>0) and a maximum number of extra bags per passenger (>=0)"; FLT-17/FL-16 the
// policy is shown on the flight details page. The price is stored in integer cents (PAY-04).
test("AL-05 the moderator saves an extra-bag price and a maximum (0 allowed); the flight details page shows them", async ({ page, browser, baseURL }) => {
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const flight = await createFlight(page.request, { from: "RUH", to: "DXB", dayOffset: fixtureDay(), time: "10:00", durationMin: 150, cabins: ECON });
  try {
    await page.goto("/airline/baggage-policy");
    await page.getByLabel(/^Extra bag price \(/).fill("12.50");
    await page.getByLabel("Maximum extra bags per passenger").fill("3");
    await page.getByRole("button", { name: "Save baggage policy" }).click();
    await expect(page.getByText("Baggage policy saved")).toBeVisible();
    expect((await airlineApi(page.request, a.airlineId)).baggagePolicy).toMatchObject({ extraBagPrice: 1250, maxExtraBagsPerPassenger: 3 });
    await page.goto(`/flights/${flight.id}`);
    await expect(page.getByText(new RegExp(`${priceText(1250)}.*per extra bag, up to 3 per passenger`))).toBeVisible();

    await page.goto("/airline/baggage-policy");
    await page.getByLabel("Maximum extra bags per passenger").fill("0");
    await page.getByRole("button", { name: "Save baggage policy" }).click();
    await expect(page.getByText("Baggage policy saved")).toBeVisible();
    expect((await airlineApi(page.request, a.airlineId)).baggagePolicy).toMatchObject({ extraBagPrice: 1250, maxExtraBagsPerPassenger: 0 });
  } finally {
    await cancelFlights(page.request, [flight]);
  }
});

// source: Excel FLT-08 "price per extra bag (>0) ... maximum number of extra bags per passenger (>=0)"; GEN-02 field-level
// messages. Whole-number rules: "whether max must be a whole number" is UNSPECIFIED in 01a-1 FLT-08: the form's own, not in source (Q0).
test("AL-06 a price of 0 or -1 and a maximum of -1 or 1.5 show field errors and the API refuses them (400)", async ({ page, browser, baseURL }) => {
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  expect((await page.request.put(`/api/airlines/${a.airlineId}/baggage-policy`, { data: { extraBagPrice: 2000, maxExtraBagsPerPassenger: 2 } })).status()).toBe(200);
  await page.goto("/airline/baggage-policy");
  const price = page.getByLabel(/^Extra bag price \(/);
  const max = page.getByLabel("Maximum extra bags per passenger");
  for (const bad of ["0", "-1"]) {
    await price.fill(bad);
    await max.fill("2");
    await page.getByRole("button", { name: "Save baggage policy" }).click();
    await expect(page.getByText("Enter an amount above 0, with at most 2 decimals.").first()).toBeVisible();
  }
  await price.fill("20.00");
  for (const bad of ["-1", "1.5"]) {
    await max.fill(bad);
    await page.getByRole("button", { name: "Save baggage policy" }).click();
    await expect(page.getByText("Enter a whole number of extra bags, 0 or more.").first()).toBeVisible();
  }
  for (const data of [
    { extraBagPrice: 0, maxExtraBagsPerPassenger: 2 },
    { extraBagPrice: -1, maxExtraBagsPerPassenger: 2 },
    { extraBagPrice: 1250.5, maxExtraBagsPerPassenger: 2 },
    { extraBagPrice: 2000, maxExtraBagsPerPassenger: -1 },
    { extraBagPrice: 2000, maxExtraBagsPerPassenger: 1.5 },
  ]) {
    expect((await page.request.put(`/api/airlines/${a.airlineId}/baggage-policy`, { data })).status(), JSON.stringify(data)).toBe(400);
  }
  expect((await airlineApi(page.request, a.airlineId)).baggagePolicy).toMatchObject({ extraBagPrice: 2000, maxExtraBagsPerPassenger: 2 });
});

// source: Excel FLT-09 "cancellation tiers, each with a unique days-before-departure threshold (integer >=0) and a refund
// percentage (0-100%) ... the tier with the highest threshold not exceeding the days remaining; if no tier applies, the refund
// is 0%". The sort order (highest threshold first) is not in source (Q0).
test("AL-07 three tiers (7 days 100%, 2 days 50%, 0 days 0%) are saved, listed highest first, with the refund rule stated", async ({ page, browser, baseURL }) => {
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  expect((await page.request.put(`/api/airlines/${a.airlineId}/cancellation-policy`, { data: { tiers: [] } })).status()).toBe(200);
  await page.goto("/airline/cancellation-policy");
  await expect(page.getByText("No tiers yet: every cancellation would get 0%.")).toBeVisible();
  await expect(page.getByText(/The tier with the highest number of days that is still within the days left before departure applies\./)).toBeVisible();
  await expect(page.getByText(/With no matching tier, the refund is 0%\./)).toBeVisible();
  const rows: [string, string][] = [["2", "50"], ["0", "0"], ["7", "100"]];
  for (const [i, [days, pct]] of rows.entries()) {
    await page.getByRole("button", { name: "Add tier" }).click();
    await page.locator(`#tier-${i}-days`).fill(days);
    await page.locator(`#tier-${i}-pct`).fill(pct);
  }
  await page.getByRole("button", { name: "Save policy" }).click();
  await expect(page.getByText("Cancellation policy saved")).toBeVisible();
  expect((await airlineApi(page.request, a.airlineId)).cancellationTiers).toEqual([
    { daysBefore: 7, refundPercentage: 100 },
    { daysBefore: 2, refundPercentage: 50 },
    { daysBefore: 0, refundPercentage: 0 },
  ]);
  await page.reload();
  const days = page.locator('input[id$="-days"]');
  await expect(days).toHaveCount(3);
  for (const [i, v] of ["7", "2", "0"].entries()) await expect(days.nth(i)).toHaveValue(v);
});

// source: Excel FLT-09 scenarios: duplicate threshold, negative or non-integer threshold, percentage <0 or >100 rejected;
// "no tier applies" -> 0%. The messages are the form's / backend's own (not in source (Q0)).
test("AL-08 a duplicate threshold, 101%, -1%, negative or fractional days are refused on screen and by the API (400)", async ({ page, browser, baseURL }) => {
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const only: Tier[] = [{ daysBefore: 7, refundPercentage: 100 }];
  expect((await page.request.put(`/api/airlines/${a.airlineId}/cancellation-policy`, { data: { tiers: only } })).status()).toBe(200);
  await page.goto("/airline/cancellation-policy");
  await page.getByRole("button", { name: "Add tier" }).click();
  const days = page.locator("#tier-1-days");
  const pct = page.locator("#tier-1-pct");
  const save = page.getByRole("button", { name: "Save policy" });

  await days.fill("7");
  await pct.fill("50");
  await save.click();
  await expect(page.getByText("Another tier already uses 7 days.")).toBeVisible();
  await days.fill("3");
  for (const bad of ["101", "-1"]) {
    await pct.fill(bad);
    await save.click();
    await expect(page.getByText("Refund must be a whole number from 0 to 100%.")).toBeVisible();
  }
  await pct.fill("50");
  for (const bad of ["-1", "1.5"]) {
    await days.fill(bad);
    await save.click();
    await expect(page.getByText("Days must be a whole number, 0 or more.")).toBeVisible();
  }
  for (const tiers of [
    [{ daysBefore: 7, refundPercentage: 100 }, { daysBefore: 7, refundPercentage: 50 }],
    [{ daysBefore: 3, refundPercentage: 101 }],
    [{ daysBefore: 3, refundPercentage: -1 }],
    [{ daysBefore: -1, refundPercentage: 50 }],
    [{ daysBefore: 1.5, refundPercentage: 50 }],
  ]) {
    expect((await page.request.put(`/api/airlines/${a.airlineId}/cancellation-policy`, { data: { tiers } })).status(), JSON.stringify(tiers)).toBe(400);
  }
  expect((await airlineApi(page.request, a.airlineId)).cancellationTiers).toEqual(only);
  // 0 and 100 are the accepted limits
  expect((await page.request.put(`/api/airlines/${a.airlineId}/cancellation-policy`, { data: { tiers: [{ daysBefore: 0, refundPercentage: 0 }, { daysBefore: 1, refundPercentage: 100 }] } })).status()).toBe(200);
});

// source: Excel FLT-09 (tiers replace the list; a tier can be removed). Removing a row only changes the form until
// "Save policy"; Discard changes brings it back.
test("AL-09 a removed tier is gone after Save policy and back after Discard changes", async ({ page, browser, baseURL }) => {
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  expect((await page.request.put(`/api/airlines/${a.airlineId}/cancellation-policy`, { data: { tiers: [{ daysBefore: 7, refundPercentage: 100 }, { daysBefore: 2, refundPercentage: 50 }] } })).status()).toBe(200);
  await page.goto("/airline/cancellation-policy");
  await expect(page.locator('input[id$="-days"]')).toHaveCount(2);
  await page.getByRole("button", { name: "Remove tier 7 days" }).click();
  await expect(page.locator('input[id$="-days"]')).toHaveCount(1);
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(page.locator('input[id$="-days"]')).toHaveCount(2);
  await page.getByRole("button", { name: "Remove tier 7 days" }).click();
  await page.getByRole("button", { name: "Save policy" }).click();
  await expect(page.getByText("Cancellation policy saved")).toBeVisible();
  expect((await airlineApi(page.request, a.airlineId)).cancellationTiers).toEqual([{ daysBefore: 2, refundPercentage: 50 }]);
});

// source: Excel GEN-03 "ask for confirmation before destructive actions (delete, cancel)"; Khaled 2026-12-05 popup: removing an
// unsaved tier row is not a destructive action (GEN-03): it is a draft edit, Save policy is the real change and Discard changes
// undoes it. So: Remove asks nothing, Discard restores the tier, and nothing is saved until Save policy.
test("AL-09 removing a tier is a draft edit: Discard changes restores it and nothing is saved until Save policy", async ({ page, browser, baseURL }) => {
  const a = await sharedAirline(browser, baseURL);
  await loginOwn(page.request, a);
  const tiers = [{ daysBefore: 7, refundPercentage: 100 }, { daysBefore: 2, refundPercentage: 50 }];
  expect((await page.request.put(`/api/airlines/${a.airlineId}/cancellation-policy`, { data: { tiers } })).status()).toBe(200);
  await page.goto("/airline/cancellation-policy");
  await page.getByRole("button", { name: "Remove tier 7 days" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.locator('input[id$="-days"]')).toHaveCount(1);
  expect((await airlineApi(page.request, a.airlineId)).cancellationTiers, "nothing saved before Save policy").toEqual(tiers);
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(page.locator('input[id$="-days"]')).toHaveCount(2);
  expect((await airlineApi(page.request, a.airlineId)).cancellationTiers).toEqual(tiers);
});
