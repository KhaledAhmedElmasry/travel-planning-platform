// Phase 7 blog area (07-browser/blog.md BL-31): favourites (bonus BON-02). The favourite button exists on hotel and public
// itinerary pages (not on posts: BON-02 names "hotels and public itineraries"). A throwaway user is used, so the demo
// accounts' favourites are never changed. Desktop project only.
// Source: WB BON-02 "allow a registered user to save hotels and public itineraries to a favourites list and view it".
import { expect, test, type APIRequestContext } from "@playwright/test";
import { desktopOnly, loginPageAs, newActor, token } from "./support/p7-blog";

type Favourites = { items: { id: string; type: string; item: { name?: string; title?: string } }[]; total: number };
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

async function favourites(api: APIRequestContext, type: "hotel" | "itinerary"): Promise<Favourites> {
  const res = await api.get(`/api/favourites?type=${type}&page=1`);
  expect(res.status()).toBe(200);
  return (await res.json()) as Favourites;
}

/** A hotel of the demo data in Cairo that the search finds in the next 120 days. */
async function someHotel(api: APIRequestContext): Promise<string> {
  for (let start = 7; start < 120; start += 2) {
    const res = await api.get(`/api/hotels/search?city=cairo&checkIn=${day(start)}&checkOut=${day(start + 2)}&guests=1`);
    const items = res.ok() ? ((await res.json()) as { items: { id: string }[] }).items : [];
    if (items.length > 0) return items[0].id;
  }
  throw new Error("no demo hotel found (npm run seed:demo)");
}

// BL-31. source: WB BON-02 scenarios 1 "save a hotel -> appears in own favourites list", 2 "save a public itinerary", 4 "Guest -> denied",
// 5 "View own favourites list"; removing is not specified (Q0): the team leader's decision of 24 Nov (Remove asks first) is used.
test("BL-31 a user saves a hotel and a public itinerary with the heart button, sees them in /favourites after a reload, and removes them; a guest is sent to login", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  test.setTimeout(150_000);
  const user = await newActor(playwright, baseURL!, token("bl31"));
  const hotelId = await someHotel(page.request);
  const search = await page.request.get("/api/itineraries/public/search");
  const itinerary = ((await search.json()) as { items: { id: string; title: string }[] }).items[0];
  expect(itinerary, "the demo data needs a public itinerary").toBeDefined();
  const save = page.getByRole("button", { name: "Save to favourites" });
  try {
    // guest: the button leads to login
    await page.goto(`/hotels/${hotelId}`);
    await save.click();
    await expect(page).toHaveURL(/\/login\?returnTo=/);

    await loginPageAs(page, user);
    await page.goto(`/hotels/${hotelId}`);
    await expect(save).toHaveAttribute("aria-pressed", "false");
    await save.click();
    await expect(save).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await favourites(user.api, "hotel")).total).toBe(1);
    await page.reload();
    await expect(page.getByRole("button", { name: "Save to favourites" })).toHaveAttribute("aria-pressed", "true");

    await page.goto(`/itineraries/${itinerary.id}`);
    await page.getByRole("button", { name: "Save to favourites" }).click();
    await expect(page.getByRole("button", { name: "Save to favourites" })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await favourites(user.api, "itinerary")).items.map((f) => f.item.title)).toEqual([itinerary.title]);

    // the list persists and shows both
    const hotelFav = (await favourites(user.api, "hotel")).items[0];
    await page.goto("/favourites");
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: hotelFav.item.name!, exact: true })).toBeVisible();
    await page.getByRole("tab", { name: "Itineraries" }).click();
    await expect(page.getByRole("article").getByText(itinerary.title).first()).toBeVisible();

    // remove both: each asks first, then the list and the API are empty
    await page.getByRole("article").first().getByRole("button", { name: "Remove" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove from favourites" }).click();
    await expect(page.getByText("No saved itineraries yet")).toBeVisible();
    await expect.poll(async () => (await favourites(user.api, "itinerary")).total).toBe(0);
    await page.getByRole("tab", { name: "Hotels" }).click();
    await page.getByRole("article").first().getByRole("button", { name: "Remove" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove from favourites" }).click();
    await expect(page.getByText("No saved hotels yet")).toBeVisible();
    await expect.poll(async () => (await favourites(user.api, "hotel")).total).toBe(0);
  } finally {
    for (const type of ["hotel", "itinerary"] as const) {
      for (const f of (await favourites(user.api, type)).items) await user.api.delete(`/api/favourites/${f.id}`);
    }
  }
});
