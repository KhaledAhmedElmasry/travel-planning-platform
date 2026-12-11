// Favourites (/favourites, bonus BON-02) against the real backend. Read-only: Remove is answered by the test and
// never reaches the backend. Needs the demo data (npm run seed:demo).
import { expect, test } from "@playwright/test";
import { loginAsDemo } from "./support/login";

const USER = "demo.user@yallaway.local";
type FavouritePage = { items: { id: string; type: string; item: { name?: string; title?: string } }[]; total: number };

async function favourites(page: import("@playwright/test").Page, type: "hotel" | "itinerary"): Promise<FavouritePage> {
  const res = await page.request.get(`/api/favourites?type=${type}&page=1`);
  expect(res.status()).toBe(200);
  return (await res.json()) as FavouritePage;
}

// source: Excel BON-02 (favourites of hotels and itineraries); team leader decision 24 Nov (Hotels | Itineraries tabs)
test("the Hotels tab lists the hotels GET /api/favourites returns, or the empty state", async ({ page }) => {
  await loginAsDemo(page, USER);
  const hotels = await favourites(page, "hotel");

  await page.goto("/favourites");

  await expect(page.getByRole("heading", { level: 1, name: "Favourites" })).toBeVisible();
  if (hotels.items.length === 0) {
    await expect(page.getByText("No saved hotels yet")).toBeVisible();
  } else {
    await expect(page.getByRole("article")).toHaveCount(hotels.items.length);
    for (const favourite of hotels.items) {
      await expect(page.getByRole("heading", { name: favourite.item.name!, exact: true })).toBeVisible();
    }
  }
});

// source: Excel BON-02; team leader decision 24 Nov (?tab=itineraries)
test("the Itineraries tab lists the itineraries GET /api/favourites returns, or the empty state", async ({ page }) => {
  await loginAsDemo(page, USER);
  const itineraries = await favourites(page, "itinerary");

  await page.goto("/favourites");
  await page.getByRole("tab", { name: "Itineraries" }).click();

  await expect(page).toHaveURL(/\/favourites\?tab=itineraries/);
  if (itineraries.items.length === 0) {
    await expect(page.getByText("No saved itineraries yet")).toBeVisible();
  } else {
    await expect(page.getByRole("button", { name: "Remove" })).toHaveCount(itineraries.items.length);
  }
});

// source: Excel GEN-03 confirmation before a destructive action; team leader decision 24 Nov (Remove asks first)
test("Remove asks first and sends DELETE /api/favourites/{id} only after confirming", async ({ page }) => {
  await loginAsDemo(page, USER);
  const hotels = await favourites(page, "hotel");
  expect(hotels.items.length, "demo.user needs a saved hotel (npm run seed:demo)").toBeGreaterThan(0);
  const deletes: string[] = [];
  await page.route("**/api/favourites/*", (route) => {
    if (route.request().method() !== "DELETE") return route.continue();
    deletes.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 204 });
  });

  await page.goto("/favourites");
  await page.getByRole("article").first().getByRole("button", { name: "Remove" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  expect(deletes).toEqual([]);
  await dialog.getByRole("button", { name: "Remove from favourites" }).click();

  await expect(dialog).toBeHidden();
  expect(deletes).toEqual([`/api/favourites/${hotels.items[0].id}`]);
});

// source: ACC-10 / requireUser - a guest is sent to log in first
test("a guest is sent to login and back to /favourites", async ({ page }) => {
  await page.goto("/favourites");

  await expect(page).toHaveURL(/\/login\?returnTo=%2Ffavourites$/);
});
