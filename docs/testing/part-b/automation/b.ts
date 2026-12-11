// Part B helpers: UI pickers, test image files, itinerary API shortcuts (for setup only; the checked step is done in
// the UI wherever the app offers it).
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { request as pwRequest, type APIRequestContext, type Page, type Locator } from "@playwright/test";
import { expect, apiLogin, demoPassword, register, type Account } from "./fixtures";

export const BASE = "http://localhost:3001";

// ---------- test images ----------
const FILES = join(__dirname, ".files");
mkdirSync(FILES, { recursive: true });
function crc32(buf: Buffer) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** A real w x h RGB PNG; `noise` makes it incompressible (for the > 5 MB file). */
function png(w: number, h: number, colour: [number, number, number], noise = false) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * (w * 3 + 1) + 1 + x * 3;
    raw[o] = noise ? (Math.random() * 256) | 0 : colour[0];
    raw[o + 1] = noise ? (Math.random() * 256) | 0 : colour[1];
    raw[o + 2] = noise ? (Math.random() * 256) | 0 : colour[2];
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: noise ? 0 : 6 })), chunk("IEND", Buffer.alloc(0))]);
}
function file(name: string, make: () => Buffer) {
  const p = join(FILES, name);
  if (!existsSync(p)) writeFileSync(p, make());
  return p;
}
const COLOURS: [number, number, number][] = [[230, 80, 60], [60, 140, 220], [70, 180, 90], [240, 190, 40], [150, 90, 200], [30, 30, 30]];
export const img = (i = 0) => file(`photo-${i + 1}.png`, () => png(160, 120, COLOURS[i % COLOURS.length]));
export const bigImg = () => file("too-big-6mb.png", () => png(1500, 1400, [0, 0, 0], true)); // ~6.3 MB
export const gifFile = () => file("not-allowed.gif", () => Buffer.from("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==", "base64"));
export const pdfFile = () => file("document.pdf", () => Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"));

// ---------- UI ----------
/** react-day-picker: open the picker (trigger), move months until the day is there, click it. */
export async function pickDate(page: Page, trigger: Locator, ymd: string) {
  await trigger.click();
  // only the calendar that is open now (another date field may keep its calendar in the page, hidden)
  const cal = page.locator('[role="dialog"]').filter({ has: page.getByRole("grid") }).last();
  await cal.getByRole("grid").first().waitFor();
  const [ty, tm] = ymd.split("-").map(Number);
  for (let i = 0; i < 30; i++) {
    const label = (await cal.getByRole("grid").first().getAttribute("aria-label")) ?? "";
    const shown = new Date(`1 ${label}`);
    const diff = ty * 12 + tm - (shown.getFullYear() * 12 + shown.getMonth() + 1);
    if (diff === 0 || Number.isNaN(diff)) break;
    await cal.getByRole("button", { name: diff > 0 ? /next month/i : /previous month/i }).first().click();
  }
  await cal.locator(`[data-day="${ymd}"]:not([data-outside="true"]) button`).first().click();
}
/** A Radix select (combobox) by its label, then the option. */
export async function choose(scope: Page | Locator, page: Page, label: string | RegExp, option: string | RegExp) {
  await scope.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).first().click();
}
export const toast = (page: Page, type: "success" | "error" = "success") => page.locator(`[data-sonner-toast][data-type=${type}]`).first();
export const dialog = (page: Page) => page.getByRole("dialog").last();
export const alertDialog = (page: Page) => page.getByRole("alertdialog").last();
/** Text of the field error under a form field (FormField renders it with id <name>-error or role=alert). */
export async function errorsIn(scope: Locator) {
  return (await scope.locator('[id$="-error"], [role="alert"], .text-error').allInnerTexts()).map((s) => s.trim()).filter(Boolean);
}

// ---------- accounts ----------
const STATE = join(__dirname, ".state");
export async function ctxAs(email: string, password: string): Promise<APIRequestContext> {
  const r = await pwRequest.newContext({ baseURL: BASE });
  await apiLogin(r, email, password);
  return r;
}
export const asTraveler1 = () => ctxAs("demo.traveler1@yallaway.local", demoPassword());
export const adminPassword = () => {
  const env = readFileSync(join(__dirname, "..", "..", "backend", ".env"), "utf8");
  return env.split(/\r?\n/).find((l) => l.startsWith("ADMIN_PASSWORD="))!.slice("ADMIN_PASSWORD=".length).trim();
};
export const ADMIN = "admin@travelplatform.local";
export const AIRLINE = "demo.airline@yallaway.local";
export const HOTEL = "demo.hotel.cairo@yallaway.local";
/** A second Tester B traveler ("other"), for content owned by someone else that may be reported, hidden or deleted. */
export async function other(request: APIRequestContext): Promise<Account> {
  const f = join(STATE, "other.json");
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8")) as Account;
  const a = await register(request, "other");
  writeFileSync(f, JSON.stringify(a));
  return a;
}
export function saveState(name: string, v: unknown) { writeFileSync(join(STATE, `${name}.json`), JSON.stringify(v)); }
export function loadState<T>(name: string): T | null {
  const f = join(STATE, `${name}.json`);
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as T) : null;
}

// ---------- itineraries (API) ----------
export type Day = { id: string; number: number; date: string; cityId: string; notes: string; activities: { id: string; name: string; images: { id: string }[] }[]; budgets: { id: string; category: string; amount: number; currency: string }[] };
export type Itin = { id: string; title: string; countryCodes: string[]; startDate: string; visibility: string; days: Day[]; transportCosts: { id: string }[]; cityGroups: { cityId: string; dayCount: number; dayNumbers: number[]; budgetSubtotal: Record<string, number>; startDate: string; endDate: string }[]; author?: { id: string; name: string }; clonedFrom?: unknown };
export async function newItin(r: APIRequestContext, title: string, start: string, cities: string[] = [], countries = ["EG", "AE"]): Promise<Itin> {
  const res = await r.post("/api/itineraries", { data: { title, countryCodes: countries, startDate: start } });
  expect(res.status(), `itinerary: ${await res.text()}`).toBe(201);
  const { id } = (await res.json()) as { id: string };
  for (const c of cities) expect((await r.post(`/api/itineraries/${id}/days`, { data: { cityId: c } })).status()).toBe(201);
  return getItin(r, id);
}
export async function getItin(r: APIRequestContext, id: string): Promise<Itin> {
  const res = await r.get(`/api/itineraries/${id}`);
  expect(res.status(), `get itinerary ${id}`).toBe(200);
  return (await res.json()) as Itin;
}
export const budgetSummary = async (r: APIRequestContext, id: string, currency?: string) =>
  (await (await r.get(`/api/itineraries/${id}/budget-summary${currency ? `?currency=${currency}` : ""}`)).json()) as Record<string, unknown>;
export async function publicSearch(r: APIRequestContext, keyword: string) {
  const res = await r.get(`/api/itineraries/public/search?keyword=${encodeURIComponent(keyword)}`);
  return ((await res.json()) as { items: { id: string; title: string }[] }).items;
}
