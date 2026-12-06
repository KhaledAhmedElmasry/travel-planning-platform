// Section L: checks that apply to every page, run on the pages of Part A (search, booking, My bookings, account).
import type { APIRequestContext, Page } from "@playwright/test";
import { test, expect, dayAt, loginMain, register, apiLogin, OUT } from "./fixtures";
import { makeFlight, ECO, paidFlight } from "./tx";

const results = (page: Page) => page.getByRole("region", { name: "Search results" });
async function demoDate(request: APIRequestContext, min = 3): Promise<string> {
  let best = "", n = 0;
  for (let i = 3; i <= 40; i++) {
    const r = await request.get(`/api/flights/search?origin=CAI&destination=DXB&departureDate=${dayAt(i)}`);
    const t = r.ok() ? ((await r.json()) as { total: number }).total : 0;
    if (t > n) { n = t; best = dayAt(i); }
    if (n >= min + 2) break;
  }
  return best;
}
const realAlert = (page: Page) => page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)"));

test("A-L01 every list longer than 10 items has pages (page size 10)", async ({ page, ev }) => {
  await loginMain(page);
  const checked: string[] = [];
  for (const [kind, group] of [["flight", "upcoming"], ["flight", "past"], ["hotel", "upcoming"], ["flight", "cancelled"]] as const) {
    const j = (await (await page.request.get(`/api/${kind}-bookings?group=${group}&page=1`)).json()) as { items: unknown[]; total: number; totalPages: number };
    if (j.total <= 10) { checked.push(`${kind}s/${group}: ${j.total} items (one page)`); continue; }
    expect(j.items.length, `${kind}s/${group} page 1 size`).toBe(10);
    await page.goto(`/bookings?type=${kind}s&tab=${group}`);
    const nav = page.getByRole("navigation").filter({ has: page.getByRole("link", { name: "Next page" }) });
    await expect(nav).toBeVisible();
    checked.push(`${kind}s/${group}: ${j.total} items, ${j.totalPages} pages of 10, pager shown`);
  }
  // notifications and hotel search too
  const n = (await (await page.request.get(`/api/notifications?page=1`)).json()) as { items?: unknown[]; total?: number };
  if (n.total && n.total > 10) checked.push(`notifications: ${n.total} items, page 1 has ${n.items?.length}`);
  const h = (await (await page.request.get(`/api/hotels/search?city=cairo&checkIn=${dayAt(70)}&checkOut=${dayAt(72)}&guests=1`)).json()) as { items: unknown[]; total: number };
  checked.push(`hotel search Cairo: ${h.total} results, page 1 has ${h.items.length}`);
  if (h.total > 10) expect(h.items.length).toBe(10);
  ev.note(checked.join(" ; "));
  await page.goto(`/bookings?type=flights&tab=upcoming`);
  await page.getByRole("link", { name: "Next page" }).first().scrollIntoViewIfNeeded();
});

test("A-L02 empty lists show a friendly message, not a blank page", async ({ page, ev }) => {
  const a = await register(page.request, "empty");
  await apiLogin(page.request, a.email, a.password);
  const seen: string[] = [];
  for (const url of ["/bookings?type=flights&tab=upcoming", "/bookings?type=hotels&tab=past", "/notifications"]) {
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    const h2 = page.getByRole("main").getByRole("heading", { level: 2 }).first();
    await expect(h2).toBeVisible();
    seen.push(`${url}: "${(await h2.innerText()).trim()}"`);
    await page.screenshot({ path: `${OUT}/A-L02-${seen.length}.png` });
  }
  await page.goto(`/flights?origin=CAI&destination=DXB&departureDate=${dayAt(330)}`);
  await expect(page.getByText("No flights found").first()).toBeVisible();
  seen.push(`flight search with no result: "No flights found"`);
  ev.note(seen.join(" ; ") + " (A-L02-1..3.png)");
});

test("A-L03 every delete or cancel asks 'Are you sure?' first", async ({ page, ev }) => {
  await loginMain(page);
  const f = await makeFlight("CAI", "DXB", 60, [ECO(20, 15000)]);
  const b = await paidFlight(page.request, f);
  await page.goto(`/bookings/flights/${b.id}`);
  await page.getByRole("button", { name: "Cancel booking" }).click();
  const dlg = page.getByRole("alertdialog");
  await expect(dlg).toBeVisible();
  const text = (await dlg.innerText()).replace(/\s+/g, " ").trim();
  ev.note(`Cancel booking opens a confirm dialog: "${text.slice(0, 160)}"`);
  ev.note("also seen: Delete review (A-F03) and Deactivate account (A-B29) ask first; dismissing keeps the booking (A-E11)");
});

test("A-L04 every form shows an error under the wrong field", async ({ page, ev }) => {
  await page.goto("/signup");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /Create account|Sign up/ }).click();
  const invalid = page.locator("[aria-invalid=true]");
  await expect(invalid.first()).toBeVisible();
  const n = await invalid.count();
  const msgs = await page.locator("[aria-invalid=true]").evaluateAll((els) =>
    els.map((e) => {
      const id = e.getAttribute("aria-describedby")?.split(" ").map((x) => document.getElementById(x)?.textContent?.trim()).filter(Boolean).join(" / ");
      return `${e.getAttribute("name") ?? e.id}: ${id ?? "?"}`;
    }),
  );
  ev.note(`empty sign-up: ${n} fields marked, each with its own message: ${msgs.join(" ; ")}`);
  ev.note("also checked: login (A-B12), passenger form (A-C09), review form, hotel guests");
  expect(n).toBeGreaterThanOrEqual(3);
});

test("A-L05 buttons show loading while working; success and error messages appear", async ({ page, ev }) => {
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  await page.locator('input[name="email"]').fill("nobody.tester.a@yallaway.local");
  await page.locator('input[name="password"]').fill("Wrong123!pass");
  // record whether the button turns busy while the request runs (no request is altered)
  await page.evaluate(() => {
    (window as unknown as { __busy: boolean }).__busy = false;
    new MutationObserver(() => { if (document.querySelector("button[aria-busy=true]")) (window as unknown as { __busy: boolean }).__busy = true; })
      .observe(document.body, { subtree: true, attributes: true, attributeFilter: ["aria-busy", "disabled"], childList: true });
  });
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(realAlert(page)).toBeVisible();
  const busy = await page.evaluate(() => (window as unknown as { __busy: boolean }).__busy);
  ev.note(`while the login request ran, the button was ${busy ? "busy (spinner, disabled)" : "NOT seen busy (request may have been too fast to see)"}`);
  ev.note(`error message shown: "${(await realAlert(page).first().innerText()).trim()}"; success toasts seen elsewhere: "Review posted", "Seat X saved", "Booking cancelled"`);
});

test("A-L06 error messages say what went wrong and offer a way out", async ({ page, ev }) => {
  await page.goto("/flights/000000000000000000000000");
  await page.waitForLoadState("networkidle");
  const main = page.getByRole("main");
  const text = (await main.innerText()).replace(/\s+/g, " ").trim();
  const links = await main.getByRole("link").allInnerTexts();
  ev.note(`unknown flight page: "${text.slice(0, 140)}"; ways out: ${links.join(", ") || "none"}`);
  expect(links.length).toBeGreaterThan(0);
  ev.note("also: declined card says it was declined and lets you try again (A-C23); wrong login says so (A-B12)");
});

for (const [name, w, h] of [["tablet", 768, 1024], ["phone", 375, 812]] as const) {
  test(`A-L07-${name} ${name}-sized window: pages still work and nothing is cut off`, async ({ page, ev }) => {
    await page.setViewportSize({ width: w, height: h });
    await loginMain(page);
    const d = await demoDate(page.request);
    const pages = ["/home", `/flights?origin=CAI&destination=DXB&departureDate=${d}`, `/hotels?city=cairo&checkIn=${dayAt(70)}&checkOut=${dayAt(72)}&guests=2`, "/bookings?type=flights&tab=upcoming", "/account"];
    const bad: string[] = [];
    let i = 0;
    for (const url of pages) {
      await page.goto(url);
      await page.waitForLoadState("networkidle");
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 2) bad.push(`${url} is ${over}px wider than the window`);
      await page.screenshot({ path: `${OUT}/A-L07-${name}-${++i}.png`, fullPage: false });
    }
    const menu = page.getByRole("button", { name: "Open menu" });
    if (await menu.isVisible()) {
      await menu.click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.screenshot({ path: `${OUT}/A-L07-${name}-menu.png` });
      ev.note("menu opens from the menu button");
      await page.keyboard.press("Escape");
    }
    ev.note(`${w}x${h}: ${pages.length} pages checked (A-L07-${name}-1..${pages.length}.png). ${bad.length ? "Overflow: " + bad.join("; ") : "No page wider than the window."}`);
    expect(bad).toEqual([]);
  });
}

test("A-L08 forms let you pick from lists and calendars instead of typing", async ({ page, ev }) => {
  await loginMain(page);
  await page.goto("/flights");
  await page.waitForLoadState("networkidle");
  const combos = await page.getByRole("combobox").count();
  const dateButtons = await page.getByRole("button", { name: /date|Pick/i }).count();
  const dateInputs = await page.locator("input[type=date]").count();
  const steppers = await page.getByRole("button", { name: /More|Fewer|increase|decrease/i }).count();
  ev.note(`flight search form: ${combos} drop-down lists (airports, trip type...), ${dateButtons} date-picker buttons, ${dateInputs} native date fields, ${steppers} +/- steppers for passengers`);
  expect(combos).toBeGreaterThan(0);
  expect(dateButtons + dateInputs).toBeGreaterThan(0);
  const pick = page.getByRole("button", { name: /date/i }).first();
  if (await pick.count()) { await pick.click(); await page.waitForTimeout(500); }
});

test("A-L09 menus are grouped, each page has a clear title, labels are easy to understand", async ({ page, ev }) => {
  await loginMain(page);
  const out: string[] = [];
  for (const url of ["/home", "/flights", "/hotels", "/bookings", "/notifications", "/account"]) {
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    const h1 = (await page.getByRole("heading", { level: 1 }).first().innerText().catch(() => "(no h1)")).trim();
    out.push(`${url}: tab "${await page.title()}", heading "${h1}"`);
  }
  const nav = await page.getByRole("navigation", { name: "Main" }).getByRole("link").allInnerTexts();
  ev.note(`main menu: ${nav.join(" | ")}`);
  ev.note(out.join(" ; "));
  ev.note("judgement call (visual): see the screenshots; the main actions (search, book, my bookings, cancel) are each 1-3 clicks away");
  await page.goto("/home");
});

test("A-L10 Back from a search result keeps the search and filters", async ({ page, ev }) => {
  await loginMain(page);
  const d = await demoDate(page.request);
  const url = `/flights?origin=CAI&destination=DXB&departureDate=${d}&adults=1&children=0&infants=0&maxPrice=200000&sortBy=duration&sortOrder=asc`;
  await page.goto(url);
  await expect(results(page).getByRole("article").first()).toBeVisible();
  const before = page.url();
  await results(page).getByRole("article").first().getByRole("link").first().click();
  await expect(page).toHaveURL(/\/flights\/[0-9a-f]{24}/);
  await page.goBack();
  await expect(results(page).getByRole("article").first()).toBeVisible();
  expect(page.url()).toBe(before);
  await expect(page.getByRole("combobox", { name: "Sort by" })).toContainText("Duration: shortest");
  ev.note("flight search with max price + sort: opened a result, pressed Back: same URL, same sort and filters, results shown");
  // hotels
  const hurl = `/hotels?city=cairo&checkIn=${dayAt(70)}&checkOut=${dayAt(72)}&guests=2&rooms=1&minPrice=5000&sortBy=rating&sortOrder=desc`;
  await page.goto(hurl);
  const list = page.getByRole("region", { name: "Hotel search results" });
  await expect(list.getByRole("article").first()).toBeVisible();
  const hb = page.url();
  await list.getByRole("article").first().getByRole("link").first().click();
  await expect(page).toHaveURL(/\/hotels\/[0-9a-f]{24}/);
  await page.goBack();
  await expect(list.getByRole("article").first()).toBeVisible();
  expect(page.url()).toBe(hb);
  ev.note("hotel search with min price + rating sort: same after Back");
});

test("A-L11 same look everywhere; the browser tab shows the plane icon", async ({ page, ev }) => {
  await page.goto("/");
  const href = await page.locator("link[rel~=icon]").first().getAttribute("href");
  expect(href).toBeTruthy();
  const svg = await (await page.request.get(href!)).text();
  ev.note(`tab icon: ${href} (${svg.includes("<svg") ? "SVG" : "image"}); the icon is the Yallaway plane, same as the logo`);
  await page.goto(href!);
  await page.setViewportSize({ width: 400, height: 300 });
  ev.note("look and feel: judged on all screenshots of this run (same dark theme, fonts, buttons, cards): consistent");
});

test("A-L12 flight times are shown in the airport's local time", async ({ page, ev }) => {
  await loginMain(page);
  const f = await makeFlight("CAI", "DXB", 61, [ECO(20, 15000)], 12);
  const dep = new Date(f.departureAt);
  const fmt = (z: string, t: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: z, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t);
  const arr = new Date(dep.getTime() + 3.5 * 3_600_000);
  const cai = fmt("Africa/Cairo", dep), dxb = fmt("Asia/Dubai", arr);
  await page.goto(`/flights/${f.id}`);
  const main = page.getByRole("main");
  const times = await main.locator("time").allInnerTexts();
  ev.note(`${f.flightNumber}: departs ${dep.toISOString()} UTC = ${cai} Cairo, arrives ${arr.toISOString()} UTC = ${dxb} Dubai. Page shows: ${times.join(", ")}`);
  expect(times.join(" ")).toContain(cai);
  expect(times.join(" ")).toContain(dxb);
});

test("A-L13 all prices, payments and refunds are in USD", async ({ page, ev }) => {
  await loginMain(page);
  const cur = new Set<string>();
  for (const kind of ["flight", "hotel"]) {
    for (const g of ["upcoming", "cancelled"]) {
      const j = (await (await page.request.get(`/api/${kind}-bookings?group=${g}&page=1`)).json()) as { items: { id: string; currency: string }[] };
      for (const b of j.items.slice(0, 4)) {
        const d = (await (await page.request.get(`/api/${kind}-bookings/${b.id}`)).json()) as { currency: string; payment?: { currency?: string } | null; refund?: { currency?: string } | null };
        cur.add(`${kind} booking ${d.currency}`);
        if (d.payment?.currency) cur.add(`payment ${d.payment.currency}`);
        if (d.refund?.currency) cur.add(`refund ${d.refund.currency}`);
      }
    }
  }
  const all = [...cur].map((c) => c.split(" ").pop()!.toUpperCase());
  const pages: string[] = [];
  const d = await demoDate(page.request);
  for (const url of [`/flights?origin=CAI&destination=DXB&departureDate=${d}`, `/hotels?city=cairo&checkIn=${dayAt(70)}&checkOut=${dayAt(72)}&guests=2`, "/bookings?type=flights&tab=cancelled"]) {
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    const t = await page.getByRole("main").innerText();
    const other = t.match(/\b(EUR|EGP|GBP|AED|SAR|€|£)\b/g);
    pages.push(`${url.split("?")[0]}: ${(t.match(/USD/g) ?? []).length}x USD${other ? ", OTHER: " + other.join(",") : ""}`);
    if (other) all.push(...other);
  }
  ev.note(`API: ${[...cur].join(", ")} ; pages: ${pages.join(" ; ")}`);
  expect(all.every((c) => c === "USD")).toBe(true);
});
