// K. Admin (admin@travelplatform.local). Only Tester B's own accounts are suspended or reset; only Tester B's own
// content (or content of the second Tester B account) is hidden or deleted; a seeded review is hidden and unhidden.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { APIRequestContext, Browser, Page } from "@playwright/test";
import { test, expect, main, apiLogin, formLogin, dayAt, uniq, strongPassword, OUT, backendLog, logLines, type Account } from "./fixtures";
import { choose, toast, dialog, alertDialog, ADMIN, adminPassword, ctxAs, other, newItin, saveState, loadState } from "./b";
import { adultP, hold, payApi, booking, cairoHotelId } from "./tx";

const STATE = join(__dirname, ".state");
const shot = (page: Page, name: string) => page.screenshot({ path: join(OUT, `${name}.png`) });
const asAdmin = (page: Page) => apiLogin(page.request, ADMIN, adminPassword());
const loginAlert = (page: Page) => page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)")).first();
function mailsSince(line: number, email: string) {
  return backendLog().split(/\r?\n/).slice(line).filter((l) => l.includes("Email sent:") && l.includes(email)).map((l) => l.split("Email sent: ")[1].split(" →")[0]);
}
async function accountRow(page: Page, email: string) {
  await page.goto(`/admin/accounts?search=${encodeURIComponent(email)}`);
  const box = page.getByRole("textbox", { name: "Search" });
  if ((await box.inputValue()) !== email) {
    await box.fill(email);
    await page.getByRole("button", { name: "Apply filters" }).click();
  }
  const row = page.getByRole("row").filter({ hasText: email });
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  return row;
}
async function freshLogin(browser: Browser, baseURL: string | undefined, email: string, password: string) {
  const ctx = await browser.newContext({ baseURL });
  const p = await ctx.newPage();
  await p.goto("/login");
  await formLogin(p, email, password);
  return p;
}
const setMain = (a: Account) => writeFileSync(join(STATE, "main.json"), JSON.stringify(a));
async function notifications(r: APIRequestContext) {
  return ((await (await r.get("/api/notifications?page=1")).json()) as { items: { title?: string; message?: string; type?: string }[] }).items.slice(0, 5).map((n) => `${n.title ?? ""} ${n.message ?? ""}`.trim());
}

test("B-K01 log in as admin: lands on the admin dashboard", async ({ page, ev }) => {
  await page.goto("/login");
  await formLogin(page, ADMIN, adminPassword());
  await expect(page).toHaveURL(/\/admin$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Admin overview");
  ev.note(`landed on ${new URL(page.url()).pathname}: "Admin overview"`);
});

test("B-K02 accounts list: name, email, role, status, registration date; search, role and status filters; 10 rows per page", async ({ page, ev }) => {
  await asAdmin(page);
  await page.goto("/admin/accounts");
  const head = await page.getByRole("columnheader").allInnerTexts();
  const rows = await page.getByRole("rowgroup").nth(1).getByRole("row").count();
  const pager = await page.getByText(/Showing \d+–\d+ of \d+/).first().innerText().catch(() => "");
  const acc = await main(page.request);
  await page.getByRole("textbox", { name: "Search" }).fill(acc.email);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect.poll(() => page.getByRole("rowgroup").nth(1).getByRole("row").count(), { timeout: 20_000 }).toBe(1);
  await expect(page.getByRole("row").filter({ hasText: acc.email })).toHaveCount(1);
  const byEmail = await page.getByRole("rowgroup").nth(1).getByRole("row").count();
  await shot(page, "B-K02-search-email");
  await page.getByRole("textbox", { name: "Search" }).fill("Tester B");
  await page.getByRole("button", { name: "Apply filters" }).click();
  const apiByName = ((await (await page.request.get("/api/admin/accounts?search=Tester%20B")).json()) as { total: number }).total;
  await expect.poll(() => page.getByRole("rowgroup").nth(1).getByRole("row").count(), { timeout: 20_000 }).toBe(Math.min(apiByName, 10));
  const byName = await page.getByRole("rowgroup").nth(1).getByRole("row").allInnerTexts();
  await shot(page, "B-K02-search-name");
  await page.goto("/admin/accounts");
  const combos = page.getByRole("main").getByRole("combobox");
  await combos.nth(0).click();
  await page.getByRole("option", { name: "Hotel moderator" }).click();
  await combos.nth(1).click();
  await page.getByRole("option", { name: "Active" }).click();
  await page.getByRole("button", { name: "Apply filters" }).click();
  await page.waitForTimeout(2500);
  const filtered = (await page.getByRole("rowgroup").nth(1).getByRole("row").allInnerTexts()).map((r) => r.replace(/\s+/g, " "));
  ev.note(`columns: ${head.join(", ")}; first page ${rows} rows ("${pager}"); search by email: ${byEmail} row; search "Tester B": ${byName.length} rows; role Hotel moderator + Active: ${filtered.length} rows, all hotel moderators ${filtered.every((r) => r.includes("Hotel moderator") && r.includes("Active"))}`);
  expect(head.slice(0, 5).map((h) => h.toLowerCase())).toEqual(["name", "email", "role", "status", "registered"]);
  expect(byEmail).toBe(1);
  expect(rows).toBe(10);
  expect(filtered.every((r) => r.includes("Hotel moderator"))).toBe(true);
});

test("B-K03 suspend my own traveler account: logging in with it shows an account suspended message", async ({ page, browser, baseURL, ev }) => {
  await asAdmin(page);
  const acc = await main(page.request);
  const line = logLines();
  const row = await accountRow(page, acc.email);
  await row.getByRole("button", { name: "Suspend" }).click();
  await expect(alertDialog(page)).toContainText("Suspend this account?");
  await alertDialog(page).getByRole("button", { name: "Suspend account" }).click();
  await expect(toast(page)).toContainText("Account suspended.");
  await expect(row).toContainText("Suspended");
  await shot(page, "B-K03-admin");
  const p = await freshLogin(browser, baseURL, acc.email, acc.password);
  await expect(loginAlert(p)).toBeVisible();
  const msg = await loginAlert(p).innerText();
  ev.use(p);
  ev.note(`suspended ${acc.email} ("Account suspended."); login now: "${msg}"`);
  expect(msg).toMatch(/suspended/i);
  saveState("k03", { line });
});

test("B-K04 while suspended: its bookings stay Confirmed and its blog post is still visible to a guest", async ({ page, browser, baseURL, ev }) => {
  await asAdmin(page);
  const acc = await main(page.request);
  const res = (await (await page.request.get(`/api/admin/bookings?page=1`)).json()) as { items: { reference: string; status: string; user?: { email?: string; name?: string }; userEmail?: string }[] };
  const mine = res.items.filter((b) => JSON.stringify(b).includes(acc.email) || b.user?.name === "Tester B");
  await page.goto("/admin/bookings");
  const t = (await page.getByRole("main").innerText()).replace(/\s+/g, " ");
  const g7 = loadState<{ flightBooking: string }>("g20");
  const post = loadState<{ id: string; title: string }>("h01")!;
  const ctx = await browser.newContext({ baseURL });
  const g = await ctx.newPage();
  await g.goto(`/blog/${post.id}`);
  const visible = (await g.getByRole("main").innerText()).includes(post.title);
  ev.note(`admin bookings list (page 1): Tester B rows ${mine.map((b) => `${b.reference} ${b.status}`).join(", ") || t.slice(0, 200)}; guest opens "${post.title}": visible ${visible}`);
  expect(mine.length).toBeGreaterThan(0);
  expect(mine.filter((b) => /confirmed/i.test(b.status)).length).toBeGreaterThan(0);
  expect(visible).toBe(true);
  await shot(page, "B-K04-bookings");
  ev.use(g);
  void g7;
});

test("B-K05 reactivate it: it can log in again and got an in-app notification and an email about the suspension", async ({ page, browser, baseURL, ev }) => {
  await asAdmin(page);
  const acc = await main(page.request);
  const line = loadState<{ line: number }>("k03")?.line ?? 0;
  const row = await accountRow(page, acc.email);
  await row.getByRole("button", { name: "Reactivate" }).click();
  await alertDialog(page).getByRole("button", { name: "Reactivate account" }).click();
  await expect(toast(page)).toContainText("Account reactivated.");
  const p = await freshLogin(browser, baseURL, acc.email, acc.password);
  await expect(p).toHaveURL(/\/home/, { timeout: 30_000 });
  const notes = await notifications(p.request);
  const mails = mailsSince(line, acc.email);
  await p.goto("/notifications");
  ev.use(p);
  ev.note(`reactivated; logged in to ${new URL(p.url()).pathname}; newest notifications: ${notes.join(" | ")}; emails since the suspension: ${mails.join(", ")} (test address: checked in the backend log)`);
  expect(notes.join(" ")).toMatch(/suspend/i);
  expect(mails.join(" ")).toMatch(/suspend/i);
});

test("B-K06 reset my traveler's password to a temporary one: at the next login it must set a new password", async ({ page, browser, baseURL, ev }) => {
  await asAdmin(page);
  const acc = await main(page.request);
  const temp = strongPassword();
  const row = await accountRow(page, acc.email);
  await row.getByRole("button", { name: "Reset password" }).click();
  await dialog(page).getByLabel("Temporary password").fill(temp);
  await dialog(page).getByRole("button", { name: "Set temporary password" }).click();
  await expect(toast(page)).toContainText("Temporary password set.");
  setMain({ ...acc, password: temp });
  saveState("k06", { temp });
  const p = await freshLogin(browser, baseURL, acc.email, temp);
  await expect(p).toHaveURL(/\/account\/password/, { timeout: 30_000 });
  await expect(p.getByText("Set a new password").first()).toBeVisible();
  await p.goto("/bookings");
  const forced = new URL(p.url()).pathname;
  await p.goto("/account/password");
  ev.use(p);
  ev.note(`temporary password set ("Temporary password set."); login with it goes to /account/password "Set a new password"; opening /bookings instead goes to ${forced}`);
});

test("B-K07 in the forced password change, a new password without a digit (abcdefgh) is refused", async ({ page, browser, baseURL, ev }) => {
  const acc = await main(page.request);
  const temp = loadState<{ temp: string }>("k06")!.temp;
  const p = await freshLogin(browser, baseURL, acc.email, temp);
  await expect(p).toHaveURL(/\/account\/password/, { timeout: 30_000 });
  ev.use(p);
  await p.getByLabel("Temporary password").fill(temp);
  await p.getByRole("textbox", { name: "New password", exact: true }).fill("abcdefgh");
  await p.getByRole("textbox", { name: "Confirm new password" }).fill("abcdefgh");
  await p.getByRole("button", { name: /password|Save|Change/i }).last().click();
  await p.waitForTimeout(1500);
  const msg = (await p.getByRole("main").innerText()).split("\n").filter((l) => /digit|number/i.test(l)).join(" / ");
  await p.screenshot({ path: join(OUT, "B-K07.png") });
  ev.note(`"abcdefgh": "${msg}"; still on ${new URL(p.url()).pathname}`);
  expect(p.url()).toMatch(/\/account\/password/);
  // finish properly so the account can be used again
  const fresh = strongPassword();
  await p.getByRole("textbox", { name: "New password", exact: true }).fill(fresh);
  await p.getByRole("textbox", { name: "Confirm new password" }).fill(fresh);
  await p.getByRole("button", { name: /password|Save|Change/i }).last().click();
  await expect(p).not.toHaveURL(/\/account\/password/, { timeout: 30_000 });
  setMain({ ...acc, password: fresh });
  ev.note(`then a valid new password was set; landed on ${new URL(p.url()).pathname}`);
  await p.goto("/account/password");
  await p.getByRole("textbox", { name: "New password", exact: true }).fill("abcdefgh");
  ev.use(page);
  await page.close().catch(() => {});
  ev.use(p);
  await p.goBack();
});

test("B-K08 create an airline and a hotel", async ({ page, ev }) => {
  await asAdmin(page);
  const code = `T${Math.floor(Math.random() * 90 + 10)}`;
  const airlineName = `Tester B Air ${uniq().slice(-5)}`;
  await page.goto("/admin/providers");
  await page.getByRole("button", { name: "Create airline" }).click();
  let d = dialog(page);
  await d.getByLabel("Name").fill(airlineName);
  await d.getByLabel("Code").fill(code);
  await d.getByRole("button", { name: "Create airline" }).click();
  await expect(toast(page)).toContainText("Airline created");
  const hotelName = `Tester B Hotel ${uniq().slice(-5)}`;
  await page.getByRole("button", { name: "Create hotel" }).click();
  d = dialog(page);
  await d.getByLabel("Name").fill(hotelName);
  await d.getByLabel("Address").fill("3 Tester Street");
  await choose(d, page, "Country", "Egypt");
  await choose(d, page, "City", "Cairo");
  await choose(d, page, "Star rating", /^3/);
  await d.getByLabel("Description").fill("A test hotel created by Tester B.");
  await d.getByRole("button", { name: "Create hotel" }).click();
  await expect(toast(page).last()).toContainText(/Hotel created/);
  const al = (await (await page.request.get(`/api/admin/providers?type=airline&search=${encodeURIComponent(airlineName)}`)).json()) as { items: { id: string; name: string }[] };
  const ho = (await (await page.request.get(`/api/admin/providers?type=hotel&search=${encodeURIComponent(hotelName)}`)).json()) as { items: { id: string; name: string }[] };
  ev.note(`airline "${airlineName}" (${code}) and hotel "${hotelName}" created; provider list finds them: ${al.items.length}, ${ho.items.length}`);
  expect(al.items.length).toBe(1);
  expect(ho.items.length).toBe(1);
  saveState("k08", { airline: { id: al.items[0].id, name: airlineName, code }, hotel: { id: ho.items[0].id, name: hotelName } });
  await page.goto(`/admin/providers?search=${encodeURIComponent("Tester B")}`);
});

async function createModerator(page: Page, role: "Airline moderator" | "Hotel moderator", provider: string | null, tag: string) {
  const email = `tester.b.${tag}.${uniq()}@yallaway.local`;
  const temp = strongPassword();
  await page.goto("/admin/moderators/new");
  await page.getByLabel("Name").fill(`Tester B ${tag}`);
  await page.getByLabel("Email").fill(email);
  await choose(page, page, "Role", role);
  if (provider) await choose(page, page, role === "Airline moderator" ? "Airline" : "Hotel", provider);
  await page.getByLabel("Temporary password").fill(temp);
  const btn = page.getByRole("button", { name: "Create moderator" });
  // without a provider the form keeps the button disabled (that is the refusal B-K10 checks)
  if (provider || (await btn.isEnabled())) await btn.click();
  return { email, temp, name: `Tester B ${tag}` };
}

test("B-K09 create an airline moderator and a hotel moderator, each linked to the new airline or hotel, with a temporary password", async ({ page, ev }) => {
  await asAdmin(page);
  const k8 = loadState<{ airline: { name: string }; hotel: { name: string } }>("k08")!;
  const line = logLines();
  const a = await createModerator(page, "Airline moderator", k8.airline.name, "airmod");
  await expect(toast(page)).toContainText("Moderator account created.");
  await shot(page, "B-K09-airline-mod");
  const h = await createModerator(page, "Hotel moderator", k8.hotel.name, "hotelmod");
  await expect(toast(page).last()).toContainText("Moderator account created.");
  ev.note(`airline moderator ${a.email} -> ${k8.airline.name}; hotel moderator ${h.email} -> ${k8.hotel.name}`);
  saveState("k09", { air: a, hotel: h, line });
});

test("B-K10 creating a moderator without choosing its airline or hotel is refused", async ({ page, ev }) => {
  await asAdmin(page);
  await createModerator(page, "Hotel moderator", null, "noprovider");
  await page.waitForTimeout(1500);
  const btn = page.getByRole("button", { name: "Create moderator" });
  const msg = (await page.getByRole("main").innerText()).split("\n").filter((l) => /hotel|airline/i.test(l) && /choose|select|required/i.test(l)).join(" / ");
  const api = await page.request.post("/api/admin/moderators", { data: { name: "No provider", email: `tester.b.np.${uniq()}@yallaway.local`, role: "hotel_moderator", temporaryPassword: strongPassword() } });
  ev.note(`no hotel chosen: button disabled ${await btn.isDisabled()}, message "${msg}", still on ${new URL(page.url()).pathname}; API ${api.status()} ${JSON.stringify(((await api.json()) as { message: unknown }).message)}`);
  expect(api.status()).toBe(400);
});

test("B-K11 the new moderator logs in with the temporary password, must change it, then sees only its own airline", async ({ page, browser, baseURL, ev }) => {
  const k9 = loadState<{ air: { email: string; temp: string } }>("k09")!;
  const k8 = loadState<{ airline: { name: string; code: string } }>("k08")!;
  const p = await freshLogin(browser, baseURL, k9.air.email, k9.air.temp);
  ev.use(p);
  await expect(p).toHaveURL(/\/account\/password/, { timeout: 30_000 });
  await p.screenshot({ path: join(OUT, "B-K11-forced.png") });
  const fresh = strongPassword();
  await p.getByLabel("Temporary password").fill(k9.air.temp);
  await p.getByRole("textbox", { name: "New password", exact: true }).fill(fresh);
  await p.getByRole("textbox", { name: "Confirm new password" }).fill(fresh);
  await p.getByRole("button", { name: /password|Save|Change/i }).last().click();
  await expect(p).toHaveURL(/\/airline/, { timeout: 30_000 });
  await p.goto("/airline/profile");
  const name = await p.getByRole("textbox", { name: "Airline name" }).inputValue();
  await p.goto("/airline/flights");
  const flights = (await p.getByRole("main").innerText()).replace(/\s+/g, " ");
  await p.goto("/airline");
  ev.note(`forced to /account/password first; after the change landed on /airline; its airline: "${name}"; its flight list: "${flights.slice(0, 160)}"`);
  expect(name).toBe(k8.airline.name);
  saveState("k11", { email: k9.air.email, password: fresh });
});

test("B-K12 the invitation email is sent to the new moderator", async ({ page, ev }) => {
  const k9 = loadState<{ air: { email: string }; hotel: { email: string }; line: number }>("k09")!;
  const a = mailsSince(k9.line, k9.air.email), h = mailsSince(k9.line, k9.hotel.email);
  ev.note(`backend log: to ${k9.air.email}: ${a.join(", ") || "(none)"}; to ${k9.hotel.email}: ${h.join(", ") || "(none)"}. The moderators were created with test addresses (@yallaway.local), so the email was checked in the backend log, not in a real inbox.`);
  expect(a.length).toBeGreaterThan(0);
  await asAdmin(page);
  await page.goto("/admin/audit-log");
});

test("B-K13 suspend the new moderator: cannot log in; reactivate: it has an in-app notification about the suspension", async ({ page, browser, baseURL, ev }) => {
  await asAdmin(page);
  const m = loadState<{ email: string; password: string }>("k11")!;
  let row = await accountRow(page, m.email);
  await row.getByRole("button", { name: "Suspend" }).click();
  await alertDialog(page).getByRole("button", { name: "Suspend account" }).click();
  await expect(toast(page)).toContainText("Account suspended.");
  const p = await freshLogin(browser, baseURL, m.email, m.password);
  await expect(loginAlert(p)).toBeVisible();
  const msg = await loginAlert(p).innerText();
  await p.screenshot({ path: join(OUT, "B-K13-login.png") });
  row = await accountRow(page, m.email);
  await row.getByRole("button", { name: "Reactivate" }).click();
  await alertDialog(page).getByRole("button", { name: "Reactivate account" }).click();
  await expect(toast(page)).toContainText("Account reactivated.");
  const q = await freshLogin(browser, baseURL, m.email, m.password);
  await expect(q).toHaveURL(/\/airline/, { timeout: 30_000 });
  const notes = await notifications(q.request);
  await q.goto("/notifications");
  ev.use(q);
  ev.note(`suspended: login says "${msg}"; reactivated: logs in; notifications: ${notes.join(" | ")}`);
  expect(msg).toMatch(/suspended/i);
  expect(notes.join(" ")).toMatch(/suspend/i);
});

test("B-K14 reset the moderator's password: at its next login it must set a new password", async ({ page, browser, baseURL, ev }) => {
  await asAdmin(page);
  const m = loadState<{ email: string; password: string }>("k11")!;
  const temp = strongPassword();
  const row = await accountRow(page, m.email);
  await row.getByRole("button", { name: "Reset password" }).click();
  await dialog(page).getByLabel("Temporary password").fill(temp);
  await dialog(page).getByRole("button", { name: "Set temporary password" }).click();
  await expect(toast(page)).toContainText("Temporary password set.");
  const p = await freshLogin(browser, baseURL, m.email, temp);
  await expect(p).toHaveURL(/\/account\/password/, { timeout: 30_000 });
  ev.use(p);
  const fresh = strongPassword();
  await p.getByLabel("Temporary password").fill(temp);
  await p.getByRole("textbox", { name: "New password", exact: true }).fill(fresh);
  await p.getByRole("textbox", { name: "Confirm new password" }).fill(fresh);
  await p.screenshot({ path: join(OUT, "B-K14-forced.png") });
  await p.getByRole("button", { name: /password|Save|Change/i }).last().click();
  await expect(p).toHaveURL(/\/airline/, { timeout: 30_000 });
  saveState("k11", { email: m.email, password: fresh });
  ev.note("temporary password set; next login went to /account/password (Set a new password); after setting one it lands on /airline");
});

test("B-K15 deactivate the new airline: its moderator sees a deactivated message, its flight leaves search and cannot be booked, existing bookings stay valid; reactivate", async ({ page, browser, baseURL, ev }) => {
  test.setTimeout(8 * 60_000);
  const m = loadState<{ email: string; password: string }>("k11")!;
  const k8 = loadState<{ airline: { id: string; name: string } }>("k08")!;
  // the new moderator creates a flight; the traveler books and pays one seat
  const mod = await ctxAs(m.email, m.password);
  const d = dayAt(36);
  const fn = `T${Math.floor(Math.random() * 9000 + 1000)}`;
  const fr = await mod.post("/api/flights", { data: { flightNumber: `TB${fn.slice(1)}`, departureAirport: "CAI", arrivalAirport: "RUH", departureLocal: `${d}T11:00`, arrivalLocal: `${d}T14:00` } });
  expect(fr.status(), await fr.text()).toBe(201);
  const fid = ((await fr.json()) as { id: string; flightNumber: string }).id;
  const num = ((await (await mod.get(`/api/flights/${fid}`)).json()) as { flightNumber: string }).flightNumber;
  expect((await mod.post(`/api/flights/${fid}/cabins`, { data: { cabinClass: "economy", seats: 10, price: 20000, freeBags: 1, maxBagWeightKg: 23 } })).status()).toBe(201);
  const acc = await main(page.request);
  const t = await ctxAs(acc.email, acc.password);
  const h = await hold(t, [{ flightId: fid, cabinClass: "economy" }], [adultP("Tester B Provider")]);
  const paid = await payApi(t, "flight", h.id);
  const line = logLines();
  // deactivate in the providers page
  await asAdmin(page);
  await page.goto("/admin/providers");
  await page.getByRole("textbox", { name: "Search" }).fill(k8.airline.name);
  await page.getByRole("button", { name: "Apply filters" }).click();
  const row = page.getByRole("row").filter({ hasText: k8.airline.name });
  await row.getByRole("button", { name: "Deactivate" }).click();
  await alertDialog(page).getByRole("button", { name: "Deactivate provider" }).click();
  await expect(toast(page)).toContainText("Provider deactivated.");
  const q = await (await browser.newContext({ baseURL })).newPage();
  await apiLogin(q.request, m.email, m.password);
  await q.goto("/airline/flights");
  await q.getByText(/deactivated/i).first().waitFor({ timeout: 20_000 }).catch(() => {});
  const modMsg = (await q.getByRole("main").innerText()).split("\n").filter((l) => /deactivated/i.test(l)).join(" / ");
  await q.screenshot({ path: join(OUT, "B-K15-moderator.png") });
  const search = (await (await page.request.get(`/api/flights/search?origin=CAI&destination=RUH&departureDate=${d}&adults=1`)).json()) as { items: { id: string }[] };
  const newHold = await t.post("/api/flight-bookings/hold", { data: { segments: [{ flightId: fid, cabinClass: "economy" }], passengers: [adultP()] } });
  const still = await booking(t, "flight", h.id);
  ev.note(`flight ${num} (CAI -> RUH ${d}) by the new airline; traveler booking ${paid.reference} paid. After deactivation: moderator sees "${modMsg}"; flight in search ${search.items.some((f) => f.id === fid)}; new booking ${newHold.status()} "${((await newHold.json()) as { message: unknown }).message}"; existing booking ${still.status}`);
  expect(modMsg).toMatch(/deactivated/i);
  expect(search.items.some((f) => f.id === fid)).toBe(false);
  expect(newHold.status()).toBeGreaterThanOrEqual(400);
  expect(still.status).toBe("confirmed");
  await page.goto("/admin/providers");
  await page.getByRole("textbox", { name: "Search" }).fill(k8.airline.name);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await page.getByRole("row").filter({ hasText: k8.airline.name }).getByRole("button", { name: "Reactivate" }).click();
  await alertDialog(page).getByRole("button", { name: "Reactivate provider" }).click();
  await expect(toast(page)).toContainText("Provider reactivated.");
  const back = (await (await page.request.get(`/api/flights/search?origin=CAI&destination=RUH&departureDate=${d}&adults=1`)).json()) as { items: { id: string }[] };
  ev.note(`reactivated: flight back in search ${back.items.some((f) => f.id === fid)}`);
  saveState("k15", { line, email: m.email, flightId: fid, booking: h.id });
});

test("B-K16 the moderator gets an in-app notification about the deactivation (and an email)", async ({ page, ev }) => {
  const k = loadState<{ line: number; email: string }>("k15")!;
  const m = loadState<{ email: string; password: string }>("k11")!;
  await apiLogin(page.request, m.email, m.password);
  const notes = await notifications(page.request);
  const mails = mailsSince(k.line, k.email);
  await page.goto("/notifications");
  ev.note(`notifications: ${notes.join(" | ")}; emails (backend log, test address): ${mails.join(", ") || "(none)"}`);
  expect(notes.join(" ")).toMatch(/deactivat/i);
});

test("B-K17 bookings list: reference, user, provider, dates, amount, status; no edit or cancel buttons; filters by type, status and dates", async ({ page, ev }) => {
  await asAdmin(page);
  await page.goto("/admin/bookings");
  const head = await page.getByRole("columnheader").allInnerTexts();
  const buttons = await page.getByRole("table").getByRole("button").count();
  await choose(page, page, "Type", /Hotel/);
  await page.getByRole("button", { name: "Apply" }).click();
  await page.waitForTimeout(2500);
  const hotels = (await page.getByRole("rowgroup").nth(1).getByRole("row").allInnerTexts()).map((s) => s.replace(/\s+/g, " "));
  await choose(page, page, "Status", /Cancelled/);
  await page.getByRole("button", { name: "Apply" }).click();
  await page.waitForTimeout(2500);
  const cancelled = (await page.getByRole("rowgroup").nth(1).getByRole("row").allInnerTexts()).map((s) => s.replace(/\s+/g, " "));
  await page.getByRole("textbox", { name: "From" }).fill(dayAt(50));
  await page.getByRole("textbox", { name: "To" }).fill(dayAt(60));
  await page.getByRole("button", { name: "Apply" }).click();
  await page.waitForTimeout(2500);
  const dated = (await page.getByRole("rowgroup").nth(1).getByRole("row").allInnerTexts()).map((s) => s.replace(/\s+/g, " "));
  ev.note(`columns: ${head.join(", ")}; buttons inside the table: ${buttons}; type Hotel: ${hotels.length} rows (all hotels ${hotels.every((r) => /Hotel|Inn|Lodge|Suites|Resort/i.test(r))}); + status Cancelled: ${cancelled.length} rows (all cancelled ${cancelled.every((r) => /Cancelled/.test(r))}); + dates ${dayAt(50)}..${dayAt(60)}: ${dated.length} rows: ${dated.slice(0, 2).join(" | ")}`);
  expect(head.map((h) => h.toLowerCase())).toEqual(["reference", "user", "provider", "dates", "amount", "status"]);
  expect(buttons).toBe(0);
  expect(cancelled.every((r) => /Cancelled|No bookings/.test(r))).toBe(true);
});

test("B-K18 reports from section H: dismiss one, hide one, delete one; hidden content is visible only to its author and admins", async ({ page, browser, baseURL, ev }) => {
  await asAdmin(page);
  const h = loadState<{ post: string; deletePost: string; comment: string; itinerary: string; hotelId: string }>("h16")!;
  await page.goto("/admin/reports");
  const reasons = ["Tester B: test report (review)", "Tester B: offensive test (comment)", "Tester B: report to delete in K18"];
  const rowOf = (r: string) => page.getByRole("row").filter({ hasText: r });
  await page.waitForLoadState("networkidle");
  // a rerun: the three reports were already handled in the first run (B-K18-reports.png); then only the visibility is checked again
  const handled = loadState<{ done: boolean }>("k18")?.done === true && (await rowOf(reasons[0]).count()) === 0;
  if (!handled) {
    for (const r of reasons) await expect(rowOf(r)).toHaveCount(1, { timeout: 30_000 });
    await shot(page, "B-K18-reports");
    await rowOf(reasons[0]).getByRole("button", { name: "Dismiss" }).click();
    await expect(toast(page)).toContainText("Report dismissed.");
    await rowOf(reasons[1]).getByRole("button", { name: "Hide content" }).click();
    const hd = page.getByRole("dialog").or(page.getByRole("alertdialog")).last();
    if (await hd.isVisible({ timeout: 1500 }).catch(() => false)) await hd.getByRole("button", { name: /Hide/ }).last().click();
    await expect(toast(page).last()).toContainText("Content hidden.");
    await rowOf(reasons[2]).getByRole("button", { name: "Delete content" }).click();
    await alertDialog(page).getByRole("button", { name: "Delete content" }).click();
    await expect(toast(page).last()).toContainText("Content deleted.");
    saveState("k18", { done: true });
  }
  // comments are loaded in the browser after the page opens: wait for the comments list before reading it
  const commentsText = async (p: Page) => {
    await p.waitForLoadState("networkidle");
    await p.getByText(/Reported comment|No comments/i).first().waitFor({ timeout: 20_000 }).catch(() => {});
    return p.getByRole("main").innerText();
  };
  // hidden comment: guest vs author vs admin
  const g = await (await browser.newContext({ baseURL })).newPage();
  await g.goto(`/blog/${h.post}`);
  const guestSees = (await commentsText(g)).includes("Reported comment");
  await shot(g, "B-K18-guest");
  const o = await other(page.request);
  const a = await (await browser.newContext({ baseURL })).newPage();
  await apiLogin(a.request, o.email, o.password);
  await a.goto(`/blog/${h.post}`);
  const authorSees = (await commentsText(a)).includes("Reported comment");
  await a.getByText(/Reported comment/).first().scrollIntoViewIfNeeded().catch(() => {});
  await shot(a, "B-K18-author");
  await page.goto(`/blog/${h.post}`);
  const adminSees = (await commentsText(page)).includes("Reported comment");
  await page.getByText(/Reported comment/).first().scrollIntoViewIfNeeded().catch(() => {});
  const del = await g.request.get(`/api/posts/${h.deletePost}`);
  ev.note(`${handled ? "(rerun: the 3 reports were handled in the first run) " : ""}review report dismissed, comment hidden, second post deleted (API now ${del.status()}). Hidden comment seen by a guest ${guestSees}, by its author ${authorSees}, by the admin ${adminSees}`);
  ev.use(page);
  expect(guestSees).toBe(false);
  expect(authorSees).toBe(true);
  expect(adminSees).toBe(true);
  expect(del.status()).toBe(404);
});

test("B-K19 hide or delete a post or comment directly (without a report)", async ({ page, ev }) => {
  const o = await other(page.request);
  const r = await ctxAs(o.email, o.password);
  const res = await r.post("/api/posts", { data: { title: `Tester B other: hide directly ${uniq()}`, body: "Post hidden by the admin directly.", status: "published", tags: ["testing"] } });
  const p = (await res.json()) as { id: string; title: string };
  await r.post(`/api/posts/${p.id}/comments`, { data: { text: "Comment deleted by the admin directly." } });
  const c = ((await (await r.get(`/api/posts/${p.id}`)).json()) as { comments: { id: string; text: string }[] }).comments[0];
  await asAdmin(page);
  await page.goto(`/blog/${p.id}`);
  await page.getByRole("button", { name: /^Hide/ }).first().click();
  const hd = page.getByRole("dialog").or(page.getByRole("alertdialog")).last();
  await hd.getByRole("button", { name: /Hide/ }).last().click();
  await expect(toast(page)).toContainText("The post is hidden");
  const item = page.getByRole("listitem").filter({ hasText: "Comment deleted by the admin directly." });
  await item.getByRole("button", { name: /^Delete/ }).click();
  await alertDialog(page).getByRole("button", { name: "Delete comment" }).click();
  await expect(toast(page).last()).toContainText("The comment was deleted");
  const guest = await page.context().browser()!.newContext({ baseURL: "http://localhost:3001" });
  const gs = await (await guest.newPage()).request.get(`/api/posts/${p.id}`);
  ev.note(`post "${p.title}" hidden directly from its page ("The post is hidden"), guest API ${gs.status()}; comment ${c.id} deleted directly ("The comment was deleted")`);
  expect(gs.status()).toBe(404);
});

test("B-K20 hide a review directly, then unhide it; hide one of my public itineraries directly, then delete it directly", async ({ page, ev }) => {
  await asAdmin(page);
  const hotelId = await cairoHotelId(page.request);
  await page.goto(`/hotels/${hotelId}`);
  const rev = page.getByRole("article").filter({ has: page.getByRole("button", { name: /^Hide/ }) }).first();
  const revText = (await rev.innerText()).split("\n").find((l) => l.length > 20) ?? "";
  await rev.getByRole("button", { name: /^Hide/ }).click();
  const hd = page.getByRole("dialog").or(page.getByRole("alertdialog")).last();
  await hd.getByRole("button", { name: /Hide/ }).last().click();
  await expect(toast(page)).toContainText("The review is hidden");
  await shot(page, "B-K20-review-hidden");
  await page.getByRole("button", { name: /^Unhide/ }).first().click();
  await expect(toast(page).last()).toContainText("The review is visible again");
  // own public itinerary
  const acc = await main(page.request);
  const t = await ctxAs(acc.email, acc.password);
  const it = await newItin(t, `Tester B admin hides this ${uniq()}`, dayAt(90), ["cairo"]);
  await t.patch(`/api/itineraries/${it.id}`, { data: { visibility: "public" } });
  await page.goto(`/itineraries/${it.id}`);
  await page.getByRole("button", { name: /^Hide/ }).first().click();
  const hd2 = page.getByRole("dialog").or(page.getByRole("alertdialog")).last();
  await hd2.getByRole("button", { name: /Hide/ }).last().click();
  await expect(toast(page)).toContainText("The itinerary is hidden");
  const guestApi = await (await (await page.context().browser()!.newContext({ baseURL: "http://localhost:3001" })).newPage()).request.get(`/api/itineraries/public/${it.id}`);
  await page.getByRole("button", { name: /^Delete/ }).first().click();
  await alertDialog(page).getByRole("button", { name: "Delete itinerary" }).click();
  // after the delete the page goes to /itineraries; the toast text is checked by text, and the result through the API
  const delToast = await page.locator("[data-sonner-toast]").filter({ hasText: "The itinerary was deleted" }).first().innerText({ timeout: 15_000 }).catch(() => "(toast not caught)");
  await expect.poll(async () => (await t.get(`/api/itineraries/${it.id}`)).status(), { timeout: 20_000 }).toBe(404);
  await shot(page, "B-K20-itinerary-deleted");
  ev.note(`toast after the delete: "${delToast}", page now ${new URL(page.url()).pathname}`);
  const own = await t.get(`/api/itineraries/${it.id}`);
  ev.note(`review "${revText.slice(0, 60)}" hidden, then visible again; my public itinerary hidden (guest API ${guestApi.status()}), then deleted (owner API ${own.status()})`);
  expect(guestApi.status()).toBe(404);
  expect(own.status()).toBe(404);
});

test("B-K21 the sign-up page offers no way to create an admin", async ({ page, ev }) => {
  await page.goto("/signup");
  const fields = await page.getByRole("main").locator("input, select, [role=combobox]").evaluateAll((els) => els.map((e) => `${e.getAttribute("name") ?? e.getAttribute("type") ?? e.tagName}`));
  const text = await page.getByRole("main").innerText();
  const api = await page.request.post("/api/auth/register", { data: { name: "Tester B admin try", email: `tester.b.admintry.${uniq()}@yallaway.local`, password: strongPassword(), acceptTerms: true, role: "admin" } });
  ev.note(`sign-up fields: ${fields.join(", ")}; mentions admin/role: ${/admin|role/i.test(text)}; API register with role "admin": ${api.status()} ${JSON.stringify(((await api.json()) as { message?: unknown; role?: unknown }).message ?? (await api.json()))}`.slice(0, 400));
  expect(/admin/i.test(text)).toBe(false);
  const made = (await api.json().catch(() => ({}))) as { role?: string };
  expect(made.role).not.toBe("admin");
});

test("B-K22 audit log: my suspend, delete and hide actions are listed", async ({ page, ev }) => {
  await asAdmin(page);
  await page.goto("/admin/audit-log");
  const rows = (await page.getByRole("rowgroup").nth(1).getByRole("row").allInnerTexts()).map((s) => s.replace(/\s+/g, " "));
  const items: { action: string; targetType?: string; targetId?: string }[] = [];
  for (let n = 1; n <= 5; n++) items.push(...((await (await page.request.get(`/api/admin/audit-logs?page=${n}`)).json()) as { items: { action: string }[] }).items);
  const acts = [...new Set(items.map((x) => x.action))];
  const acc = await main(page.request);
  const pagesSeen: string[] = [];
  for (let n = 1; n <= 5 && !pagesSeen.join(" ").match(/Suspend/i); n++) {
    if (n > 1) {
      const next = page.getByRole("link", { name: /next/i }).or(page.getByRole("button", { name: /next/i })).first();
      if (!(await next.isVisible().catch(() => false))) break;
      await next.click();
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(800);
    }
    pagesSeen.push((await page.getByRole("rowgroup").nth(1).getByRole("row").allInnerTexts()).map((s) => s.replace(/\s+/g, " ")).join(" | "));
    if (/Suspend/i.test(pagesSeen.at(-1)!)) await shot(page, "B-K22-suspend-row");
  }
  ev.note(`first rows: ${rows.slice(0, 6).join(" | ")}; actions in the newest 50 entries: ${acts.join(", ")}; the suspend of my account (${acc.email}) is on audit page ${pagesSeen.length}`);
  ev.use(page);
  await page.goto("/admin/audit-log");
  const txt = rows.join(" ") + " " + pagesSeen.join(" ");
  expect(txt).toMatch(/Suspend/i);
  expect(txt).toMatch(/Delete/i);
  expect(txt).toMatch(/Hide/i);
});

test("B-K23 analytics: bookings and revenue per airline and hotel; changing the date range changes the numbers", async ({ page, ev }) => {
  await asAdmin(page);
  await page.goto("/admin/analytics");
  const sum = async () => (await page.getByRole("region", { name: "Booking and revenue summary" }).innerText()).replace(/\s+/g, " ");
  const s0 = await sum();
  await page.getByRole("textbox", { name: "From" }).fill(dayAt(-3));
  await page.getByRole("textbox", { name: "To" }).fill(dayAt(0));
  await page.getByRole("button", { name: "Apply" }).click();
  await page.waitForTimeout(3000);
  const s1 = await sum();
  const chart = (await page.getByRole("region", { name: "Analytics charts" }).innerText()).replace(/\s+/g, " ");
  ev.note(`all dates: "${s0}"; ${dayAt(-3)}..${dayAt(0)}: "${s1}"; chart: "${chart.slice(0, 200)}"`);
  expect(s1).not.toBe(s0);
  expect(chart).toMatch(/airline|hotel/i);
});
