// Phase 7 airline-dashboard helpers: an own airline with its own moderator (so tests that change the profile or the
// policies never touch Demo Air), a fresh traveler session, a calendar pick for the flight form, and test images.
// Passwords are never written here: the moderator gets a random temporary password and a random new one.
import { randomBytes } from "node:crypto";
import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { demoPassword } from "./login";
import { loginAs } from "./p7-bookings";
import { sessionAs } from "./p7-flights";

export const DEMO_AIR_MOD = "demo.airline@yallaway.local";

/** A 1x1 PNG (real PNG bytes: the backend reads the file signature, GEN-08). */
export const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
/** A PNG signature followed by zeros: a PNG of `mb` MB (over the 5 MB limit of GEN-08 when mb > 5). */
export function bigPng(mb: number): Buffer {
  return Buffer.concat([PNG_1X1.subarray(0, 8), Buffer.alloc(Math.floor(mb * 1024 * 1024))]);
}

export type OwnAirline = { airlineId: string; moderatorId: string; name: string; code: string; email: string; password: string };

const rnd = (n: number) => randomBytes(n).toString("hex");

/** A new airline (admin, FLT-01) with a new airline moderator (ACC-13) whose temporary password is already changed. */
export async function makeAirline(browser: Browser, baseURL: string | undefined, tag: string): Promise<OwnAirline> {
  const admin = await sessionAs(browser, baseURL, "admin");
  try {
    const stamp = Date.now().toString(36);
    const name = `Audit Air ${tag} ${stamp}`;
    let airlineId = "";
    let code = "";
    for (let attempt = 0; attempt < 8 && !airlineId; attempt++) {
      code = `Q${rnd(2).toUpperCase().slice(0, 2)}`;
      const res = await admin.request.post("/api/airlines", { multipart: { name, code } });
      if (res.status() === 409) continue;
      expect(res.status(), "create airline").toBe(201);
      airlineId = ((await res.json()) as { id: string }).id;
    }
    expect(airlineId, "a free airline code").not.toBe("");
    const email = `audit.al.${tag}.${stamp}.${rnd(2)}@example.test`;
    const temp = `Tmp${rnd(4)}9`;
    const password = `Np${rnd(5)}9A`;
    const made = await admin.request.post("/api/admin/moderators", {
      data: { name: "Audit Airline Mod", email, role: "airline_moderator", providerId: airlineId, temporaryPassword: temp },
    });
    expect(made.status(), "create moderator").toBe(201);
    const moderatorId = ((await made.json()) as { id: string }).id;
    const mod = await browser.newContext({ baseURL });
    try {
      expect((await mod.request.post("/api/auth/login", { data: { email, password: temp } })).status()).toBe(200);
      expect((await mod.request.patch("/api/auth/change-password", { data: { currentPassword: temp, newPassword: password } })).status()).toBe(200);
    } finally {
      await mod.close();
    }
    return { airlineId, moderatorId, name, code, email, password };
  } finally {
    await admin.context.close();
  }
}

let shared: Promise<OwnAirline> | undefined;
/** One own airline per worker, reused by the tests of that worker. */
export function sharedAirline(browser: Browser, baseURL: string | undefined): Promise<OwnAirline> {
  shared ??= makeAirline(browser, baseURL, "w");
  return shared;
}

/** Logs the own airline's moderator in on `request` (cookies land in its context). */
export async function loginOwn(request: APIRequestContext, a: OwnAirline): Promise<void> {
  const res = await request.post("/api/auth/login", { data: { email: a.email, password: a.password } });
  expect(res.status(), `login ${a.email}`).toBe(200);
}

/** A separate logged-in browser context of a NEW registered user (audit.<tag>.<time>@example.test). */
export async function newTravelerSession(browser: Browser, baseURL: string | undefined, tag: string): Promise<{ context: BrowserContext; request: APIRequestContext; email: string }> {
  const context = await browser.newContext({ baseURL });
  // own registration with a random suffix: newTraveler() names the account by the millisecond only and two runs can collide (409)
  const email = `audit.${tag}.${Date.now()}.${rnd(3)}@example.test`;
  const reg = await context.request.post("/api/auth/register", { data: { name: "Audit Traveler", email, password: demoPassword(), acceptTerms: true } });
  expect(reg.status(), "register").toBe(201);
  await loginAs(context.request, email);
  return { context, request: context.request, email };
}

/** Picks a day in the date picker whose button is labelled `label` (the calendar opens at today's month). */
export async function pickDay(page: Page, label: string, date: string): Promise<void> {
  await page.getByLabel(label).click({ timeout: 10_000 }); // the label text ends with the hidden "*" of a required field: no exact match
  // only the open popover: the previous picker's calendar can still be in the DOM while it closes
  const open = page.locator('[data-slot="popover-content"][data-state="open"]');
  await expect(open).toHaveCount(1);
  const cell = open.locator(`[role="gridcell"][data-day="${date}"]:not([data-outside])`);
  // react-day-picker's single mode UNSELECTS a day that is already selected: leave that one alone
  const picked = page.getByLabel(label).locator("span", { hasText: formatDay(date) });
  for (let i = 0; i < 24 && (await cell.count()) === 0; i++) {
    await open.getByRole("button", { name: "Go to the Next Month" }).click({ force: true, timeout: 10_000 });
    await page.waitForTimeout(250);
  }
  if ((await picked.count()) > 0) {
    await page.keyboard.press("Escape");
    return;
  }
  await cell.getByRole("button").click({ force: true, timeout: 10_000 });
}

/** The picker's own day format, "Wed, 27 Jan 2027" (frontend/src/lib/dates.ts formatDay). */
function formatDay(date: string): string {
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

/** Picks a local "YYYY-MM-DDTHH:mm" in the flight form's picker `label` ("Departure date and time" / "Arrival date and time"). */
export async function pickDateTime(page: Page, label: string, value: string): Promise<void> {
  const [date, time] = value.split("T");
  await pickDay(page, label, date);
  const which = label.startsWith("Departure") ? 0 : 1;
  await page.getByLabel("Time", { exact: true }).nth(which).fill(time);
}

/** Picks an airport in the flight form's "Departure airport" / "Arrival airport" select. */
export async function pickFormAirport(page: Page, label: "Departure airport" | "Arrival airport", iata: string): Promise<void> {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: new RegExp(`^${iata} `) }).click();
}

/** Local "YYYY-MM-DD" today at a fixed-offset zone (hours east of UTC). */
export function localDate(offsetHours: number, dayOffset = 0): string {
  return new Date(Date.now() + offsetHours * 3_600_000 + dayOffset * 86_400_000).toISOString().slice(0, 10);
}
