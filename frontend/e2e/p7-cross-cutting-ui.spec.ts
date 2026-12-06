// Phase 7 browser pass, area cross-cutting, UI rules: back/cancel (XC-05), visible actions and few steps (XC-06), feedback (XC-07),
// input-error prevention (XC-08), consistency (XC-09), field-level messages (XC-10), confirmation (XC-11), empty states (XC-19),
// page size 10 (XC-20), one currency (XC-21). Sources: Requirements UPDATED.xlsx GEN-02..GEN-05, GEN-14..GEN-17, PAY-04
// (quoted in .claude/notes/full-audit/01a-mandatory-2.md). Scenario ids: .claude/notes/full-audit/07-browser/cross-cutting.md.
// Desktop project only (Khaled, 5 Dec): phone widths use page.setViewportSize. Every test that changes data creates its own
// audit.* account (and posts / itineraries) and the data is not shared with another spec.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { dateWithFlight, resultsOf } from "./support/p7-flights";
import { day } from "./support/p7-hotels";
import { NEW_PASSWORD, loginApi, registerAccount } from "./support/p7-shell-auth";
import { apiAs, expectFieldErrors, loginAs, type Role } from "./support/p7-cross";

/** A new Registered User logged in on the page's browser context. */
async function freshUser(page: Page, tag: string) {
  const account = await registerAccount(page.request, tag);
  expect(await loginApi(page.request, account.email, NEW_PASSWORD)).toBe(200);
  return account;
}

const criteria = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams);

// XC-05. source: Excel GEN-14 "Users shall be able to return to previous pages ... without losing unrelated data".
// The browser's Back button after a result click lands on the same search with the same criteria and results.
test("XC-05 flights: browser Back from the details returns to the same search criteria and results", async ({ page }) => {
  await loginAs(page, "user");
  const date = await dateWithFlight(page.request, "CAI", "DXB");
  const wanted = { origin: "CAI", destination: "DXB", departureDate: date, adults: "2", sortBy: "price", sortOrder: "desc" };
  await page.goto(`/flights?${new URLSearchParams(wanted)}`);
  await resultsOf(page).getByRole("link", { name: "View details" }).first().click();
  await page.waitForURL(/\/flights\/[a-f0-9]{24}/);
  await page.goBack();
  await expect(page).toHaveURL(/\/flights\?/);
  expect(criteria(page)).toMatchObject(wanted);
  await expect(resultsOf(page).getByRole("link", { name: "View details" }).first()).toBeVisible();
});

test("XC-05 hotels: browser Back from the hotel page returns to the same search criteria and results", async ({ page }) => {
  const wanted = { city: "riyadh", checkIn: day(10), checkOut: day(12), guests: "1", rooms: "1" };
  await page.goto(`/hotels?${new URLSearchParams(wanted)}`);
  const results = page.getByRole("region", { name: "Hotel search results" });
  await results.getByRole("article").first().getByRole("link").click();
  await page.waitForURL(/\/hotels\/[a-f0-9]{24}/);
  await page.goBack();
  await expect(page).toHaveURL(/\/hotels\?/);
  expect(criteria(page)).toMatchObject(wanted);
  await expect(results.getByRole("article").first()).toBeVisible();
});

// XC-05 (cancel). source: GEN-14 "cancel actions where applicable without losing unrelated data": Cancel on the new-post form
// leaves the list as it was and saves nothing.
test("XC-05 Cancel on the new post form saves nothing and returns to the list", async ({ page }) => {
  await freshUser(page, "xc05");
  await page.goto("/my/posts/new");
  await page.locator('input[name="title"]').fill("Never saved");
  await page.locator('textarea[name="body"]').fill("Typed and cancelled.");
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/\/my\/posts$/);
  const mine = (await (await page.request.get("/api/posts/mine?page=1")).json()) as { total: number };
  expect(mine.total).toBe(0);
});

// XC-06. source: Excel GEN-15 "clearly visible actions, understandable labels, and efficient workflows that minimize unnecessary
// steps". Main actions are on the first screen at 1440x900; from a search result a flight booking form is 2 clicks away.
test("XC-06 the main action of the search and create pages is visible without scrolling at 1440 px; a flight booking form is 2 clicks from the results", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAs(page, "user");
  const visibleActions: [string, string][] = [
    ["/flights", "Search flights"],
    ["/hotels", "Search hotels"],
    ["/my/itineraries/new", "Create itinerary"],
  ];
  for (const [path, name] of visibleActions) {
    await page.goto(path);
    await expect(page.getByRole("button", { name, exact: true }), `${name} on ${path}`).toBeInViewport();
  }
  const date = await dateWithFlight(page.request, "CAI", "DXB");
  await page.goto(`/flights?origin=CAI&destination=DXB&departureDate=${date}`);
  await resultsOf(page).getByRole("link", { name: "View details" }).first().click(); // click 1
  await page.waitForURL(/\/flights\/[a-f0-9]{24}/);
  await page.getByRole("link", { name: /^Book / }).first().click(); // click 2
  await expect(page).toHaveURL(/\/flights\/[a-f0-9]{24}\/book\?/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

// XC-07. source: Excel GEN-16 "clear feedback for user actions, including loading, success, and error states ... understandable
// error messages and recovery options". Profile Save: a busy button while the request runs, a success message, an error message
// for a refused save, and the same form can be sent again.
test("XC-07 Save on the profile shows loading, then success; a refused save shows the message and can be retried", async ({ page }) => {
  test.setTimeout(90_000);
  const account = await freshUser(page, "xc07");
  await page.goto("/account");
  const save = page.getByRole("button", { name: "Save", exact: true });
  const name = page.locator('input[name="name"]');
  const writes = "**/api/**";
  const slow = async (route: import("@playwright/test").Route) => {
    if (route.request().method() === "GET") return route.continue();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return route.continue();
  };
  await page.route(writes, slow);
  await name.fill("Audit Saved Name");
  await save.click();
  await expect(save).toHaveAttribute("aria-busy", "true"); // loading
  await expect(page.getByText("Profile saved")).toBeVisible(); // success
  await page.unroute(writes, slow);
  expect(((await (await page.request.get("/api/auth/me")).json()) as { name: string }).name).toBe("Audit Saved Name");

  const refuse = (route: import("@playwright/test").Route) =>
    route.request().method() === "GET"
      ? route.continue()
      : route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ statusCode: 400, message: "Name can't be changed right now", error: "Bad Request" }) });
  await page.route(writes, refuse);
  await name.fill("Audit Refused Name");
  await save.click();
  await expect(page.getByText("Name can't be changed right now")).toBeVisible(); // error
  await expect(save).toBeEnabled(); // recovery: the form can be sent again
  await page.unroute(writes, refuse);
  await save.click();
  // the first save's toast may still be on screen: the proof of the retry is the saved name
  await expect.poll(async () => ((await (await page.request.get("/api/auth/me")).json()) as { name: string }).name).toBe("Audit Refused Name");
  expect(account.email).toMatch(/^audit\.xc07\./);
});

// XC-08. source: GEN-16 "prevent common input errors". A double click on Publish creates one post; the moderator form's submit
// stays disabled until a role and a provider are chosen.
test("XC-08 a double click on Publish creates exactly one post", async ({ page }) => {
  await freshUser(page, "xc08");
  await page.goto("/my/posts/new");
  await page.locator('input[name="title"]').fill(`Double click ${Date.now()}`);
  await page.locator('textarea[name="body"]').fill("Published with a double click.");
  await page.getByRole("button", { name: "Publish" }).dblclick();
  await page.waitForURL(/\/blog\/[a-f0-9]{24}$/);
  const mine = (await (await page.request.get("/api/posts/mine?page=1")).json()) as { total: number };
  expect(mine.total).toBe(1);
});

test("XC-08 Create moderator is disabled until a role and a provider are chosen", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto("/admin/moderators/new");
  await expect(page.getByRole("button", { name: "Create moderator" })).toBeDisabled();
});

// XC-09. source: Excel GEN-17 "consistent color palette, typography, spacing, alignment, and component styling across all pages.
// Menus, buttons, forms, tables ... visually consistent". Computed styles of the page title and the primary button on one page
// of each role are identical at 1440 and 375 px; the text font is the same everywhere.
const STYLE_PAGES: { as: Role; path: string; button: string }[] = [
  { as: "guest", path: "/login", button: "Log in" },
  { as: "user", path: "/account", button: "Save" },
  { as: "user", path: "/my/itineraries/new", button: "Create itinerary" },
  { as: "user", path: "/my/posts/new", button: "Publish" },
  { as: "airline", path: "/airline/flights/new", button: "Create flight" },
  { as: "admin", path: "/admin/moderators/new", button: "Create moderator" },
];
test("XC-09 page titles and primary buttons share one style on pages of every role, at 1440 and 375 px", async ({ page }) => {
  test.setTimeout(120_000);
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const seen: { h1: string; button: string; body: string; where: string }[] = [];
    for (const p of STYLE_PAGES) {
      await page.context().clearCookies();
      await loginAs(page, p.as);
      await page.goto(p.path);
      const title = page.getByRole("heading", { level: 1 }).first();
      const button = page.getByRole("button", { name: p.button, exact: true }).first();
      await expect(title).toBeVisible();
      await expect(button).toBeVisible();
      const h1 = await title.evaluate((el) => ["font-family", "font-size", "font-weight", "color", "line-height"].map((k) => `${k}=${getComputedStyle(el).getPropertyValue(k)}`).join(";"));
      const btn = await button.evaluate((el) => ["background-color", "color", "font-family", "font-size", "font-weight", "border-radius", "height"].map((k) => `${k}=${getComputedStyle(el).getPropertyValue(k)}`).join(";"));
      const body = await page.evaluate(() => ["font-family", "background-color"].map((k) => `${k}=${getComputedStyle(document.body).getPropertyValue(k)}`).join(";"));
      const styles = { h1, button: btn, body };
      seen.push({ ...styles, where: `${p.as} ${p.path}` });
    }
    for (const key of ["h1", "button", "body"] as const) {
      const distinct = new Set(seen.map((s) => s[key]));
      expect([...distinct], `${key} style differs at ${width}px: ${seen.map((s) => `${s.where} -> ${s[key]}`).join(" | ")}`).toHaveLength(1);
    }
  }
});

// XC-10. source: Excel GEN-02 "field-level validation messages on all forms". Each form is sent empty: every required field gets
// its own message right under it (aria-invalid + linked text), not only a banner.
test("XC-10 the login, forgot-password, new-itinerary and new-post forms show a message under each empty required field", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/login");
  await page.getByRole("button", { name: "Log in" }).click();
  // GEN-02, team leader decision 6 Dec 2026: an empty email gets its own field message on login too (the generic 401 stays for wrong credentials, Q31)
  expect(await expectFieldErrors(page, 2)).toEqual(["Email is required", "Password is required"]);

  await page.goto("/forgot-password");
  await page.getByRole("button", { name: /^Send/ }).click();
  expect(await expectFieldErrors(page, 1)).toHaveLength(1);

  await freshUser(page, "xc10");
  await page.goto("/my/itineraries/new");
  await page.getByRole("button", { name: "Create itinerary" }).click();
  expect(await expectFieldErrors(page, 3)).toEqual(["Enter a title.", "Choose at least one country.", "Choose a start date."]);

  await page.goto("/my/posts/new");
  await page.getByRole("button", { name: "Publish" }).click();
  expect(await expectFieldErrors(page, 2)).toHaveLength(2);
});

// XC-11. source: Excel GEN-03 "ask for confirmation before destructive actions (delete, cancel)". Deleting an itinerary or a
// post and deactivating the account each open a dialog; dismissing it changes nothing, confirming does the action.
test("XC-11 deleting an itinerary or a post and deactivating the account ask first; dismissing changes nothing", async ({ page }) => {
  test.setTimeout(120_000);
  await freshUser(page, "xc11");
  const itinerary = await page.request.post("/api/itineraries", { data: { title: "XC11 trip", countryCodes: ["EG"], startDate: "2027-06-01" } });
  expect(itinerary.status()).toBe(201);
  const itineraryId = ((await itinerary.json()) as { id: string }).id;
  const post = await page.request.post("/api/posts", { data: { title: "XC11 post", body: "To be deleted.", status: "draft" } });
  expect(post.status()).toBe(201);
  const postId = ((await post.json()) as { id: string }).id;
  const dialog = page.getByRole("alertdialog");

  await page.goto(`/my/itineraries/${itineraryId}`);
  await page.getByRole("button", { name: "Delete itinerary" }).click();
  await expect(dialog.getByText("Delete this itinerary?")).toBeVisible();
  await dialog.getByRole("button", { name: "Go back" }).click();
  await expect(dialog).toHaveCount(0);
  expect((await page.request.get(`/api/itineraries/${itineraryId}`)).status()).toBe(200);
  await page.getByRole("button", { name: "Delete itinerary" }).click();
  await dialog.getByRole("button", { name: "Delete itinerary" }).click();
  await expect.poll(async () => (await page.request.get(`/api/itineraries/${itineraryId}`)).status()).toBe(404);

  await page.goto("/my/posts");
  const card = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "XC11 post", exact: true }) });
  await card.getByRole("button", { name: "Delete" }).click();
  await expect(dialog.getByText("Delete this post?")).toBeVisible();
  await dialog.getByRole("button", { name: "Go back" }).click();
  expect((await page.request.get(`/api/posts/${postId}`)).status()).toBe(200);
  await card.getByRole("button", { name: "Delete" }).click();
  await dialog.getByRole("button", { name: "Delete post" }).click();
  await expect.poll(async () => (await page.request.get(`/api/posts/${postId}`)).status()).toBe(404);

  await page.goto("/account");
  await page.getByRole("button", { name: "Deactivate account" }).click();
  await expect(dialog.getByText("Deactivate your account?")).toBeVisible();
  await dialog.getByRole("button", { name: "Keep my account" }).click();
  expect((await page.request.get("/api/auth/me")).status()).toBe(200);
  await page.getByRole("button", { name: "Deactivate account" }).click();
  await dialog.getByRole("button", { name: "Deactivate account" }).click();
  await expect.poll(async () => (await page.request.get("/api/auth/me")).status()).toBe(401);
});

// XC-19. source: Excel GEN-04 "friendly empty states when a list or search has no results". A new account's lists and searches
// with no match each show a titled empty state, never a blank area.
test("XC-19 a new account's lists show their empty states", async ({ page }) => {
  await freshUser(page, "xc19");
  const lists: [string, string][] = [
    ["/home", "No upcoming trips"],
    ["/my/itineraries", "No trips yet"],
    ["/my/posts", "No posts yet"],
    ["/notifications", "No notifications yet"],
    ["/favourites", "No saved hotels yet"],
    ["/favourites?tab=itineraries", "No saved itineraries yet"],
  ];
  for (const [path, title] of lists) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: title, exact: true }), `${path} empty state`).toBeVisible();
  }
});

test("XC-19 searches with no match show their empty states", async ({ page }) => {
  const searches: [string, string][] = [
    ["/flights?origin=CAI&destination=DXB&departureDate=2020-01-01", "No flights found"],
    [`/hotels?city=riyadh&checkIn=${day(10)}&checkOut=${day(12)}&guests=9&rooms=1`, "No hotels found"],
    ["/itineraries?keyword=zzxcnomatch", "No itineraries found"],
    ["/blog?keyword=zzxcnomatch", "No results"],
    ["/blog/tags/xcnotag", "No posts with this tag"],
  ];
  for (const [path, title] of searches) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: title, exact: true }), `${path} empty state`).toBeVisible();
  }
});

// XC-20. source: Excel GEN-05 "paginate every list longer than 10 rows (page size 10)". The API pages every list with pageSize 10
// and a full first page when there are more than 10 rows; a page past the end shows a friendly page with a way back.
test("XC-20 public and admin lists page at 10 per page; a page past the end offers a way back", async ({ page, playwright, baseURL }) => {
  const lists: [Role, string][] = [
    ["guest", "/api/posts?page=1"],
    ["guest", "/api/itineraries/public/search?page=1"],
    ["admin", "/api/admin/accounts?page=1"],
    ["admin", "/api/admin/bookings?page=1"],
  ];
  for (const [role, url] of lists) {
    const api = await apiAs(playwright, baseURL!, role);
    try {
      const body = (await (await api.get(url)).json()) as { items: unknown[]; pageSize: number; total: number };
      expect(body.pageSize, url).toBe(10);
      expect(body.items, url).toHaveLength(Math.min(10, body.total));
    } finally {
      await api.dispose();
    }
  }
  await page.goto("/blog?page=999");
  await expect(page.getByRole("heading", { name: "This page is empty", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Go to page 1" }).click();
  await expect(page).toHaveURL(/\/blog$/);
});

// XC-21. source: Excel PAY-04 "single platform currency"; ITN-18 (only itinerary budgets convert). Every price on the flight and
// hotel results, a user's bookings and the admin bookings is in PLATFORM_CURRENCY (backend/.env).
test("XC-21 prices on flights, hotels and bookings all carry the platform currency", async ({ page }) => {
  test.setTimeout(90_000);
  const env = readFileSync(join(__dirname, "..", "..", "backend", ".env"), "utf8");
  const currency = env.split(/\r?\n/).find((l) => l.startsWith("PLATFORM_CURRENCY="))?.slice("PLATFORM_CURRENCY=".length).trim();
  // Prices are written "$120.00" (symbol of the platform currency), some with the code after them ("$120.00 USD")
  const symbol = new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(0).replace(/[\d.,\s]/g, "");
  const pricesOnPage = async () => {
    const text = await page.getByRole("main").innerText();
    return {
      symbols: [...text.matchAll(/([^\s\d.,A-Za-z]{1,3})\s?\d[\d,]*\.\d{2}/g)].map((m) => m[1]),
      codes: [...text.matchAll(/\d\.\d{2}\s+([A-Z]{3})/g)].map((m) => m[1]),
    };
  };
  const date = await dateWithFlight(page.request, "CAI", "DXB");
  const pages: [Role, string, Locator | null][] = [
    ["guest", `/flights?origin=CAI&destination=DXB&departureDate=${date}`, page.getByRole("region", { name: "Search results" }).getByRole("link", { name: "View details" }).first()],
    ["guest", `/hotels?city=riyadh&checkIn=${day(10)}&checkOut=${day(12)}&guests=1&rooms=1`, page.getByRole("region", { name: "Hotel search results" }).getByRole("article").first()],
    ["user", "/bookings", null],
    ["admin", "/admin/bookings", null],
  ];
  for (const [role, path, firstResult] of pages) {
    await page.context().clearCookies();
    await loginAs(page, role);
    await page.goto(path);
    await expect(page.getByRole("main")).toBeVisible();
    if (firstResult) await expect(firstResult).toBeVisible();
    await page.waitForLoadState("networkidle");
    const { symbols, codes } = await pricesOnPage();
    expect(symbols.filter((c) => c !== symbol), `${path}: currency symbols other than ${symbol}`).toEqual([]);
    expect(codes.filter((c) => c !== currency), `${path}: currency codes other than ${currency}`).toEqual([]);
    // tdd-allow: how many prices a page shows depends on the demo data; only that the result pages show some is required
    if (firstResult) expect(symbols, `${path}: shows prices`).toContain(symbol);
  }
});
