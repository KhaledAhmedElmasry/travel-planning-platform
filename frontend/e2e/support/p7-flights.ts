// Phase 7 flights helpers: sessions, own fixture flights (created as demo.airline and cancelled afterwards),
// and the demo-flight lookup. Fixture routes use airports without summer time (RUH +3, DXB +4, HND +9) so the
// local arrival time can be computed exactly. Everything created here is cancelled by cancelFlights().
import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { loginAsAdmin, loginAsDemo } from "./login";
import { inBatches } from "./batches";

export const TRAVELER = "demo.traveler3@yallaway.local";
export const AIRLINE_MOD = "demo.airline@yallaway.local";
export const CABIN_CLASSES = ["economy", "premium_economy", "business", "first"];

export const isoDay = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

let counter = 0;
/** A day offset (40+) that differs per worker and per call, so two fixtures of one run never share a date. */
export function fixtureDay(): number {
  const worker = Number(process.env.TEST_PARALLEL_INDEX ?? 0);
  counter += 1;
  return 40 + worker * 12 + (counter % 12);
}

export type Session = { context: BrowserContext; page: Page; request: APIRequestContext };

/** A separate logged-in browser context: "admin" or a demo account email. */
export async function sessionAs(browser: Browser, baseURL: string | undefined, who: string): Promise<Session> {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  if (who === "admin") await loginAsAdmin(page);
  else await loginAsDemo(page, who);
  return { context, page, request: context.request };
}

const OFFSET: Record<string, number> = { RUH: 3, DXB: 4, HND: 9 };
const pad = (n: number) => String(n).padStart(2, "0");

/** Local arrival "YYYY-MM-DDTHH:mm" for a local departure and a duration in minutes (fixed-offset airports only). */
export function arrivalLocal(from: string, to: string, departureLocal: string, durationMin: number): string {
  const [d, t] = departureLocal.split("T");
  const [y, mo, da] = d.split("-").map(Number);
  const [h, mi] = t.split(":").map(Number);
  const ms = Date.UTC(y, mo - 1, da, h, mi) + (OFFSET[to] - OFFSET[from]) * 3_600_000 + durationMin * 60_000;
  const x = new Date(ms);
  return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}T${pad(x.getUTCHours())}:${pad(x.getUTCMinutes())}`;
}

export type CabinSpec = { cabinClass: string; seats: number; price: number; freeBags?: number; maxBagWeightKg?: number };
export type MadeFlight = { id: string; flightNumber: string; date: string; departureLocal: string; request: APIRequestContext };

/** POST /api/flights + cabins as the airline moderator `request` (FLT-03, FLT-04). Retries a taken flight number. */
export async function createFlight(
  request: APIRequestContext,
  o: { from: string; to: string; dayOffset: number; time: string; durationMin: number; cabins: CabinSpec[]; departureLocal?: string },
): Promise<MadeFlight> {
  const date = isoDay(o.dayOffset);
  const departureLocal = o.departureLocal ?? `${date}T${o.time}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    const flightNumber = `DA${1000 + Math.floor(Math.random() * 8999)}`;
    const res = await request.post("/api/flights", {
      data: {
        flightNumber,
        departureAirport: o.from,
        arrivalAirport: o.to,
        departureLocal,
        arrivalLocal: arrivalLocal(o.from, o.to, departureLocal, o.durationMin),
      },
    });
    if (res.status() === 409) continue;
    expect(res.status(), `create flight ${flightNumber}`).toBe(201);
    const { id } = (await res.json()) as { id: string };
    for (const c of o.cabins) {
      const cabin = await request.post(`/api/flights/${id}/cabins`, {
        data: { freeBags: 1, maxBagWeightKg: 23, ...c },
      });
      expect(cabin.status(), `cabin ${c.cabinClass}`).toBe(201);
    }
    return { id, flightNumber, date, departureLocal, request };
  }
  throw new Error("No free flight number after 5 tries");
}

/** Many flights, a few requests at a time. */
export function createFlights(request: APIRequestContext, specs: Parameters<typeof createFlight>[1][]) {
  return inBatches(specs, 4, (s) => createFlight(request, s));
}

/** Cleanup: cancels the fixture flights (FLT-06; also expires their holds). Never throws. */
export async function cancelFlights(request: APIRequestContext, flights: { id: string }[]): Promise<void> {
  await inBatches(flights, 4, (f) => request.post(`/api/flights/${f.id}/cancel`).catch(() => undefined));
}

type SearchPage = { items: { id: string; flightNumber: string; cabins: { cabinClass: string; price: number; availableSeats: number }[] }[]; page: number; pageSize: number; total: number; totalPages: number; currency: string };
export async function searchApi(request: APIRequestContext, query: string): Promise<SearchPage> {
  const res = await request.get(`/api/flights/search?${query}`);
  expect(res.status(), `search ${query}`).toBe(200);
  return (await res.json()) as SearchPage;
}

/** The first local date from `from` day to day 60 with a flight origin -> destination (demo flights). */
export async function dateWithFlight(request: APIRequestContext, origin: string, destination: string, afterDate?: string): Promise<string> {
  const start = afterDate ? new Date(`${afterDate}T00:00:00Z`) : new Date();
  for (let day = 1; day <= 60; day++) {
    const date = new Date(start.getTime() + day * 86_400_000).toISOString().slice(0, 10);
    const res = await request.get(`/api/flights/search?origin=${origin}&destination=${destination}&departureDate=${date}`);
    if (res.ok() && ((await res.json()) as { total: number }).total > 0) return date;
  }
  throw new Error(`No ${origin} -> ${destination} flight in the next 60 days: run npm run seed:demo`);
}

export type Details = {
  id: string;
  flightNumber: string;
  airline: { id: string; name: string };
  status: string;
  bookable: boolean;
  bookableReason: string | null;
  departureLocal: string;
  departureAt: string;
  arrivalAt: string;
  durationMinutes: number;
  currency: string;
  cabins: { cabinClass: string; price: number; seatsRemaining: number; soldOut: boolean; freeBags: number; maxBagWeightKg: number }[];
  extraBaggage: { extraBagPrice: number; maxExtraBagsPerPassenger: number };
  cancellationPolicy: { tiers: { daysBefore: number; refundPercentage: number; description: string }[] };
};
export async function detailsApi(request: APIRequestContext, id: string): Promise<Details> {
  const res = await request.get(`/api/flights/${id}`);
  expect(res.status(), `details ${id}`).toBe(200);
  return (await res.json()) as Details;
}

/** A demo CAI -> DXB flight (id, details) from day 1..60 with an open economy cabin of >= 2 seats. */
export async function demoDetails(request: APIRequestContext): Promise<Details> {
  const date = await dateWithFlight(request, "CAI", "DXB");
  const found = await searchApi(request, `origin=CAI&destination=DXB&departureDate=${date}`);
  return detailsApi(request, found.items[0].id);
}

export const bookUrl = (id: string, cabin: string, extra = "") => `/flights/${id}/book?cabinClass=${cabin}${extra}`;

/** Passenger date of birth that matches the type on the given departure date (YYYY-MM-DD). */
export function dobFor(type: "adult" | "child" | "infant", departureDate: string): string {
  const y = Number(departureDate.slice(0, 4));
  return type === "adult" ? "1990-01-01" : type === "child" ? `${y - 8}-01-01` : `${y - 1}-01-01`;
}

/** Fills the passenger card "Adult 1" etc. */
export async function fillPassenger(page: Page, group: string, name: string, dob: string, passport = "A1234567"): Promise<void> {
  const card = page.getByRole("group", { name: group, exact: true });
  await card.getByLabel(/Full name/).fill(name);
  await card.getByLabel(/Date of birth/).fill(dob);
  await card.getByLabel(/Passport or ID number/).fill(passport);
}

/** Picks an airport in the search form's From / To select. */
export async function pickAirport(page: Page, label: "From" | "To", iata: string): Promise<void> {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: new RegExp(`^${iata} `) }).click();
}

export const resultsOf = (page: Page) => page.getByRole("region", { name: "Search results" });
export const priceText = (cents: number) => (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 });

/** The app's duration format (GEN-17): 215 -> "3h 35m", 180 -> "3h", 45 -> "45m". */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export type Passenger = { type: string; fullName: string; dateOfBirth: string; passportNumber: string };
/** A real hold through the API as the logged-in request; returns the response. */
export function holdApi(request: APIRequestContext, segments: { flightId: string; cabinClass: string }[], passengers: Passenger[]) {
  return request.post("/api/flight-bookings/hold", { data: { segments, passengers } });
}
export const adult = (name = "Mona Hassan"): Passenger => ({ type: "adult", fullName: name, dateOfBirth: "1990-01-01", passportNumber: "A1234567" });
