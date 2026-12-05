// P-25/P-26 itinerary editor (/my/itineraries/[id]) against the real backend (ITN-01, ITN-05, ITN-10, ITN-12).
// Each test creates its own private itinerary as demo.traveler2 through the API and deletes it afterwards, so the shared
// demo data is untouched. Needs the demo data (npm run seed:demo).
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { loginAsDemo } from "./support/login";

// A valid 1x1 PNG (the backend reads the real file type, GEN-08)
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function makeItinerary(page: Page) {
  // demo.traveler2, not demo.user: my-itineraries.spec.ts counts demo.user's list while these tests run in parallel.
  await loginAsDemo(page, "demo.traveler2@yallaway.local");
  const title = `E2E editor ${Date.now()}`;
  const created = await page.request.post("/api/itineraries", { data: { title, countryCodes: ["EG"], startDate: "2027-06-01" } });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const day = await page.request.post(`/api/itineraries/${id}/days`, { data: { cityId: "cairo", notes: "E2E day" } });
  expect(day.status()).toBe(201);
  return { id, title };
}
const remove = (request: APIRequestContext, id: string) => request.delete(`/api/itineraries/${id}`);

// source: Excel ITN-10 "add ... activities (name, description, optional time and cost)"; PDF 8.8 POST /api/itineraries/:id/days/:dayId/activities
test("adding an activity to a day shows it in the editor and stores it", async ({ page }) => {
  const { id, title } = await makeItinerary(page);
  try {
    await page.goto(`/my/itineraries/${id}`);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();

    await page.getByRole("button", { name: "Add activity" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/^Name/).fill("Khan el-Khalili");
    await dialog.getByLabel(/^Description/).fill("Walk the bazaar.");
    await dialog.getByRole("button", { name: "Save" }).click();

    await expect(page.getByRole("heading", { level: 4, name: "Khan el-Khalili" })).toBeVisible();
    const days = ((await (await page.request.get(`/api/itineraries/${id}`)).json()) as { days: { activities: { name: string }[] }[] }).days;
    expect(days[0].activities.map((a) => a.name)).toEqual(["Khan el-Khalili"]);
  } finally {
    await remove(page.request, id);
  }
});

// source: Excel ITN-12 "attach images to and remove images from an activity"; PDF 8.8 POST/DELETE /api/activities/:id/images
test("a photo attached to an activity is stored, then removed after confirming", async ({ page }) => {
  const { id } = await makeItinerary(page);
  try {
    const dayId = ((await (await page.request.get(`/api/itineraries/${id}`)).json()) as { days: { id: string }[] }).days[0].id;
    const activity = await page.request.post(`/api/itineraries/${id}/days/${dayId}/activities`, { data: { name: "Pyramids", description: "Sunrise." } });
    expect(activity.status()).toBe(201);
    const activityId = ((await activity.json()) as { id: string }).id;
    const photoCount = async () =>
      ((await (await page.request.get(`/api/itineraries/${id}`)).json()) as { days: { activities: { images: unknown[] }[] }[] }).days[0].activities[0].images.length;

    await page.goto(`/my/itineraries/${id}`);
    await page.locator('input[type="file"]').first().setInputFiles({ name: "pyramids.png", mimeType: "image/png", buffer: PNG });

    await expect(page.getByRole("button", { name: "Remove photo 1" })).toBeVisible();
    expect(await photoCount()).toBe(1);

    await page.getByRole("button", { name: "Remove photo 1" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove photo" }).click();

    await expect(page.getByRole("button", { name: "Remove photo 1" })).toHaveCount(0);
    // the page hides the photo before DELETE answers: wait for the stored list to change
    await expect.poll(photoCount).toBe(0);
    expect(activityId).toBeTruthy();
  } finally {
    await remove(page.request, id);
  }
});

// source: Excel ITN-01 "delete it after confirmation" (scenario 9); GEN-03 confirmation before delete
test("Delete itinerary asks first, then removes it and returns to My itineraries", async ({ page }) => {
  const { id } = await makeItinerary(page);
  try {
    await page.goto(`/my/itineraries/${id}`);
    await page.getByRole("button", { name: "Delete itinerary" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    expect((await page.request.get(`/api/itineraries/${id}`)).status()).toBe(200);

    await dialog.getByRole("button", { name: "Delete itinerary" }).click();

    await expect(page).toHaveURL(/\/my\/itineraries$/);
    expect((await page.request.get(`/api/itineraries/${id}`)).status()).toBe(404);
  } finally {
    await remove(page.request, id);
  }
});

// source: Excel ITN-01 "other user cannot edit/delete" (Q0: 404); ACC-10 a guest is sent to log in
test("a guest is sent to login and back to the editor", async ({ page }) => {
  await page.goto("/my/itineraries/665f1c2a9b1e8a00123400a1");

  await expect(page).toHaveURL(/\/login\?returnTo=%2Fmy%2Fitineraries%2F665f1c2a9b1e8a00123400a1$/);
});
