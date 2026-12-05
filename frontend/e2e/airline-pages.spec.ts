// The airline moderator's pages against the real backend as demo.airline (FLT-01, FLT-03, FLT-04, FLT-05, FLT-06,
// FLT-08, FLT-09, FLT-29): P-35 profile, P-37 create flight, P-38 manage flight (cabins, cancel), P-39 bookings + CSV,
// P-40 baggage policy, P-41 cancellation policy. Needs the demo data (npm run seed:demo: Demo Air, its flights, the
// paid DA201 booking). Tests that change data restore it (profile, policies) or use a flight they create and cancel.
// The deactivated-airline behaviour is not tested here.
import { readFile } from "node:fs/promises";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { loginAsDemo } from "./support/login";

const MODERATOR = "demo.airline@yallaway.local";

type Airline = {
  id: string;
  name: string;
  code: string;
  baggagePolicy: { extraBagPrice: number | null; maxExtraBagsPerPassenger: number };
  cancellationTiers: { daysBefore: number; refundPercentage: number }[];
};

async function airlineOf(page: Page): Promise<Airline> {
  await loginAsDemo(page, MODERATOR);
  const me = (await (await page.request.get("/api/auth/me")).json()) as { airlineId: string };
  return (await (await page.request.get(`/api/airlines/${me.airlineId}`)).json()) as Airline;
}

async function reload(page: Page, id: string): Promise<Airline> {
  return (await (await page.request.get(`/api/airlines/${id}`)).json()) as Airline;
}

/** A local date-time "YYYY-MM-DDTHH:mm" `days` from now (the flight form's format). */
function localIn(days: number, time: string): string {
  return `${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)}T${time}`;
}

/** A new CAI -> DXB flight 30 days ahead, created through the API (no cabins), for the page tests to work on. */
async function createFlight(request: APIRequestContext): Promise<{ id: string; flightNumber: string }> {
  const flightNumber = `DA${5000 + Math.floor(Math.random() * 4999)}`;
  const res = await request.post("/api/flights", {
    data: {
      flightNumber,
      departureAirport: "CAI",
      arrivalAirport: "DXB",
      departureLocal: localIn(30, "10:00"),
      arrivalLocal: localIn(30, "14:00"),
    },
  });
  expect(res.status(), "create flight").toBe(201);
  return { id: ((await res.json()) as { id: string }).id, flightNumber };
}

type CabinDetails = { cabinClass: string; price: number; seatsRemaining: number; freeBags: number; maxBagWeightKg: number };
async function details(request: APIRequestContext, id: string) {
  return (await (await request.get(`/api/flights/${id}`)).json()) as { status: string; cabins: CabinDetails[] };
}

// source: Excel FLT-01 "an airline moderator to edit their airline's profile (name, code, logo)"
test("P-35 shows the airline's name and code and saves a new name", async ({ page }) => {
  const airline = await airlineOf(page);
  await page.goto("/airline/profile");
  await expect(page.getByLabel("Airline name")).toHaveValue(airline.name);
  await expect(page.getByLabel("Airline code")).toHaveValue(airline.code);

  const renamed = `${airline.name} Edited`;
  try {
    await page.getByLabel("Airline name").fill(renamed);
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Airline profile saved")).toBeVisible();
    expect((await reload(page, airline.id)).name).toBe(renamed);
  } finally {
    await page.request.patch(`/api/airlines/${airline.id}`, { multipart: { name: airline.name } });
  }
  expect((await reload(page, airline.id)).name).toBe(airline.name);
});

// source: Excel FLT-01 code; the 2-3 letters or digits rule and its message are the form's own (not in source (Q0))
test("P-35 refuses an airline code that is not 2 or 3 letters or digits", async ({ page }) => {
  const airline = await airlineOf(page);
  await page.goto("/airline/profile");
  await page.getByLabel("Airline code").fill("A");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Enter an airline code with 2 or 3 letters or digits, for example MS.").first()).toBeVisible();
  expect((await reload(page, airline.id)).code).toBe(airline.code);
});

// source: Excel FLT-03 flight number, airports, departure and arrival date-times are required; messages not in source (Q0)
test("P-37 names what is missing when the empty form is sent, and a flight number that does not look like MS911", async ({ page }) => {
  await loginAsDemo(page, MODERATOR);
  await page.goto("/airline/flights/new");
  await page.getByLabel("Flight number").fill("bad");
  await page.getByRole("button", { name: "Create flight" }).click();
  await expect(page.getByText("The flight number must look like MS911.").first()).toBeVisible();
  await expect(page.getByText("Choose a departure airport.").first()).toBeVisible();
  await expect(page.getByText("Choose an arrival airport.").first()).toBeVisible();
  await expect(page.getByText("Choose the local departure date and time.").first()).toBeVisible();
  await expect(page.getByText("Choose the local arrival date and time.").first()).toBeVisible();
});

// source: Excel FLT-04 cabin categories with seat count, price, free baggage count and maximum weight; FLT-05 edit cabin prices
test("P-38 adds a cabin to a flight and then changes its price", async ({ page }) => {
  await loginAsDemo(page, MODERATOR);
  const flight = await createFlight(page.request);
  try {
    await page.goto(`/airline/flights/${flight.id}`);
    const add = page.getByRole("form", { name: "Add a cabin category" });
    await add.getByRole("combobox", { name: /Cabin category/ }).click();
    await page.getByRole("option", { name: "Economy", exact: true }).click();
    await add.getByLabel("Total seats").fill("100");
    await add.getByLabel(/^Price \(/).fill("250.00");
    await add.getByLabel("Free baggage count").fill("1");
    await add.getByLabel("Maximum weight per bag (kg)").fill("23");
    await add.getByRole("button", { name: "Add cabin" }).click();
    await expect(page.getByText("Cabin category added.")).toBeVisible();
    const economy = (await details(page.request, flight.id)).cabins.find((c) => c.cabinClass === "economy");
    expect(economy).toMatchObject({ price: 25000, seatsRemaining: 100, freeBags: 1, maxBagWeightKg: 23 });

    const card = page.getByRole("article", { name: "Economy", exact: true });
    await card.getByLabel(/^Price \(/).fill("300.00");
    await card.getByRole("button", { name: "Save cabin changes" }).click();
    await expect(page.getByText("Cabin details updated.")).toBeVisible();
    expect((await details(page.request, flight.id)).cabins.find((c) => c.cabinClass === "economy")?.price).toBe(30000);
  } finally {
    await page.request.post(`/api/flights/${flight.id}/cancel`);
  }
});

// source: Excel FLT-04 "from the fixed set ... each used at most once per flight ... seat count (whole number, >0), price (>0)"
test("P-38 names what is wrong when an empty cabin form is sent", async ({ page }) => {
  await loginAsDemo(page, MODERATOR);
  const flight = await createFlight(page.request);
  try {
    await page.goto(`/airline/flights/${flight.id}`);
    await page.getByRole("form", { name: "Add a cabin category" }).getByRole("button", { name: "Add cabin" }).click();
    await expect(page.getByText("Choose a cabin category.").first()).toBeVisible();
    expect((await details(page.request, flight.id)).cabins).toHaveLength(0);
  } finally {
    await page.request.post(`/api/flights/${flight.id}/cancel`);
  }
});

// source: Excel FLT-06 "cancel a Scheduled flight after confirmation. The flight becomes Cancelled"
test("P-38 cancels a flight only after the confirmation", async ({ page }) => {
  await loginAsDemo(page, MODERATOR);
  const flight = await createFlight(page.request);
  try {
    await page.goto(`/airline/flights/${flight.id}`);
    await page.getByRole("button", { name: "Cancel flight" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Keep flight" }).click();
    expect((await details(page.request, flight.id)).status).toBe("scheduled");

    await page.getByRole("button", { name: "Cancel flight" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm cancellation" }).click();
    await expect(page.getByText(/^Flight cancelled\. 0 confirmed booking\(s\) received a 100% refund; 0 pending hold\(s\) were released/)).toBeVisible();
    expect((await details(page.request, flight.id)).status).toBe("cancelled");
  } finally {
    await page.request.post(`/api/flights/${flight.id}/cancel`);
  }
});

// source: Excel FLT-29 "view, per flight, its bookings (reference, passenger names, cabin, seats and status), see seats
// remaining per category, and view or export the passenger list as CSV"
test("P-39 lists a flight's bookings with their seats remaining and exports the passenger CSV", async ({ page }) => {
  const airline = await airlineOf(page);
  const flights = (await (await page.request.get(`/api/airlines/${airline.id}/flights?page=1`)).json()) as { items: { id: string }[] };
  type Bookings = { items: { reference: string | null; passengerNames: string[] }[] };
  let flightId = "";
  let bookings: Bookings | undefined;
  for (const item of flights.items) {
    const data = (await (await page.request.get(`/api/flights/${item.id}/bookings`)).json()) as Bookings;
    if (data.items.length > 0) {
      flightId = item.id;
      bookings = data;
      break;
    }
  }
  expect(bookings, "Demo Air needs a flight with a booking (npm run seed:demo: DA201)").toBeDefined();
  const first = bookings!.items[0];

  await page.goto(`/airline/flights/${flightId}/bookings`);
  await expect(page.getByRole("heading", { name: "Seats remaining" })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: first.reference! });
  await expect(row).toContainText(first.passengerNames.join(", "));

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export passenger CSV" }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const csv = await readFile((await download.path())!, "utf8");
  expect(csv).toContain(first.reference!);
  for (const name of first.passengerNames) expect(csv).toContain(name);
});

// source: Excel FLT-08 "a price per extra bag (>0) and a maximum number of extra bags per passenger (>=0)"
test("P-40 saves the extra-bag price and a maximum of 0, and refuses a price of 0 and a negative maximum", async ({ page }) => {
  const airline = await airlineOf(page);
  const before = airline.baggagePolicy;
  expect(before.extraBagPrice, "Demo Air needs a baggage policy (npm run seed:demo)").not.toBeNull();
  await page.goto("/airline/baggage-policy");
  const price = page.getByLabel(/^Extra bag price \(/);
  const max = page.getByLabel("Maximum extra bags per passenger");
  try {
    await price.fill("0");
    await page.getByRole("button", { name: "Save baggage policy" }).click();
    await expect(page.getByText("Enter an amount above 0, with at most 2 decimals.").first()).toBeVisible();

    await price.fill("31.50");
    await max.fill("-1");
    await page.getByRole("button", { name: "Save baggage policy" }).click();
    await expect(page.getByText("Enter a whole number of extra bags, 0 or more.").first()).toBeVisible();

    await max.fill("0");
    await page.getByRole("button", { name: "Save baggage policy" }).click();
    await expect(page.getByText("Baggage policy saved")).toBeVisible();
    expect((await reload(page, airline.id)).baggagePolicy).toMatchObject({ extraBagPrice: 3150, maxExtraBagsPerPassenger: 0 });
  } finally {
    await page.request.put(`/api/airlines/${airline.id}/baggage-policy`, {
      data: { extraBagPrice: before.extraBagPrice, maxExtraBagsPerPassenger: before.maxExtraBagsPerPassenger },
    });
  }
});

// source: Excel FLT-09 "cancellation tiers, each with a unique days-before-departure threshold (integer >=0) and a refund
// percentage (0-100%)"
test("P-41 saves a new tier and refuses a tier with no days", async ({ page }) => {
  const airline = await airlineOf(page);
  const before = airline.cancellationTiers;
  const next = before.length;
  await page.goto("/airline/cancellation-policy");
  try {
    await page.getByRole("button", { name: "Add tier" }).click();
    await page.getByRole("button", { name: "Save policy" }).click();
    await expect(page.getByText("Days must be a whole number, 0 or more.")).toBeVisible();

    await page.locator(`#tier-${next}-days`).fill("1234");
    await page.locator(`#tier-${next}-pct`).fill("12");
    await page.getByRole("button", { name: "Save policy" }).click();
    await expect(page.getByText("Cancellation policy saved")).toBeVisible();
    const after = (await reload(page, airline.id)).cancellationTiers;
    expect(after).toContainEqual({ daysBefore: 1234, refundPercentage: 12 });
    expect(after).toHaveLength(before.length + 1);
  } finally {
    await page.request.put(`/api/airlines/${airline.id}/cancellation-policy`, { data: { tiers: before } });
  }
});
