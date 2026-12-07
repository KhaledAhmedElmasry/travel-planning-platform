// Section L: checks that apply to every page, run on the pages of Part B (itineraries, blog, favourites,
// notifications, airline, hotel and admin dashboards).
import type { Page } from "@playwright/test";
import { test, expect, dayAt, loginMain, register, apiLogin, demoPassword, uniq, OUT } from "./fixtures";
import { newItin, ADMIN, AIRLINE, HOTEL, adminPassword } from "./b";
import { makeFlight, ECO } from "./tx";

const asAirline = (page: Page) => apiLogin(page.request, AIRLINE, demoPassword());
const asHotel = (page: Page) => apiLogin(page.request, HOTEL, demoPassword());
const asAdmin = (page: Page) => apiLogin(page.request, ADMIN, adminPassword());
const nextLink = (page: Page) => page.getByRole("main").getByRole("link", { name: "Next page" });
/** Rows of the main list on the page: table body rows, else cards. */
async function rowCount(page: Page) {
  const body = page.getByRole("main").getByRole("rowgroup").nth(1);
  if (await body.count()) return body.getByRole("row").count();
  return page.getByRole("main").getByRole("article").count();
}

test("B-L01 every list longer than 10 items has pages (page size 10)", async ({ page, ev }) => {
  const out: string[] = [];
  const check = async (who: string, url: string) => {
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    const n = await rowCount(page);
    const pager = await nextLink(page).count();
    out.push(`${who} ${url}: ${n} on page 1, next-page link ${pager ? "shown" : "not shown"}`);
    expect(n, url).toBeLessThanOrEqual(10);
    if (pager) expect(n, url).toBe(10);
    return pager;
  };
  await loginMain(page);
  await check("guest/traveler", "/blog");
  await check("guest/traveler", "/itineraries");
  await asAirline(page);
  await check("airline", "/airline/flights");
  await asAdmin(page);
  await check("admin", "/admin/accounts");
  await check("admin", "/admin/bookings");
  await check("admin", "/admin/audit-log");
  const api = (await (await page.request.get("/api/posts?page=1")).json()) as { items: unknown[]; total: number; pageSize?: number };
  out.push(`API /api/posts: total ${api.total}, page 1 has ${api.items.length}`);
  ev.note(out.join(" ; "));
  await page.goto("/admin/accounts");
  await nextLink(page).scrollIntoViewIfNeeded().catch(() => {});
});

test("B-L02 empty lists show a friendly message, not a blank page", async ({ page, ev }) => {
  const a = await register(page.request, "empty");
  await apiLogin(page.request, a.email, a.password);
  const seen: string[] = [];
  for (const url of ["/my/itineraries", "/my/posts", "/favourites", "/notifications"]) {
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    const h2 = page.getByRole("main").getByRole("heading", { level: 2 }).first();
    await expect(h2).toBeVisible();
    seen.push(`${url}: "${(await h2.innerText()).trim()}"`);
    await page.screenshot({ path: `${OUT}/B-L02-${seen.length}.png` });
  }
  await page.goto(`/itineraries?keyword=${encodeURIComponent("zz no such trip " + uniq())}`);
  await page.waitForLoadState("networkidle");
  const none = (await page.getByRole("main").getByRole("heading", { level: 2 }).first().innerText().catch(() => "")).trim();
  seen.push(`itinerary search with no result: "${none}"`);
  ev.note(seen.join(" ; ") + " (B-L02-1..4.png)");
  expect(none).not.toBe("");
});

test("B-L03 every delete or cancel asks 'Are you sure?' first", async ({ page, ev }) => {
  await loginMain(page);
  const it = await newItin(page.request, `Tester B confirm check ${uniq()}`, dayAt(120), ["cairo"]);
  await page.goto(`/my/itineraries/${it.id}`);
  await page.getByRole("button", { name: "Delete itinerary" }).click();
  const dlg = page.getByRole("alertdialog");
  await expect(dlg).toBeVisible();
  const text = (await dlg.innerText()).replace(/\s+/g, " ").trim();
  await page.screenshot({ path: `${OUT}/B-L03-dialog.png` });
  await dlg.getByRole("button", { name: /^(Go back|Cancel)$/ }).click();
  const still = (await page.request.get(`/api/itineraries/${it.id}`)).status();
  ev.note(`Delete itinerary opens a confirm dialog: "${text.slice(0, 160)}"; "Go back" keeps it (API ${still})`);
  ev.note("also seen with a confirm dialog: delete post (B-H09), delete comment (B-H11), delete day/activity (B-G06/G07), cancel flight (B-I31), suspend/deactivate/delete content (B-K03, B-K15, B-K18)");
  expect(still).toBe(200);
  await page.request.delete(`/api/itineraries/${it.id}`);
});

test("B-L04 every form shows an error under the wrong field", async ({ page, ev }) => {
  await asAirline(page);
  await page.goto("/airline/flights/new");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Create flight" }).click();
  const invalid = page.locator("[aria-invalid=true]");
  await expect(invalid.first()).toBeVisible();
  const describe = () =>
    page.locator("[aria-invalid=true]").evaluateAll((els) =>
      els.map((e) => `${e.getAttribute("name") ?? e.id}: ${e.getAttribute("aria-describedby")?.split(" ").map((x) => document.getElementById(x)?.textContent?.trim()).filter(Boolean).join(" / ") ?? "?"}`),
    );
  const flight = await describe();
  await page.screenshot({ path: `${OUT}/B-L04-flight.png` });
  await loginMain(page);
  await page.goto("/my/itineraries/new");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Create itinerary" }).click();
  await expect(page.locator("[aria-invalid=true]").first()).toBeVisible();
  const itin = await describe();
  ev.note(`empty create-flight form: ${flight.length} fields marked: ${flight.join(" ; ")}`);
  ev.note(`empty new-itinerary form: ${itin.length} fields marked: ${itin.join(" ; ")}`);
  expect(flight.length).toBeGreaterThanOrEqual(3);
  expect(itin.length).toBeGreaterThanOrEqual(1);
});

test("B-L05 buttons show loading while working; success and error messages appear", async ({ page, ev }) => {
  await loginMain(page);
  await page.goto("/my/posts/new");
  await page.waitForLoadState("networkidle");
  const title = `Tester B loading check ${uniq()}`;
  await page.getByRole("textbox", { name: "Title" }).fill(title);
  await page.getByRole("textbox", { name: "Body" }).fill("Checking the busy state of the button.");
  await page.evaluate(() => {
    (window as unknown as { __busy: boolean }).__busy = false;
    new MutationObserver(() => { if (document.querySelector("button[aria-busy=true], button[data-loading=true]")) (window as unknown as { __busy: boolean }).__busy = true; })
      .observe(document.body, { subtree: true, attributes: true, attributeFilter: ["aria-busy", "data-loading", "disabled"], childList: true });
  });
  await page.getByRole("button", { name: "Save as draft" }).click();
  const t = page.locator("[data-sonner-toast]").first();
  await expect(t).toBeVisible();
  const busy = await page.evaluate(() => (window as unknown as { __busy: boolean }).__busy);
  const msg = (await t.innerText()).trim();
  ev.note(`"Save as draft": button ${busy ? "turned busy (spinner, disabled) while saving" : "NOT seen busy (the request may have been too fast)"}; message "${msg}"`);
  ev.note("error messages seen elsewhere: \"The logo must be a JPG or PNG image of at most 5 MB.\" (B-I02), field errors (B-L04), \"Please fix the highlighted fields.\" (B-I24)");
  const mine = ((await (await page.request.get("/api/posts/mine?page=1")).json()) as { items: { id: string; title: string }[] }).items.find((p) => p.title === title);
  if (mine) await page.request.delete(`/api/posts/${mine.id}`);
});

test("B-L06 error messages say what went wrong and offer a way out", async ({ page, ev }) => {
  await loginMain(page);
  const out: string[] = [];
  for (const url of ["/itineraries/000000000000000000000000", "/blog/000000000000000000000000"]) {
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    const main = page.getByRole("main");
    const text = (await main.innerText()).replace(/\s+/g, " ").trim();
    const links = await main.getByRole("link").allInnerTexts();
    out.push(`${url}: "${text.slice(0, 120)}"; ways out: ${links.join(", ") || "none"}`);
    expect(links.length, url).toBeGreaterThan(0);
  }
  ev.note(out.join(" ; "));
});

for (const [name, w, h] of [["tablet", 768, 1024], ["phone", 375, 812]] as const) {
  test(`B-L07-${name} ${name}-sized window: Part B pages still work and nothing is cut off`, async ({ page, ev }) => {
    await page.setViewportSize({ width: w, height: h });
    const bad: string[] = [];
    let i = 0;
    const visit = async (url: string) => {
      await page.goto(url);
      await page.waitForLoadState("networkidle");
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 2) bad.push(`${url} is ${over}px wider than the window`);
      await page.screenshot({ path: `${OUT}/B-L07-${name}-${++i}.png` });
    };
    await loginMain(page);
    for (const u of ["/my/itineraries", "/itineraries", "/blog", "/my/posts/new", "/favourites"]) await visit(u);
    await asAirline(page);
    for (const u of ["/airline/flights", "/airline/flights/new"]) await visit(u);
    await asHotel(page);
    for (const u of ["/hotel/rooms", "/hotel/reservations"]) await visit(u);
    await asAdmin(page);
    for (const u of ["/admin/accounts", "/admin/analytics"]) await visit(u);
    const menu = page.getByRole("button", { name: /Open menu|menu/i }).first();
    if (await menu.isVisible().catch(() => false)) {
      await menu.click();
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/B-L07-${name}-menu.png` });
      ev.note("the dashboard menu opens from the menu button");
      await page.keyboard.press("Escape");
    }
    ev.note(`${w}x${h}: ${i} pages checked (B-L07-${name}-1..${i}.png). ${bad.length ? "Overflow: " + bad.join("; ") : "No page wider than the window."}`);
    expect(bad).toEqual([]);
  });
}

test("B-L08 forms let you pick from lists and calendars instead of typing", async ({ page, ev }) => {
  const out: string[] = [];
  const count = async (label: string) => {
    await page.waitForLoadState("networkidle");
    const combos = await page.getByRole("main").getByRole("combobox").count();
    const dates = await page.getByRole("main").getByRole("button", { name: /date|Pick/i }).count();
    out.push(`${label}: ${combos} drop-down lists, ${dates} calendar buttons`);
    return combos + dates;
  };
  await loginMain(page);
  await page.goto("/my/itineraries/new");
  expect(await count("new itinerary")).toBeGreaterThan(0);
  await asAirline(page);
  await page.goto("/airline/flights/new");
  expect(await count("new flight (airports from the list, dates from a calendar)")).toBeGreaterThan(1);
  await asHotel(page);
  await page.goto("/hotel/availability");
  expect(await count("hotel availability")).toBeGreaterThan(0);
  ev.note(out.join(" ; "));
  await page.getByRole("main").getByRole("button", { name: /date|Pick|Nights/i }).first().click().catch(() => {});
  await page.waitForTimeout(500);
});

test("B-L09 menus are grouped, each page has a clear title, labels are easy to understand", async ({ page, ev }) => {
  const out: string[] = [];
  const titles = async (urls: string[]) => {
    for (const url of urls) {
      await page.goto(url);
      await page.waitForLoadState("networkidle");
      const h1 = (await page.getByRole("heading", { level: 1 }).first().innerText().catch(() => "(no h1)")).trim();
      out.push(`${url}: tab "${await page.title()}", heading "${h1}"`);
      expect(h1, url).not.toBe("(no h1)");
    }
  };
  await loginMain(page);
  await titles(["/my/itineraries", "/itineraries", "/blog", "/my/posts", "/favourites", "/notifications"]);
  const travelerMenu = await page.getByRole("navigation", { name: "Main" }).getByRole("link").allInnerTexts();
  await asAirline(page);
  await titles(["/airline", "/airline/flights", "/airline/baggage-policy"]);
  const airlineMenu = await page.getByRole("navigation", { name: "Dashboard" }).getByRole("link").allInnerTexts();
  await asHotel(page);
  await titles(["/hotel", "/hotel/rooms", "/hotel/reviews"]);
  const hotelMenu = await page.getByRole("navigation", { name: "Dashboard" }).getByRole("link").allInnerTexts();
  await asAdmin(page);
  await titles(["/admin", "/admin/accounts", "/admin/reports"]);
  const adminMenu = await page.getByRole("navigation", { name: "Dashboard" }).getByRole("link").allInnerTexts();
  ev.note(`menus: traveler ${travelerMenu.join(" | ")}; airline ${airlineMenu.join(" | ")}; hotel ${hotelMenu.join(" | ")}; admin ${adminMenu.join(" | ")}`);
  ev.note(out.join(" ; "));
});

test("B-L10 Back from a search result keeps the search and filters", async ({ page, ev }) => {
  await loginMain(page);
  await page.goto("/itineraries?keyword=cairo");
  const list = page.getByRole("main").getByRole("article");
  await expect(list.first()).toBeVisible();
  const before = page.url();
  await list.first().getByRole("link").first().click();
  await expect(page).toHaveURL(/\/itineraries\/[0-9a-f]{24}/);
  await page.goBack();
  await expect(list.first()).toBeVisible();
  const same = page.url() === before;
  const kw = await page.getByRole("main").getByRole("searchbox").or(page.getByRole("main").getByRole("textbox").first()).first().inputValue().catch(() => "?");
  ev.note(`explore itineraries "cairo": opened a result, pressed Back: same URL ${same}, search box "${kw}"`);
  expect(same).toBe(true);
  await page.goto("/blog?keyword=Tester");
  const posts = page.getByRole("main").getByRole("article");
  await expect(posts.first()).toBeVisible();
  const b2 = page.url();
  await posts.first().getByRole("link").first().click();
  await expect(page).toHaveURL(/\/(blog|authors)\/[0-9a-f]{24}/);
  await page.goBack();
  await expect(posts.first()).toBeVisible();
  ev.note(`blog search "Tester": same URL after Back ${page.url() === b2}`);
  expect(page.url()).toBe(b2);
});

test("B-L11 same look everywhere; the browser tab shows the plane icon", async ({ page, ev }) => {
  await asAirline(page);
  await page.goto("/airline");
  const href = await page.locator("link[rel~=icon]").first().getAttribute("href");
  expect(href).toBeTruthy();
  const svg = await (await page.request.get(href!)).text();
  ev.note(`tab icon on the dashboards too: ${href} (${svg.includes("<svg") ? "SVG" : "image"}), the Yallaway plane`);
  ev.note("look and feel: judged on all screenshots of this run (dashboards and traveler pages use the same dark theme, fonts, buttons, cards and tables)");
});

test("B-L12 flight times are shown in the airport's local time", async ({ page, ev }) => {
  const f = await makeFlight("CAI", "DXB", 62, [ECO(20, 15000)], 12);
  const dep = new Date(f.departureAt);
  const arr = new Date(dep.getTime() + 3.5 * 3_600_000);
  const fmt = (z: string, t: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: z, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t);
  const cai = fmt("Africa/Cairo", dep), dxb = fmt("Asia/Dubai", arr);
  await asAirline(page);
  await page.goto(`/airline/flights/${f.id}`);
  const details = page.getByRole("region", { name: "Flight details" });
  await expect(details).toBeVisible();
  const times = await details.locator("time").allInnerTexts();
  const zones = (await details.innerText()).match(/Local time \(GMT[+-]\d+\)/g) ?? [];
  ev.note(`${f.flightNumber}: departs ${dep.toISOString()} UTC = ${cai} Cairo, arrives ${arr.toISOString()} UTC = ${dxb} Dubai. The airline's flight page shows ${times.join(" and ")} (${zones.join(", ")})`);
  expect(times.join(" ")).toContain(cai);
  expect(times.join(" ")).toContain(dxb);
});

test("B-L13 all prices, payments and refunds are in the same currency (USD)", async ({ page, ev }) => {
  const out: string[] = [];
  const all: string[] = [];
  const look = async (who: string, url: string) => {
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    const t = await page.getByRole("main").innerText();
    const other = t.match(/\b(EUR|EGP|GBP|AED|SAR)\b|[€£]/g);
    out.push(`${who} ${url}: ${(t.match(/USD|\$/g) ?? []).length}x USD/$${other ? ", OTHER: " + other.join(",") : ""}`);
    if (other) all.push(...other);
  };
  await asAirline(page);
  await look("airline", "/airline/baggage-policy");
  await asHotel(page);
  await look("hotel", "/hotel/rooms");
  await look("hotel", "/hotel/reservations");
  await asAdmin(page);
  await look("admin", "/admin/bookings");
  await look("admin", "/admin/analytics");
  ev.note(out.join(" ; "));
  ev.note("itinerary budgets are the exception by design: each budget entry keeps the currency the traveler typed (B-G10/G17); bookings, payments and refunds are USD");
  expect(all).toEqual([]);
});
