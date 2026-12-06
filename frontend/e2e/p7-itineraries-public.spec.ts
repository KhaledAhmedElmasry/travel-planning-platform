// Phase 7 browser pass, area itineraries: the shared search (/itineraries), the read-only public page, clone, report, hidden,
// deactivated author, other users' private itineraries, rendering and loading. Sources: Requirements UPDATED.xlsx ITN-20,
// ITN-21, ITN-18 (Q33, Q-fe-ITN-2), ACC-11, ACC-12, GEN-05, GEN-09, GEN-10, GEN-16 and description section 9
// (quoted in .claude/notes/full-audit/01a-mandatory-2.md). Scenario ids: 07-browser/itineraries.md.
// Data: every test makes its OWN accounts (audit.<tag>.<timestamp>) and itineraries (unique title token) and deletes them.
import { expect, test, type APIRequestContext } from "@playwright/test";
import { loginAsDemo } from "./support/login";
import { adminApi, guestApi } from "./support/p7-hotels";
import { addActivity, addBudget, base, createItinerary, getItinerary, makeTraveler, money, otherTraveler, removeAll, searchAll } from "./support/p7-itineraries";

const START = "2027-06-01";

/** Fixture of IT-24: one account with 11 public itineraries carrying the token, 1 private one. */
async function searchFixture(author: APIRequestContext, token: string) {
  const ids: Record<string, string> = {};
  for (let i = 1; i <= 9; i++) ids[`p${i}`] = (await createItinerary(author, { title: `${token} p${i}`, cities: ["cairo"], visibility: "public" })).id;
  ids.alpha = (await createItinerary(author, { title: `${token} alpha`, cities: ["cairo", "cairo", "cairo"], visibility: "public" })).id;
  ids.beta = (await createItinerary(author, { title: `${token} beta`, countryCodes: ["FR"], cities: ["paris"], visibility: "public" })).id;
  ids.secret = (await createItinerary(author, { title: `${token} secret`, cities: ["cairo"] })).id;
  return ids;
}

// source: ITN-21 scenarios 1-7, 14: keyword (title, country, city), min/max days, country, city filters; private never shown;
// empty state (my-itineraries... explore-itineraries.spec.ts:55); results page size 10 (GEN-05)
test("IT-24 a guest filters the shared search by keyword, days, country and city; 11 matches page as 10 + 1; private ones never show", async ({ page, playwright, isMobile }, info) => {
  test.setTimeout(180_000);
  const author = await otherTraveler(playwright, base(info), "it24");
  const token = `P7srch${Date.now()}`;
  const ids = await searchFixture(author, token);
  const idOf = (key: string) => ids[key];
  const open = async (query: string) => {
    await page.goto(`/itineraries?keyword=${token}${query}`);
    await expect(page.getByRole("heading", { level: 1, name: "Explore itineraries" })).toBeVisible();
  };
  try {
    // 11 public matches: 10 on page 1, 1 on page 2, never the private one
    await open("");
    await expect(page.getByRole("article")).toHaveCount(10);
    await expect(page.getByRole("article").getByRole("link", { name: /secret/ })).toHaveCount(0);
    await page.goto(`/itineraries?keyword=${token}&page=2`);
    await expect(page.getByRole("article")).toHaveCount(1);
    expect((await searchAll(page.request, `keyword=${token}`)).map((i) => i.id)).not.toContain(idOf("secret"));

    // the form: keyword + min days
    await open("");
    if (isMobile) await page.getByRole("button", { name: "Filters" }).click();
    await page.getByLabel("Min days").filter({ visible: true }).fill("2");
    await page.getByRole("button", { name: "Apply" }).filter({ visible: true }).click();
    await expect(page).toHaveURL(/minDays=2/);
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(page.getByRole("article").getByRole("link", { name: `${token} alpha` })).toBeVisible();

    // URL filters (the same query the form builds): max days, country, city, and a combination with no result
    await open("&maxDays=1");
    await expect(page.getByRole("article")).toHaveCount(10);
    await expect(page.getByRole("article").getByRole("link", { name: /alpha/ })).toHaveCount(0);
    await open("&country=FR");
    await expect(page.getByRole("article").getByRole("link")).toHaveText([`${token} beta`]);
    await open("&city=paris");
    await expect(page.getByRole("article").getByRole("link")).toHaveText([`${token} beta`]);
    await open("&minDays=2&maxDays=2");
    await expect(page.getByText("No itineraries found")).toBeVisible();

    // keyword matching a country name and a city name (API, all pages): our beta is found by "France" and "Paris"
    for (const word of ["France", "Paris"]) {
      expect((await searchAll(page.request, `keyword=${word}`)).map((i) => i.id), word).toContain(idOf("beta"));
    }
  } finally {
    await removeAll(author, Object.values(ids));
  }
});

async function publicFixture(playwright: Parameters<typeof otherTraveler>[0], baseURL: string, tag: string) {
  const author = await otherTraveler(playwright, baseURL, tag);
  const made = await createItinerary(author, { title: `P7 public ${Date.now()}`, cities: ["cairo", "dubai"], visibility: "public", startDate: START });
  await addActivity(author, made.id, made.dayIds[0], { name: "Public activity", cost: 10, currency: "USD" });
  await addBudget(author, made.id, made.dayIds[0], "food", 100);
  await addBudget(author, made.id, made.dayIds[1], "accommodation", 50);
  return { author, made };
}

// Budget: food 100 + accommodation 50 + activity cost 10 (counted under Activities, ITN-14) = 160.
// source: ITN-21 "view a public itinerary read-only with author, days, activities and budget"; ITN-20 "read-only to other users"
// (edit attempts by others refused; status not in source (Q0): 403 or 404 accepted, as ACC-11)
test("IT-25 a guest and another user see author, days, activities and budget with no edit controls; edit calls of another user are refused", async ({ page, browser, playwright }, info) => {
  const { author, made } = await publicFixture(playwright, base(info), "it25");
  const authorName = ((await (await author.get("/api/auth/me")).json()) as { name: string }).name;
  try {
    const checkRead = async (p: typeof page) => {
      await p.goto(`/itineraries/${made.id}`);
      await expect(p.getByRole("heading", { level: 1, name: made.title })).toBeVisible();
      await expect(p.getByRole("link", { name: authorName })).toBeVisible();
      await expect(p.getByRole("heading", { name: "Day 1" })).toBeVisible();
      await expect(p.getByRole("heading", { name: "Day 2" })).toBeVisible();
      await expect(p.getByRole("heading", { name: "Public activity" })).toBeVisible();
      await expect(p.getByRole("region", { name: "Budget" })).toContainText(money("USD", 160));
      await expect(p.getByRole("button", { name: /^(Save itinerary|Delete itinerary|Add day|Add activity|Add budget entry|Edit day)$/ })).toHaveCount(0);
      await expect(p.getByRole("textbox")).toHaveCount(0);
    };
    const guest = await (await browser.newContext({ baseURL: base(info) })).newPage();
    await checkRead(guest);
    await guest.context().close();
    await makeTraveler(page.request, "it25v");
    await checkRead(page);

    expect([403, 404]).toContain((await page.request.patch(`/api/itineraries/${made.id}`, { data: { title: "hijack" } })).status());
    expect([403, 404]).toContain((await page.request.post(`/api/itineraries/${made.id}/days`, { data: { cityId: "paris" } })).status());
    expect([403, 404]).toContain((await page.request.delete(`/api/itineraries/${made.id}`)).status());
    expect((await getItinerary(author, made.id)).title).toBe(made.title);
  } finally {
    await removeAll(author, [made.id]);
  }
});

// source: ITN-21 "A registered user may clone it; the clone includes all days, activities and budgets, is private, credits the
// original author and is independent of the original"; guest cannot clone (guest: explore-itineraries.spec.ts:67); Q33 +
// Q-fe-ITN-2: the logged-in viewer sees the budget in the preferred currency, a guest the original
test("IT-26 a user clones it into a private copy with attribution, independent of the original; the budget is converted for the user, not the guest", async ({ page, browser, playwright }, info) => {
  const { author, made } = await publicFixture(playwright, base(info), "it26");
  const authorName = ((await (await author.get("/api/auth/me")).json()) as { name: string }).name;
  let cloneId = "";
  try {
    await makeTraveler(page.request, "it26v");
    expect((await page.request.patch("/api/users/me", { data: { preferredCurrency: "EUR" } })).status()).toBe(200);
    await page.goto(`/itineraries/${made.id}`);
    await expect(page.getByRole("heading", { name: "Converted to EUR" })).toBeVisible();
    const guest = await (await browser.newContext({ baseURL: base(info) })).newPage();
    await guest.goto(`/itineraries/${made.id}`);
    await expect(guest.getByRole("heading", { level: 1, name: made.title })).toBeVisible();
    await expect(guest.getByRole("button", { name: "Clone" })).toBeVisible();
    await expect(guest.getByRole("heading", { name: /^Converted to/ })).toHaveCount(0);
    await guest.context().close();

    await page.getByRole("button", { name: "Clone" }).click();
    await expect(page).toHaveURL(/\/my\/itineraries\/[0-9a-f]{24}$/);
    cloneId = page.url().split("/").pop()!;
    await expect(page.getByText(`Cloned from ${made.title} by ${authorName}`)).toBeVisible();
    const clone = await getItinerary(page.request, cloneId);
    const original = await getItinerary(author, made.id);
    expect(clone.visibility).toBe("private");
    expect(clone.originalItineraryId).toBe(made.id);
    expect(clone.days.map((d) => [d.cityId, d.activities.map((a) => a.name), d.budgets.map((b) => [b.category, b.amount])])).toEqual(
      original.days.map((d) => [d.cityId, d.activities.map((a) => a.name), d.budgets.map((b) => [b.category, b.amount])]),
    );
    // independent: editing the clone leaves the original alone
    expect((await page.request.patch(`/api/itineraries/${cloneId}`, { data: { title: "My copy" } })).status()).toBe(200);
    expect((await getItinerary(author, made.id)).title).toBe(made.title);
    expect(await searchAll(page.request, `keyword=${made.title.replace("P7 ", "")}`).then((r) => r.map((i) => i.id))).not.toContain(cloneId);
  } finally {
    await removeAll(author, [made.id]);
    if (cloneId) await removeAll(page.request, [cloneId]);
  }
});

// source: ACC-11 "restrict access to ... private itineraries to their owner ... rejected (403/404)"; ITN-03 scenario 4
test("IT-31 another user's private itinerary cannot be opened or changed (pages 404, API 403/404) and stays intact", async ({ page, playwright }, info) => {
  const author = await otherTraveler(playwright, base(info), "it31");
  const made = await createItinerary(author, { cities: ["cairo"] });
  try {
    await makeTraveler(page.request, "it31v");
    expect((await page.goto(`/my/itineraries/${made.id}`))?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We can’t find that page" })).toBeVisible();
    await expect(page.getByText(made.title)).toHaveCount(0);
    expect((await page.goto(`/itineraries/${made.id}`))?.status()).toBe(404);
    for (const res of [
      await page.request.get(`/api/itineraries/${made.id}`),
      await page.request.get(`/api/itineraries/public/${made.id}`),
      await page.request.patch(`/api/itineraries/${made.id}`, { data: { title: "x" } }),
      await page.request.delete(`/api/itineraries/${made.id}`),
      await page.request.post(`/api/itineraries/${made.id}/clone`),
    ]) expect([403, 404]).toContain(res.status());
    expect((await getItinerary(author, made.id)).title).toBe(made.title);
  } finally {
    await removeAll(author, [made.id]);
  }
});

// source: ACC-12 "A deactivated user cannot log in; their posts and public itineraries are hidden"
test("IT-33 after the author deactivates the account, their public itinerary leaves the search and its page answers 404", async ({ playwright }, info) => {
  const { author, made } = await publicFixture(playwright, base(info), "it33");
  const guest = await guestApi(playwright, base(info));
  const token = made.title;
  expect((await searchAll(guest, `keyword=${encodeURIComponent(token)}`)).map((i) => i.id)).toContain(made.id);
  expect((await guest.get(`/itineraries/${made.id}`)).status()).toBe(200);
  expect((await author.delete("/api/users/me")).status()).toBe(204);
  await expect.poll(async () => (await searchAll(guest, `keyword=${encodeURIComponent(token)}`)).map((i) => i.id)).not.toContain(made.id);
  expect((await guest.get(`/api/itineraries/public/${made.id}`)).status()).toBe(404);
  await expect.poll(async () => (await guest.get(`/itineraries/${made.id}`)).status(), { timeout: 20_000 }).toBe(404);
});

// source: GEN-09 "report a post, comment, review or itinerary with a reason, at most once per item"; GEN-10 "view the list of
// open reports ... Hidden content is visible only to its author and admins"; ACC-10 (a guest is sent to login and back)
test("IT-34 a report needs a reason and works once; a guest is sent to login; a hidden itinerary is 404 for guests but open to author and admin", async ({ page, browser, playwright }, info) => {
  test.setTimeout(120_000); // report, guest redirect, hide as admin, three viewers: the 30 s default ran out
  const { author, made } = await publicFixture(playwright, base(info), "it34");
  const admin = await adminApi(playwright, base(info));
  const guest = await guestApi(playwright, base(info));
  try {
    const guestPage = await (await browser.newContext({ baseURL: base(info) })).newPage();
    await guestPage.goto(`/itineraries/${made.id}`);
    await guestPage.getByRole("button", { name: "Report" }).click();
    await expect(guestPage).toHaveURL(new RegExp(`/login\\?returnTo=%2Fitineraries%2F${made.id}$`));
    await guestPage.context().close();

    await makeTraveler(page.request, "it34v");
    await page.goto(`/itineraries/${made.id}`);
    await page.getByRole("button", { name: "Report" }).click();
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByText("Tell us what is wrong with this itinerary.")).toBeVisible();
    await page.getByLabel(/^What's wrong/).fill("P7 audit report");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByText("You reported this itinerary")).toBeVisible();
    const again = await page.request.post("/api/reports", { data: { contentType: "itinerary", contentId: made.id, reason: "again" } });
    expect(again.status()).toBe(409);
    await expect.poll(async () => {
      const list = (await (await admin.get("/api/admin/reports?contentType=itinerary")).json()) as { items: { contentId: string; reason: string }[] };
      return list.items.filter((r) => r.contentId === made.id).map((r) => r.reason);
    }).toEqual(["P7 audit report"]);

    expect((await admin.patch(`/api/admin/content/itinerary/${made.id}/hide`, { data: { reason: "P7 audit" } })).status()).toBe(200);
    await expect.poll(async () => (await guest.get(`/api/itineraries/public/${made.id}`)).status()).toBe(404);
    expect((await author.get(`/api/itineraries/public/${made.id}`)).status()).toBe(200);
    expect((await admin.get(`/api/itineraries/public/${made.id}`)).status()).toBe(200);
    await expect.poll(async () => (await guest.get(`/itineraries/${made.id}`)).status(), { timeout: 20_000 }).toBe(404);
    const authorPage = await (await browser.newContext({ baseURL: base(info), storageState: await author.storageState() })).newPage();
    await authorPage.goto(`/itineraries/${made.id}`);
    await expect(authorPage.getByRole("heading", { level: 1, name: made.title })).toBeVisible({ timeout: 20_000 });
    await authorPage.context().close();
  } finally {
    await admin.patch(`/api/admin/content/itinerary/${made.id}/unhide`, { data: {} }).catch(() => undefined);
    await removeAll(author, [made.id]);
  }
});

// source: description section 9 (rendering: Public Itinerary Detail = ISR / Static, Private Itinerary Detail = Dynamic SSR).
// Overlaps cross-cutting XC-15; the header values observed are not in source (Q0) beyond ISR vs dynamic.
test("IT-35 the public itinerary page is served from the ISR cache; the private editor page is never cached", async ({ page, playwright }, info) => {
  const { author, made } = await publicFixture(playwright, base(info), "it35");
  const guest = await guestApi(playwright, base(info));
  try {
    const cache = async () => (await guest.get(`/itineraries/${made.id}`)).headers()["x-nextjs-cache"];
    await cache();
    await expect.poll(cache, { timeout: 30_000 }).toBe("HIT");
    await loginAsDemo(page, "demo.user@yallaway.local");
    const mine = (await (await page.request.get("/api/itineraries?page=1")).json()) as { items: { id: string }[] };
    const res = await page.request.get(`/my/itineraries/${mine.items[0].id}`);
    expect(res.headers()["cache-control"]).toContain("no-store");
    expect(res.headers()["x-nextjs-cache"]).toBeUndefined();
  } finally {
    await removeAll(author, [made.id]);
  }
});

// source: GEN-16 "clear feedback for user actions, including loading" (F-fe-itineraries-4: loading.tsx of both lists). The page
// request is delayed in the browser (the RSC fetch of a client-side navigation) so the loading state can be seen.
test("IT-36 /itineraries and /my/itineraries show a loading state while the page loads", async ({ page, isMobile }) => {
  await loginAsDemo(page, "demo.user@yallaway.local");
  // The delay is installed only after the page's own link prefetches finished, so the loading state is already known when the click happens.
  const slow = async () => {
    await page.waitForLoadState("networkidle");
    await page.route((url) => url.searchParams.has("_rsc"), async (route) => {
      await new Promise((r) => setTimeout(r, 2_500));
      await route.continue();
    });
  };
  await page.goto("/my/itineraries/new");
  await slow();
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page.getByRole("status", { name: "Loading itineraries" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "My itineraries" })).toBeVisible({ timeout: 15_000 });

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.goto("/itineraries");
  await slow();
  if (isMobile) await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Keyword").filter({ visible: true }).fill("a");
  await page.getByRole("button", { name: "Apply" }).filter({ visible: true }).click();
  await expect(page.getByRole("status", { name: "Loading itineraries" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Explore itineraries" })).toBeVisible({ timeout: 15_000 });
});
