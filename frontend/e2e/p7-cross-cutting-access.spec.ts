// Phase 7 browser pass, area cross-cutting: every route per role (XC-01, XC-02), menus (XC-04), session storage and cookies
// (XC-13, XC-17), API error shape (XC-12) and rules the backend must enforce without the UI (XC-18).
// Sources: Requirements UPDATED.xlsx GEN-13, GEN-14, GEN-16, ACC-11, ACC-19 and the role table of Project description updated
// section 4 (quoted in .claude/notes/full-audit/01a-mandatory-2.md and 01d-rules.md). Scenario ids come from
// .claude/notes/full-audit/07-browser/cross-cutting.md. Desktop project only (Khaled, 5 Dec): nothing here needs a phone.
// Data: read-only demo accounts (demo.user, demo.airline, demo.hotel.cairo, the admin) for the page crawl; XC-18 creates its
// own audit.* accounts, itinerary and posts and deletes them again.
import { expect, test } from "@playwright/test";
import { demoPassword } from "./support/login";
import { png } from "./support/p7-hotels";
import { NEW_PASSWORD, registerAccount, loginApi } from "./support/p7-shell-auth";
import { EMAIL, ROLES, ROUTES, apiAs, expected, loginAs, sampleIds, visit, watchProblems, type Role } from "./support/p7-cross";
import { loginOwn, sharedAirline } from "./support/p7-airline";

const HOME: Record<Exclude<Role, "guest">, string> = { user: "/home", airline: "/airline", hotel: "/hotel", admin: "/admin" };

// XC-01 + XC-02. source: Excel GEN-16 (no broken page), GEN-13 "authorisation shall be enforced by the backend regardless of
// frontend checks", ACC-11; Desc section 4 role table (a "yes" only in one column), Desc 8.8 "Client-side route protection alone is
// insufficient". A guest on a protected page is sent to /login, a wrong role to /forbidden; the forbidden page holds no data.
for (const role of ROLES) {
  test(`XC-01 XC-02 ${role}: every page route answers as the role table says, with no 5xx, no page error and no blank page`, async ({ page, playwright, baseURL }) => {
    test.setTimeout(480_000); // about 45 routes, each may wait up to 20 s for its redirect
    const ids = await sampleIds(playwright, baseURL!);
    await loginAs(page, role);
    const seen = watchProblems(page);
    const matrix: string[] = [];
    const wrong: string[] = [];
    for (const route of ROUTES) {
      const path = typeof route.path === "string" ? route.path : route.path(ids);
      if (path === null) {
        matrix.push(`${route.access} (no demo data): skipped`);
        continue;
      }
      const before = seen.problems.length;
      const want = expected(role, route.access);
      const { outcome, status, finalPath } = await visit(page, path, want);
      matrix.push(`${path.split("?")[0]} -> ${outcome} (${status})`);
      if (want !== null && outcome !== want) wrong.push(`${path}: wanted ${want}, got ${outcome} at ${finalPath} (${status})`);
      if (outcome === "OPEN") {
        // a page that renders late is not blank: wait up to 10 s for its text (less than 20 characters is a blank page)
        const rendered = await expect.poll(async () => ((await page.locator("body").innerText()) ?? "").trim().length >= 20, { timeout: 10_000 }).toBe(true).then(() => true, () => false);
        if (!rendered) wrong.push(`${path}: blank page`);
      }
      if (outcome === "FORBIDDEN" || outcome === "LOGIN") {
        // "no data in HTML source for forbidden": the answer must not carry another demo account's data
        const html = await page.content();
        for (const [who, email] of Object.entries(EMAIL)) if (who !== role && html.includes(email)) wrong.push(`${path}: the ${outcome} page holds the data of ${who}`);
      }
      wrong.push(...seen.problems.slice(before).map((p) => `${path}: ${p}`));
    }
    test.info().annotations.push({ type: `XC-02 matrix ${role}`, description: matrix.join(" | ") });
    expect(wrong, `${role}: ${wrong.join("; ")}`).toEqual([]);
  });
}

// XC-02 (API side). source: ACC-11 "unauthorised ... resources are rejected with 403/404", GEN-13 role authorisation on direct API
// calls; Desc 4 "manages platform accounts / inspects bookings / reviews audit logs": admin only. The matching admin API answers
// 401 without a session and 403 to every other role.
test("XC-02 the admin API answers 401 to a guest and 403 to a user, an airline moderator and a hotel moderator", async ({ playwright, baseURL }) => {
  for (const role of ["guest", "user", "airline", "hotel"] as const) {
    const api = await apiAs(playwright, baseURL!, role);
    try {
      for (const url of ["/api/admin/accounts", "/api/admin/bookings", "/api/admin/analytics", "/api/admin/providers"]) {
        expect((await api.get(url)).status(), `${role} ${url}`).toBe(role === "guest" ? 401 : 403);
      }
    } finally {
      await api.dispose();
    }
  }
});

// XC-04. source: Excel GEN-14 "correctly structured menus, and intuitive navigation"; Desc 4 role table (each role's pages).
// Each role's menu holds only its own pages, every item opens a real page and the current page is marked (aria-current).
const NAMES = { guest: "Main", user: "Main", airline: "Dashboard", hotel: "Dashboard", admin: "Dashboard" } as const;
// number of menu items per role (lib/nav.ts: GUEST_NAV, USER_NAV, DASHBOARD_NAV)
const MENU_SIZE = { guest: 4, user: 7, airline: 5, hotel: 7, admin: 8 } as const;
const OTHER_AREA = /^\/(admin|airline|hotel)(\/|$)/;
for (const role of ROLES) {
  test(`XC-04 ${role}: the menu lists only that role's pages, every item opens, the current page is marked`, async ({ page, browser, baseURL }) => {
    test.setTimeout(120_000);
    // airline: the worker's own airline, not Demo Air. /airline loads every Scheduled flight of the airline and Demo Air keeps
    // gaining flights from other specs, so its overview got slower on every run (full run 2: over 2 minutes).
    if (role === "airline") await loginOwn(page.request, await sharedAirline(browser, baseURL));
    else await loginAs(page, role);
    const start = role === "guest" ? "/" : HOME[role];
    await page.goto(start);
    const nav = page.getByRole("navigation", { name: NAMES[role], exact: true }).filter({ visible: true });
    await expect(nav.getByRole("link").first()).toBeVisible();
    const links = await nav.getByRole("link").evaluateAll((els) => els.map((a) => ({ label: (a.textContent ?? "").trim(), href: a.getAttribute("href") ?? "" })));
    expect(links, `${role} menu items`).toHaveLength(MENU_SIZE[role]);
    for (const link of links) {
      if (role === "guest" || role === "user") expect(link.href, `${role} menu item ${link.label}`).not.toMatch(OTHER_AREA);
      else expect(link.href, `${role} menu item ${link.label}`).toMatch(role === "airline" ? /^\/airline(\/|$)/ : role === "hotel" ? /^\/hotel(\/|$)/ : /^\/admin(\/|$)/);
    }
    expect(new Set(links.map((l) => l.href)).size, "no duplicate menu items").toBe(links.length);
    for (const link of links) {
      await page.goto(start);
      await page.getByRole("navigation", { name: NAMES[role], exact: true }).filter({ visible: true }).getByRole("link", { name: link.label, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${link.href.replace(/[/.]/g, "\\$&")}(\\?.*)?$`), { timeout: 30_000 });
      await expect(page.getByRole("main")).toBeVisible();
      await expect(page.getByRole("heading", { name: "We can’t find that page" })).toHaveCount(0);
      const current = page.getByRole("navigation", { name: NAMES[role], exact: true }).filter({ visible: true }).locator('[aria-current="page"]');
      await expect(current, `current page marked on ${link.href}`).toHaveCount(1);
      await expect(current).toHaveText(link.label);
    }
    if (role !== "guest") {
      // the account menu is the same grouped list for every logged-in role, Favourites only for the Registered User (BON-02)
      await page.getByRole("button", { name: /^Account menu for / }).click();
      for (const item of ["Profile", "Change password", "Notifications", "Log out"]) await expect(page.getByRole("menuitem", { name: item })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "Favourites" })).toHaveCount(role === "user" ? 1 : 0);
    }
  });
}

// XC-12. source: Desc 6.7 "server-side validation and consistent error responses", GEN-13; 02-backend-auth UNSURE (error shape).
// An unknown API route and a broken JSON body answer with a JSON error (statusCode + message) and no stack trace or file path.
test("XC-12 an unknown API route and a broken JSON body get a consistent JSON error without a stack trace", async ({ request }) => {
  const unknown = await request.get("/api/xc-no-such-route");
  expect(unknown.status()).toBe(404);
  expect(((await unknown.json()) as { message: string }).message).toBe("Cannot GET /api/xc-no-such-route");
  const broken = await request.post("/api/auth/login", { headers: { "content-type": "application/json" }, data: "{broken json" });
  expect(broken.status()).toBe(400);
  for (const res of [unknown, broken]) {
    expect(res.headers()["content-type"]).toContain("application/json");
    const text = await res.text();
    const body = JSON.parse(text) as { statusCode?: number; message?: unknown };
    expect(body.statusCode, "statusCode in the error body").toBe(res.status());
    // tdd-allow: the message text of a broken JSON body is the parser's text, not in the source (Q0)
    expect(typeof body.message === "string" || Array.isArray(body.message), "message in the error body").toBe(true);
    // tdd-allow: absence of any stack trace or file path cannot be an exact value
    expect(text).not.toMatch(/node_modules|\.ts:\d+|\bat .*\(.*\)|"stack"/);
  }
});

// XC-13. source: Excel ACC-19 "Access and refresh tokens shall be issued as httpOnly, Secure, SameSite cookies" (SameSite value and
// the Secure flag on http://localhost are not in the source: not in source (Q0), pinned as the code sets them: Strict + Secure).
test("XC-13 login sets every cookie httpOnly, Secure and SameSite; no token is in the response body", async ({ page, context }) => {
  const res = await page.request.post("/api/auth/login", { data: { email: EMAIL.user, password: demoPassword() } });
  expect(res.status()).toBe(200);
  // the answer also clears an old access_token cookie of path /api (Expires 1970): it is not a new token
  const cookies = res.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie" && !h.value.includes("Expires=Thu, 01 Jan 1970")).map((h) => h.value);
  expect(cookies, "Set-Cookie headers: access + refresh token (ACC-19)").toHaveLength(2);
  for (const cookie of cookies) {
    expect(cookie, cookie.split("=")[0]).toMatch(/;\s*HttpOnly/i);
    expect(cookie, cookie.split("=")[0]).toMatch(/;\s*Secure/i);
    expect(cookie, cookie.split("=")[0]).toMatch(/;\s*SameSite=Strict/i); // not in source (Q0): Strict is what the code sets
  }
  const body = await res.text();
  for (const cookie of cookies) expect(body, "token not in the body").not.toContain(cookie.split(";")[0].split("=").slice(1).join("="));
  // tdd-allow: absence of any token field name cannot be an exact value
  expect(body).not.toMatch(/accessToken|refreshToken|"token"/i);
  for (const stored of await context.cookies()) expect(stored.httpOnly, `cookie ${stored.name} is httpOnly`).toBe(true);
});

// XC-17. source: Excel ACC-19 "shall not store authentication tokens or user credentials in localStorage, sessionStorage or any
// other JavaScript-accessible storage ... the frontend shall obtain the current user from an /auth/me endpoint".
for (const role of ["user", "airline", "hotel", "admin"] as const) {
  test(`XC-17 ${role}: nothing secret in localStorage, sessionStorage or document.cookie; the header gets the user from /api/auth/me`, async ({ page, context, playwright, baseURL }) => {
    const ids = await sampleIds(playwright, baseURL!);
    await loginAs(page, role);
    // an ISR page is the same HTML for everybody: the browser must ask /api/auth/me for the visitor (docs/RENDERING.md)
    const me = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/me");
    await page.goto(ids.postId ? `/blog/${ids.postId}` : "/");
    expect((await me).status()).toBe(200);
    await expect(page.getByRole("button", { name: /^Account menu for / })).toBeVisible();
    const dump = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, cookie: document.cookie }));
    const secrets = (await context.cookies()).map((c) => c.value).filter((v) => v.length > 8);
    expect(secrets, "the access and the refresh cookie").toHaveLength(2);
    for (const secret of secrets) expect(dump).not.toContain(secret);
    expect(dump.toLowerCase()).not.toContain(demoPassword().toLowerCase());
    // tdd-allow: absence of any JWT cannot be an exact value
    expect(dump).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\./); // no JWT
    const visible = await page.evaluate(() => document.cookie);
    for (const cookie of await context.cookies()) expect(visible, `cookie ${cookie.name} is hidden from scripts`).not.toContain(`${cookie.name}=`);
  });
}

// XC-18. source: Excel GEN-13 "All validation, business rules and authorisation shall be enforced by the backend regardless of
// frontend checks"; ITN-01 title max 100, ITN-14 budget "non-negative", GEN-08 "up to 5 images per post", ACC-11 403/404 for
// foreign resources. Each request is sent straight to the API, as Swagger would. Own accounts, itinerary and posts, deleted at the end.
test("XC-18 direct API calls: 101-char title, negative budget, 6th image, another user's booking and post are all refused", async ({ playwright, baseURL }) => {
  test.setTimeout(120_000);
  const owner = await playwright.request.newContext({ baseURL });
  const other = await playwright.request.newContext({ baseURL });
  const made: { itinerary?: string; post?: string } = {};
  try {
    const a = await registerAccount(owner, "xc18a");
    const b = await registerAccount(other, "xc18b");
    expect(await loginApi(owner, a.email, NEW_PASSWORD)).toBe(200);
    expect(await loginApi(other, b.email, NEW_PASSWORD)).toBe(200);

    // ITN-01: a title of 101 characters is rejected, 100 accepted
    const tooLong = await owner.post("/api/itineraries", { data: { title: "T".repeat(101), countryCodes: ["EG"], startDate: "2027-06-01" } });
    expect(tooLong.status(), "101-char title").toBe(400);
    const ok = await owner.post("/api/itineraries", { data: { title: "T".repeat(100), countryCodes: ["EG"], startDate: "2027-06-01" } });
    expect(ok.status(), "100-char title").toBe(201);
    made.itinerary = ((await ok.json()) as { id: string }).id;

    // ITN-14: a negative amount is rejected, 0 accepted
    const day = await owner.post(`/api/itineraries/${made.itinerary}/days`, { data: { cityId: "cairo" } });
    expect(day.status()).toBe(201);
    const dayId = ((await day.json()) as { id: string }).id;
    const budget = (amount: number) => owner.post(`/api/itineraries/${made.itinerary}/days/${dayId}/budgets`, { data: { category: "food", amount, currency: "EGP" } });
    expect((await budget(-1)).status(), "negative budget").toBe(400);
    expect((await budget(0)).status(), "budget 0").toBe(201);

    // ACC-11 + BLG-04: another user cannot edit or delete the owner's post
    const post = await owner.post("/api/posts", { data: { title: `XC18 ${Date.now()}`, body: "Direct API check.", status: "draft" } });
    expect(post.status()).toBe(201);
    made.post = ((await post.json()) as { id: string }).id;
    expect([403, 404], "edit another user's post").toContain((await other.patch(`/api/posts/${made.post}`, { data: { title: "hijacked" } })).status());
    expect([403, 404], "delete another user's post").toContain((await other.delete(`/api/posts/${made.post}`)).status());
    expect(((await (await owner.get(`/api/posts/${made.post}`)).json()) as { title: string }).title).toMatch(/^XC18 /);

    // BLG-10 / GEN-08: the 6th image of a post is rejected
    for (let n = 1; n <= 5; n++) {
      const added = await owner.post(`/api/posts/${made.post}/images`, { multipart: { image: png(n) } });
      expect(added.status(), `image ${n}`).toBe(201);
    }
    expect((await owner.post(`/api/posts/${made.post}/images`, { multipart: { image: png(6) } })).status(), "6th image").toBe(400);
    expect([403, 404], "image on another user's post").toContain((await other.post(`/api/posts/${made.post}/images`, { multipart: { image: png(7) } })).status());

    // ACC-11: the demo user's booking is not readable or cancellable by this account
    const demo = await apiAs(playwright, baseURL!, "user");
    try {
      const list = (await (await demo.get("/api/flight-bookings")).json()) as { items: { id: string }[] };
      if (list.items.length > 0) {
        const id = list.items[0].id;
        expect([403, 404], "read another user's flight booking").toContain((await other.get(`/api/flight-bookings/${id}`)).status());
        expect([403, 404], "cancel another user's flight booking").toContain((await other.post(`/api/flight-bookings/${id}/cancel`)).status());
      } else {
        test.info().annotations.push({ type: "XC-18", description: "demo.user has no flight booking: the foreign-booking check was skipped" });
      }
    } finally {
      await demo.dispose();
    }
  } finally {
    if (made.post) await owner.delete(`/api/posts/${made.post}`);
    if (made.itinerary) await owner.delete(`/api/itineraries/${made.itinerary}`);
    await owner.dispose();
    await other.dispose();
  }
});
