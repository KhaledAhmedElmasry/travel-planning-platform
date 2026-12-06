// Phase 7 browser pass, area itineraries: the owner's list and the itinerary header (create, edit, delete, visibility) and
// who may open /my/itineraries. Sources: Requirements UPDATED.xlsx ITN-01, ITN-03, ITN-20, GEN-02, GEN-03, GEN-04, GEN-05,
// ACC-10, ACC-11 (quoted in .claude/notes/full-audit/01a-mandatory-2.md); 01d section 4 (only a Registered User has itineraries).
// Scenario ids: 07-browser/itineraries.md. Every test that changes data uses its OWN new account (audit.<tag>.<timestamp>) and
// deletes what it made, so it never meets another spec's data and may run in both projects (desktop and mobile).
import { expect, test } from "@playwright/test";
import { loginAsAdmin, loginAsDemo } from "./support/login";
import { guestApi } from "./support/p7-hotels";
import { addDays, base, createItinerary, getItinerary, makeTraveler, otherTraveler, pickDate, removeAll, searchAll, shown } from "./support/p7-itineraries";

type Summary = { id: string; title: string; countryCodes: string[]; startDate: string; numberOfDays: number; visibility: string };

// source: ITN-03 "list their itineraries (title, countries, start date, days and visibility)". The existing test
// (my-itineraries.spec.ts:11) checks everything except the start date: added here for the demo user's list.
test("IT-02 each card shows the start date of its itinerary (list order and the other fields: my-itineraries.spec.ts:11)", async ({ page }) => {
  await loginAsDemo(page, "demo.user@yallaway.local");
  const mine = (await (await page.request.get("/api/itineraries?page=1")).json()) as { items: Summary[] };
  await page.goto("/my/itineraries");
  const cards = page.getByRole("article");
  await expect(cards).toHaveCount(mine.items.length);
  for (const [n, it] of mine.items.entries()) await expect(cards.nth(n)).toContainText(shown(it.startDate));
});

// source: ITN-01 scenarios 1, 2: create with title, countries from the list and a start date; "private by default"
test("IT-03 a title, two countries and a start date create a private itinerary and open the editor", async ({ page }) => {
  await makeTraveler(page.request, "it03");
  const title = `P7 create ${Date.now()}`;
  let id = "";
  try {
    await page.goto("/my/itineraries/new");
    await page.getByLabel(/^Title/).fill(title);
    await page.getByRole("button", { name: /^Countries/ }).click();
    await page.getByRole("option", { name: "Egypt" }).click();
    await page.getByRole("option", { name: "France" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("list", { name: "Selected" }).getByRole("listitem")).toHaveText(["Egypt", "France"]);
    await pickDate(page, /^Start date/, "2027-06-01");
    await page.getByRole("button", { name: "Create itinerary" }).click();

    await expect(page).toHaveURL(/\/my\/itineraries\/[0-9a-f]{24}$/);
    id = page.url().split("/").pop()!;
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(page.getByRole("combobox", { name: /^Visibility/ })).toContainText("Private");
    const stored = await getItinerary(page.request, id);
    expect(stored.visibility).toBe("private");
    expect(stored.title).toBe(title);
    expect([...stored.countryCodes].sort()).toEqual(["EG", "FR"]);
    expect(stored.startDate).toBe("2027-06-01");
  } finally {
    if (id) await removeAll(page.request, [id]);
  }
});

// source: ITN-01 scenarios 3, 4, 5, 7 (missing title, 100 accepted / 101 rejected, no country, no start date), GEN-02 field-level
// messages. The 101st character cannot be typed (maxLength 100); the API refuses 101 (status 400: not in source (Q0)).
test("IT-04 the create form names every missing field, stops at 100 characters and accepts exactly 100", async ({ page }) => {
  await makeTraveler(page.request, "it04");
  const ids: string[] = [];
  try {
    await page.goto("/my/itineraries/new");
    await page.getByRole("button", { name: "Create itinerary" }).click();
    await expect(page.getByText("Enter a title.").first()).toBeVisible();
    await expect(page.getByText("Choose at least one country.").first()).toBeVisible();
    await expect(page.getByText("Choose a start date.").first()).toBeVisible();

    // a title of spaces only is "empty" too; country and date alone are not enough
    await page.getByLabel(/^Title/).fill("   ");
    await page.getByRole("button", { name: /^Countries/ }).click();
    await page.getByRole("option", { name: "Egypt" }).click();
    await page.keyboard.press("Escape");
    await pickDate(page, /^Start date/, "2027-06-01");
    await page.getByRole("button", { name: "Create itinerary" }).click();
    await expect(page.getByText("Enter a title.").first()).toBeVisible();

    // no country
    await page.getByLabel(/^Title/).fill("P7 no country");
    await page.getByRole("button", { name: "Remove Egypt" }).click();
    await page.getByRole("button", { name: "Create itinerary" }).click();
    await expect(page.getByText("Choose at least one country.").first()).toBeVisible();
    expect(((await (await page.request.get("/api/itineraries")).json()) as { total: number }).total, "nothing was created").toBe(0);

    // 101 characters: the field stops at 100, the API refuses 101
    await page.getByLabel(/^Title/).fill("x".repeat(101));
    await expect(page.getByLabel(/^Title/)).toHaveValue("x".repeat(100));
    const api = await page.request.post("/api/itineraries", { data: { title: "x".repeat(101), countryCodes: ["EG"], startDate: "2027-06-01" } });
    expect(api.status()).toBe(400);
    expect(JSON.stringify(await api.json())).toContain("Title must be at most 100 characters");

    // exactly 100 characters are accepted
    await page.getByRole("button", { name: /^Countries/ }).click();
    await page.getByRole("option", { name: "Egypt" }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Create itinerary" }).click();
    await expect(page).toHaveURL(/\/my\/itineraries\/[0-9a-f]{24}$/);
    ids.push(page.url().split("/").pop()!);
    expect((await getItinerary(page.request, ids[0])).title).toBe("x".repeat(100));
  } finally {
    await removeAll(page.request, ids);
  }
});

// source: ITN-01 scenario 8 "Edit title, countries and start date"; ITN-05 "dates derive from the itinerary start date"
test("IT-05 editing title, countries and start date saves them and moves every day's date", async ({ page }) => {
  await makeTraveler(page.request, "it05");
  const made = await createItinerary(page.request, { cities: ["cairo", "cairo", "cairo"], startDate: "2027-06-01" });
  try {
    await page.goto(`/my/itineraries/${made.id}`);
    const title = `${made.title} edited`;
    await page.getByLabel(/^Title/).fill(title);
    await page.getByRole("button", { name: /^Countries/ }).click();
    await page.getByRole("option", { name: "France" }).click();
    await page.keyboard.press("Escape");
    await pickDate(page, /^Start date/, "2027-07-10");
    await page.getByRole("button", { name: "Save itinerary" }).click();

    await expect.poll(async () => (await getItinerary(page.request, made.id)).startDate).toBe("2027-07-10");
    const stored = await getItinerary(page.request, made.id);
    expect(stored.title).toBe(title);
    expect([...stored.countryCodes].sort()).toEqual(["EG", "FR"]);
    expect(stored.days.map((d) => d.date.slice(0, 10))).toEqual(["2027-07-10", "2027-07-11", "2027-07-12"]);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(page.getByText(shown("2027-07-12")).first()).toBeVisible();
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-01 scenarios 9, 10, 11 "Delete after confirmation", "disappears from public search", "clones made by other
// users before deletion remain unaffected"; GEN-03; GEN-04 (empty list after the last one is deleted)
test("IT-06 Delete asks first: Go back keeps it; confirming removes it from the list, public search and the API, a clone stays", async ({ page, playwright }, info) => {
  await makeTraveler(page.request, "it06");
  const token = `P7del${Date.now()}`;
  const made = await createItinerary(page.request, { title: `${token} trip`, cities: ["cairo", "paris"], visibility: "public" });
  const other = await otherTraveler(playwright, base(info), "it06b");
  const guest = await guestApi(playwright, base(info));
  let cloneId = "";
  try {
    cloneId = ((await (await other.post(`/api/itineraries/${made.id}/clone`)).json()) as { id: string }).id;
    expect((await searchAll(guest, `keyword=${token}`)).map((i) => i.id)).toContain(made.id);

    await page.goto(`/my/itineraries/${made.id}`);
    await page.getByRole("button", { name: "Delete itinerary" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Go back" }).click();
    await expect(dialog).toHaveCount(0);
    expect((await page.request.get(`/api/itineraries/${made.id}`)).status()).toBe(200);

    await page.getByRole("button", { name: "Delete itinerary" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete itinerary" }).click();

    await expect(page).toHaveURL(/\/my\/itineraries$/);
    expect((await page.request.get(`/api/itineraries/${made.id}`)).status()).toBe(404);
    await expect(page.getByRole("heading", { name: "No trips yet" })).toBeVisible(); // it was the only one: empty state (GEN-04)
    await expect.poll(async () => (await searchAll(guest, `keyword=${token}`)).map((i) => i.id)).not.toContain(made.id);
    expect((await guest.get(`/api/itineraries/public/${made.id}`)).status()).toBe(404);
    // the clone of the other user is untouched
    const clone = await getItinerary(other, cloneId);
    expect(clone.title).toBe(`${token} trip`);
    expect(clone.days.map((d) => d.cityId)).toEqual(["cairo", "paris"]);
  } finally {
    await removeAll(page.request, [made.id]);
    await removeAll(other, [cloneId]);
  }
});

// source: GEN-04 empty state ("So empty! Let's plan something.", handout wording, comment of my/itineraries/(list)/page.tsx);
// GEN-05 "paginate every list longer than 10 rows (page size 10)". The page past the last one: my-itineraries.spec.ts:71.
test("IT-07 a new account sees the empty state; 11 itineraries show 10 on page 1 and 1 on page 2", async ({ page }) => {
  test.setTimeout(120_000);
  await makeTraveler(page.request, "it07");
  const ids: string[] = [];
  try {
    await page.goto("/my/itineraries");
    await expect(page.getByRole("heading", { name: "No trips yet" })).toBeVisible();
    await expect(page.getByText("So empty! Let's plan something.")).toBeVisible();
    await expect(page.getByRole("link", { name: "New itinerary" })).toHaveAttribute("href", "/my/itineraries/new");

    for (let i = 1; i <= 11; i++) ids.push((await createItinerary(page.request, { title: `P7 page ${i}` })).id);
    await page.goto("/my/itineraries");
    await expect(page.getByRole("article")).toHaveCount(10);
    await expect(page.locator('main a[href="/my/itineraries?page=2"]').first()).toBeVisible();
    await page.goto("/my/itineraries?page=2");
    await expect(page.getByRole("article")).toHaveCount(1);
    const api = (await (await page.request.get("/api/itineraries?page=2")).json()) as { items: unknown[]; total: number; pageSize: number };
    expect([api.items.length, api.total, api.pageSize]).toEqual([1, 11, 10]);
  } finally {
    await removeAll(page.request, ids);
  }
});

// source: ITN-20 "set an itinerary's visibility to Public or Private. Public itineraries appear in shared search ... Setting
// Private removes them immediately"; scenarios 1, 3. The page /itineraries/[id] is cached (ISR); the backend refreshes its
// tag, so it must follow within a few seconds (poll 20 s: the time is not in source (Q0)).
test("IT-23 Public puts the itinerary in the shared search and its page, Private removes it again", async ({ page, playwright }, info) => {
  await makeTraveler(page.request, "it23");
  const token = `P7vis${Date.now()}`;
  const made = await createItinerary(page.request, { title: `${token} trip`, cities: ["cairo"] });
  const guest = await guestApi(playwright, base(info));
  const inSearch = async () => (await searchAll(guest, `keyword=${token}`)).map((i) => i.id).includes(made.id);
  try {
    expect(await inSearch(), "private by default: not in search").toBe(false);
    await page.goto(`/my/itineraries/${made.id}`);
    await page.getByRole("combobox", { name: /^Visibility/ }).click();
    await page.getByRole("option", { name: "Public" }).click();
    await page.getByRole("button", { name: "Save itinerary" }).click();
    await expect.poll(inSearch).toBe(true);
    expect((await guest.get(`/api/itineraries/public/${made.id}`)).status()).toBe(200);
    await expect.poll(async () => (await guest.get(`/itineraries/${made.id}`)).status(), { timeout: 20_000 }).toBe(200);

    await page.getByRole("combobox", { name: /^Visibility/ }).click();
    await page.getByRole("option", { name: "Private" }).click();
    await page.getByRole("button", { name: "Save itinerary" }).click();
    await expect.poll(inSearch, { timeout: 10_000 }).toBe(false);
    expect((await guest.get(`/api/itineraries/public/${made.id}`)).status()).toBe(404);
    await expect.poll(async () => (await guest.get(`/itineraries/${made.id}`)).status(), { timeout: 20_000 }).toBe(404);
  } finally {
    await removeAll(page.request, [made.id]);
  }
});

// source: ITN-20 + ITN-01 "private by default": the Public choice of the create form makes it public at once
test("IT-23 choosing Public on the create form makes the new itinerary appear in the shared search", async ({ page, playwright }, info) => {
  await makeTraveler(page.request, "it23b");
  const token = `P7new${Date.now()}`;
  const guest = await guestApi(playwright, base(info));
  let id = "";
  try {
    await page.goto("/my/itineraries/new");
    await page.getByLabel(/^Title/).fill(`${token} trip`);
    await page.getByRole("button", { name: /^Countries/ }).click();
    await page.getByRole("option", { name: "Egypt" }).click();
    await page.keyboard.press("Escape");
    await pickDate(page, /^Start date/, addDays(new Date().toISOString().slice(0, 10), 40));
    await page.getByRole("radio", { name: "Public" }).click();
    await page.getByRole("button", { name: "Create itinerary" }).click();
    await expect(page).toHaveURL(/\/my\/itineraries\/[0-9a-f]{24}$/);
    id = page.url().split("/").pop()!;
    await expect.poll(async () => (await getItinerary(page.request, id)).visibility).toBe("public");
    expect((await searchAll(guest, `keyword=${token}`)).map((i) => i.id)).toContain(id);
  } finally {
    if (id) await removeAll(page.request, [id]);
  }
});

// source: ITN-01 scenario 13 "Guest cannot create"; ACC-10 a guest is sent to log in and comes back. The guest on
// /my/itineraries and on the editor are existing tests (my-itineraries.spec.ts:64, itinerary-editor.spec.ts:100).
test("IT-01 a guest on /my/itineraries/new is sent to login and back, and the API refuses a guest", async ({ page }) => {
  await page.goto("/my/itineraries/new");
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fmy%2Fitineraries%2Fnew$/);
  expect((await page.request.post("/api/itineraries", { data: { title: "x", countryCodes: ["EG"], startDate: "2027-06-01" } })).status()).toBe(401);
});

// source: 01d section 4 role table: only a Registered User has itineraries (ACC-11 "rejected (403/404)"); the kit sends a wrong
// role to /forbidden (p7-shell-auth-access.spec.ts SA-44). Q-p7-it-1: public itineraries stay open to every role (read only).
test("IT-37 admin, airline and hotel moderators get /forbidden on the owner pages and 403 on the owner API, but can read public itineraries", async ({ page }) => {
  test.setTimeout(120_000); // three roles, each logs in and checks pages + API: the 30 s default ran out
  // a demo itinerary that no other spec hides, deletes or deactivates (search results change while other specs run)
  await loginAsDemo(page, "demo.user@yallaway.local");
  const mine = (await (await page.request.get("/api/itineraries?page=1")).json()) as { items: { id: string; visibility: string }[] };
  const someId = mine.items.find((i) => i.visibility === "public")!.id;
  const roles: [string, () => Promise<void>][] = [
    ["admin", () => loginAsAdmin(page)],
    ["airline moderator", () => loginAsDemo(page, "demo.airline@yallaway.local")],
    ["hotel moderator", () => loginAsDemo(page, "demo.hotel.cairo@yallaway.local")],
  ];
  for (const [role, login] of roles) {
    await page.context().clearCookies();
    await login();
    for (const path of ["/my/itineraries", "/my/itineraries/new", `/my/itineraries/${someId}`]) {
      await page.goto(path);
      await expect(page, `${role} on ${path}`).toHaveURL(/\/forbidden$/);
    }
    expect((await page.request.get("/api/itineraries")).status(), `${role} GET /api/itineraries`).toBe(403);
    expect((await page.request.post("/api/itineraries", { data: { title: "x", countryCodes: ["EG"], startDate: "2027-06-01" } })).status(), `${role} POST`).toBe(403);
    expect((await page.goto(`/itineraries/${someId}`))?.status(), `${role} reads a public itinerary`).toBe(200);
    expect((await page.goto("/itineraries"))?.status(), `${role} explore`).toBe(200);
  }
});

// source: GEN-16 / ACC-11 "unknown resources ... 404": the editor's unknown and malformed ids are my-itineraries.spec.ts:85
// and :97; the PUBLIC page answers 404 for them too (the same not-found page)
test("IT-32 an unknown and a malformed id answer 404 with the not-found page on the public itinerary page as well", async ({ page }) => {
  for (const id of ["665f1c2a9b1e8a00123400a1", "not-an-itinerary"]) {
    const response = await page.goto(`/itineraries/${id}`);
    expect(response?.status(), id).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We can’t find that page" })).toBeVisible();
  }
});
