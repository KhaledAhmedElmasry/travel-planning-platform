// P-27 Explore itineraries (/itineraries) and P-28 public itinerary (/itineraries/[id]) against the real backend (ITN-21).
// Read-only: nothing is created or changed. Needs the demo data (npm run seed:demo).
import { expect, test } from "@playwright/test";
import { loginAsDemo } from "./support/login";

type Summary = { id: string; title: string; numberOfDays: number; visibility: "private" | "public" };
type Results = { items: Summary[]; total: number; totalPages: number };

// source: Excel ITN-21 "a guest or registered user [may] search public itineraries"; PDF 8.8 GET /api/itineraries/public/search
test("a guest sees the same public itineraries as GET /api/itineraries/public/search, in its order", async ({ page }) => {
  const api = (await (await page.request.get("/api/itineraries/public/search?page=1")).json()) as Results;
  expect(api.items.length, "the demo data needs public itineraries (npm run seed:demo)").toBeGreaterThan(0);

  await page.goto("/itineraries");

  await expect(page.getByRole("heading", { level: 1, name: "Explore itineraries" })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(api.items.length);
  await expect(page.getByRole("article").getByRole("heading")).toHaveText(api.items.map((i) => i.title));
  for (const it of api.items) {
    await expect(page.getByRole("article").getByRole("link", { name: it.title, exact: true })).toHaveAttribute("href", `/itineraries/${it.id}`);
  }
});

// source: Excel ITN-21 "search ... by keyword matching title, country or city": the keyword goes to the URL and the backend
test("typing a keyword and pressing Apply shows the results of the backend for that keyword", async ({ page }) => {
  const all = (await (await page.request.get("/api/itineraries/public/search?page=1")).json()) as Results;
  const word = all.items[0].title.split(" ")[0];
  const expected = (await (await page.request.get(`/api/itineraries/public/search?keyword=${encodeURIComponent(word)}&page=1`)).json()) as Results;
  expect(expected.items.length).toBeGreaterThan(0);

  await page.goto("/itineraries");
  await page.getByLabel("Keyword").fill(word);
  await page.getByRole("button", { name: "Apply" }).click();

  await expect(page).toHaveURL(new RegExp(`/itineraries\\?keyword=${encodeURIComponent(word)}$`));
  await expect(page.getByRole("article").getByRole("heading")).toHaveText(expected.items.map((i) => i.title));
});

// source: Excel ITN-21 "filter results by duration (min/max days)": every result lasts at least the minimum
test("the minimum days filter only keeps itineraries of that many days or more", async ({ page }) => {
  const all = (await (await page.request.get("/api/itineraries/public/search?page=1")).json()) as Results;
  const min = Math.max(...all.items.map((i) => i.numberOfDays));
  const expected = (await (await page.request.get(`/api/itineraries/public/search?minDays=${min}&page=1`)).json()) as Results;

  await page.goto("/itineraries");
  await page.getByLabel("Min days").fill(String(min));
  await page.getByRole("button", { name: "Apply" }).click();

  await expect(page).toHaveURL(new RegExp(`minDays=${min}`));
  await expect(page.getByRole("article")).toHaveCount(expected.items.length);
  for (const it of expected.items) expect(it.numberOfDays).toBeGreaterThanOrEqual(min);
});

// source: Excel GEN-04 empty state; team leader answer 24 Nov (wording "No itineraries found")
test("a keyword nobody matches shows the empty state", async ({ page }) => {
  await page.goto("/itineraries?keyword=zzzzqqqqxxxx");

  await expect(page.getByText("No itineraries found")).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
});

// source: Excel ITN-21 "view a public itinerary read-only with author, days, activities and budget"
test("a guest opens a public itinerary and cannot edit it", async ({ page }) => {
  const api = (await (await page.request.get("/api/itineraries/public/search?page=1")).json()) as Results;
  const first = api.items[0];

  await page.goto("/itineraries");
  await page.getByRole("article").first().getByRole("link", { name: first.title, exact: true }).click();

  await expect(page).toHaveURL(new RegExp(`/itineraries/${first.id}$`));
  await expect(page.getByRole("heading", { level: 1, name: first.title })).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Save itinerary|Delete itinerary|Add day)$/ })).toHaveCount(0);
});

// source: Excel ITN-21 "A registered user may clone it"; team leader decision 24 Nov: a guest who clicks Clone goes to login with returnTo
test("a guest who clicks Clone is sent to login and back to the itinerary", async ({ page }) => {
  const api = (await (await page.request.get("/api/itineraries/public/search?page=1")).json()) as Results;
  const first = api.items[0];

  await page.goto(`/itineraries/${first.id}`);
  await page.getByRole("button", { name: "Clone" }).click();

  await expect(page).toHaveURL(new RegExp(`/login\\?returnTo=%2Fitineraries%2F${first.id}$`));
});

// source: Excel ITN-20 / ITN-21 "public itineraries": a private itinerary is not public, so a guest gets 404 (Q0: 404 for private, as GET /api/itineraries/public/{id})
test("a private itinerary is not found on the public page", async ({ page }) => {
  await loginAsDemo(page, "demo.user@yallaway.local");
  const mine = (await (await page.request.get("/api/itineraries?page=1")).json()) as Results;
  const priv = mine.items.find((i) => i.visibility === "private");
  expect(priv, "demo.user needs a private itinerary (npm run seed:demo)").toBeDefined();
  await page.context().clearCookies();

  const response = await page.goto(`/itineraries/${priv!.id}`);

  expect(response?.status()).toBe(404);
  const search = (await (await page.request.get("/api/itineraries/public/search?page=1")).json()) as Results;
  expect(search.items.map((i) => i.id)).not.toContain(priv!.id);
});
