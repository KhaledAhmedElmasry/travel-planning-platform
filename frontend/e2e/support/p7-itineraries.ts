// Helpers for the Phase 7 itinerary e2e specs (p7-itineraries-*.spec.ts): own accounts, own itineraries made through the
// Swagger-documented endpoints, the date picker, selects and the budget rows of the editor. Every itinerary a spec makes
// belongs to an `audit.<tag>.<timestamp>@example.test` account and is deleted again (finally / afterAll).
import { expect, type APIRequestContext, type Locator, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { guestApi } from "./p7-hotels";
import { newTraveler } from "./p7-bookings";

type Playwright = PlaywrightWorkerArgs["playwright"];

export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
// A 1x1 JPEG (SOI + JFIF header ... EOI): the backend reads the real file type, not the extension (GEN-08)
export const JPG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  "base64",
);

/** "YYYY-MM-DD" of today + n days (UTC, like the other Phase 7 helpers). */
export const isoIn = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
/** "YYYY-MM-DD" + n days. */
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The app's day format (formatDay in src/lib/dates.ts): "Tue, 1 Jun 2027". */
export const shown = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
/** A money text as the app prints it ("USD 10.00", the space may be a no-break space). */
export const money = (currency: string, amount: number) => new RegExp(`${currency}\\s${amount.toFixed(2).replace(".", "\\.")}`);

export type Day = { id: string; number: number; date: string; cityId: string; notes: string; activities: Activity[]; budgets: Budget[] };
export type Activity = { id: string; name: string; description: string; time?: string; cost?: number; currency?: string; images: { id: string; url: string }[] };
export type Budget = { id: string; category: string; amount: number; currency: string; description: string };
export type Detail = {
  id: string;
  title: string;
  countryCodes: string[];
  startDate: string;
  visibility: "private" | "public";
  days: Day[];
  cityGroups: { cityId: string; dayCount: number; dayIds: string[]; startDate: string; endDate: string; budgetSubtotal?: Record<string, number> }[];
  transportCosts: { id: string; dayId: string; mode: string; fromCityId: string; toCityId: string; amount: number; currency: string }[];
  linkedBookings?: { id: string; bookingType: string; bookingId: string; dayId: string; description: string; status: string }[];
  originalItineraryId?: string | null;
};
export type Summary = {
  totalsByCategory: Record<string, Record<string, number>>;
  totalsByDay: { dayId: string; dayNumber: number; date: string; totals: Record<string, number> }[];
  intercityTransport: Record<string, number>;
  grandTotal: Record<string, number>;
  convertedTotal: { currency: string; rateDate: string; grandTotal: Record<string, number>; totalsByCityGroup?: { dayIds: string[]; totals: Record<string, number> }[] } | null;
  linkedBookings?: { total: Record<string, number> };
  grandTotalWithBookings?: Record<string, number>;
};

/** A new account (`audit.<tag>.<timestamp>@example.test`) logged in on `request` (ACC-01); returns the email. */
export const makeTraveler = (request: APIRequestContext, tag: string) => newTraveler(request, tag);

/** A second, separate API session logged in as a new account (the first session keeps its own cookies). */
export async function otherTraveler(pw: Playwright, baseURL: string, tag: string): Promise<APIRequestContext> {
  const api = await guestApi(pw, baseURL);
  await makeTraveler(api, tag);
  return api;
}

export const base = (info: { project: { use: { baseURL?: string } } }) => info.project.use.baseURL ?? "http://localhost:3001";

export type NewItinerary = { title?: string; countryCodes?: string[]; startDate?: string; cities?: string[]; visibility?: "private" | "public" };

/** POST /api/itineraries (+ one POST day per city, + PATCH visibility) as the logged-in `request`. */
export async function createItinerary(request: APIRequestContext, o: NewItinerary = {}): Promise<{ id: string; title: string; startDate: string; dayIds: string[] }> {
  const title = o.title ?? `P7 itinerary ${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const startDate = o.startDate ?? "2027-06-01";
  const created = await request.post("/api/itineraries", { data: { title, countryCodes: o.countryCodes ?? ["EG"], startDate } });
  expect(created.status(), "create itinerary").toBe(201);
  const { id } = (await created.json()) as { id: string };
  const dayIds: string[] = [];
  for (const cityId of o.cities ?? []) {
    const day = await request.post(`/api/itineraries/${id}/days`, { data: { cityId, notes: "" } });
    expect(day.status(), `add day ${cityId}`).toBe(201);
    dayIds.push(((await day.json()) as { id: string }).id);
  }
  if (o.visibility === "public") expect((await request.patch(`/api/itineraries/${id}`, { data: { visibility: "public" } })).status(), "make public").toBe(200);
  return { id, title, startDate, dayIds };
}

export async function getItinerary(request: APIRequestContext, id: string): Promise<Detail> {
  const res = await request.get(`/api/itineraries/${id}`);
  expect(res.status(), `GET itinerary ${id}`).toBe(200);
  return (await res.json()) as Detail;
}

export async function getSummary(request: APIRequestContext, id: string, currency?: string): Promise<Summary> {
  const res = await request.get(`/api/itineraries/${id}/budget-summary${currency ? `?currency=${currency}` : ""}`);
  expect(res.status(), "GET budget-summary").toBe(200);
  return (await res.json()) as Summary;
}

/** Adds a budget entry / activity as the logged-in owner and returns its id. */
export async function addBudget(request: APIRequestContext, itineraryId: string, dayId: string, category: string, amount: number, currency = "USD", description = ""): Promise<string> {
  const res = await request.post(`/api/itineraries/${itineraryId}/days/${dayId}/budgets`, { data: { category, amount, currency, description } });
  expect(res.status(), `add budget ${category}`).toBe(201);
  return ((await res.json()) as { id: string }).id;
}
export async function addActivity(request: APIRequestContext, itineraryId: string, dayId: string, data: Record<string, unknown>): Promise<string> {
  const res = await request.post(`/api/itineraries/${itineraryId}/days/${dayId}/activities`, { data: { description: "P7 activity.", ...data } });
  expect(res.status(), "add activity").toBe(201);
  return ((await res.json()) as { id: string }).id;
}

/** Deletes itineraries as their owner; never throws (cleanup). */
export async function removeAll(request: APIRequestContext, ids: string[]): Promise<void> {
  for (const id of ids) await request.delete(`/api/itineraries/${id}`).catch(() => undefined);
}

/** Every page of a public search, as the `request` session. */
export async function searchAll(request: APIRequestContext, query: string): Promise<{ id: string; title: string; numberOfDays: number }[]> {
  const found: { id: string; title: string; numberOfDays: number }[] = [];
  for (let page = 1; ; page++) {
    const res = await request.get(`/api/itineraries/public/search?${query}&page=${page}`);
    expect(res.status(), "GET public search").toBe(200);
    const body = (await res.json()) as { items: typeof found; totalPages: number };
    found.push(...body.items);
    if (page >= body.totalPages) return found;
  }
}

/** Opens the date picker with this accessible name and clicks `iso` (next-month button until the day shows). */
export async function pickDate(page: Page, name: string | RegExp, iso: string): Promise<void> {
  await page.getByRole("button", { name }).click();
  const cell = page.locator(`td[data-day="${iso}"] button`);
  for (let i = 0; i < 36 && !(await cell.isVisible()); i++) {
    const wanted = Date.parse(`${iso}T00:00:00Z`);
    const shownMonth = await page.locator('[role="grid"]').first().getAttribute("aria-label");
    const direction = shownMonth && Date.parse(`1 ${shownMonth}`) > wanted ? /previous month/i : /next month/i;
    await page.getByRole("button", { name: direction }).click();
  }
  await cell.click();
}

/** Opens the select / combobox with this name and chooses the option. */
export async function choose(scope: Page | Locator, combo: string | RegExp, option: string | RegExp): Promise<void> {
  await scope.getByRole("combobox", { name: combo }).click();
  const page = "page" in scope ? scope.page() : scope;
  await page.getByRole("option", { name: option }).click();
}

/** The card of "Day <n>" in the editor. */
export const dayCard = (page: Page, n: number) => page.locator('[data-slot="card"]').filter({ has: page.locator('[data-slot="card-title"]').getByText(`Day ${n}`, { exact: true }) });

/** The amounts cell of a budget summary row (`Food`, `Total`...) in the editor's budget aside; the first block is "as entered". */
export const totalOf = (page: Page, name: string) =>
  page.getByRole("complementary", { name: "Itinerary budget" }).locator("dt").filter({ hasText: new RegExp(`^${name}$`) }).first().locator("xpath=following-sibling::dd[1]");

/** The currency list as `{ code }` (GET /api/currencies, all pages). */
export async function currencyCodes(request: APIRequestContext): Promise<string[]> {
  const codes: string[] = [];
  for (let page = 1; ; page++) {
    const body = (await (await request.get(`/api/currencies?page=${page}`)).json()) as { items: { code: string }[]; totalPages: number };
    codes.push(...body.items.map((c) => c.code));
    if (page >= body.totalPages) return codes;
  }
}
