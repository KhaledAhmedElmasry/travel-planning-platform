// Section F: reviews. A Completed stay cannot be made fresh (check-out must be in the past), so, as the guide
// allows, these use demo.traveler1's Completed stays that have no review yet. Reviews written here are deleted
// again at the end (F03 deletes its own; F05 deletes its own after the checks), so traveler1 is left as found.
import type { APIRequestContext, Page } from "@playwright/test";
import { test, expect, loginTraveler1, loginMain } from "./fixtures";
import { makeRoom, paidStay } from "./tx";

test.describe.configure({ mode: "serial" });

type Detail = { id: string; status: string; hotel: { id: string; name: string }; rooms: unknown[]; review: { id: string; rating: number; text: string | null } | null };
async function completedStays(r: APIRequestContext) {
  const out: Detail[] = [];
  for (let p = 1; p < 10; p++) {
    const j = (await (await r.get(`/api/hotel-bookings?group=past&page=${p}`)).json()) as { items: { id: string; status: string }[]; totalPages: number };
    for (const b of j.items) if (b.status === "completed") out.push((await (await r.get(`/api/hotel-bookings/${b.id}`)).json()) as Detail);
    if (p >= j.totalPages) break;
  }
  return out;
}
async function avg(r: APIRequestContext, hotelId: string) {
  const h = (await (await r.get(`/api/hotels/${hotelId}`)).json()) as { averageRating: number; ratingCount: number };
  return { average: h.averageRating, count: h.ratingCount };
}
const fmt = (a: { average: number; count: number }) => `${a.average} from ${a.count} reviews`;
const section = (page: Page) => page.locator("section", { has: page.getByRole("heading", { name: "Your review" }) });

let single: Detail; // 1-room Completed stay used by F01-F03
let before: { average: number; count: number };

test("A-F01 write a rating and review on a Completed stay; the hotel's average updates", async ({ page, ev }) => {
  await loginTraveler1(page);
  let stays = await completedStays(page.request);
  // remove reviews left by an earlier, interrupted Tester A run, so traveler1 starts as found
  for (const s of stays) if (s.review && /^Tester A/.test(s.review.text ?? "")) await page.request.delete(`/api/reviews/${s.review.id}`);
  stays = await completedStays(page.request);
  single = stays.find((s) => !s.review && s.rooms.length === 1)!;
  expect(single, "a Completed 1-room stay without a review").toBeTruthy();
  before = await avg(page.request, single.hotel.id);
  await page.goto(`/bookings/hotels/${single.id}`);
  const sec = section(page);
  await expect(sec).toBeVisible();
  await sec.getByRole("radio", { name: "2 stars" }).check({ force: true });
  await sec.getByRole("textbox").fill("Tester A review: clean room, slow check-in.");
  await sec.getByRole("button", { name: "Post review" }).click();
  await expect(page.getByText("Review posted")).toBeVisible();
  await expect(sec).toContainText("Tester A review: clean room");
  const after = await avg(page.request, single.hotel.id);
  ev.note(`${single.hotel.name}: before ${fmt(before)}, after a 2-star review ${fmt(after)}`);
  expect(after.count).toBe(before.count + 1);
  expect(after.average).not.toBe(before.average);
  await page.goto(`/hotels/${single.hotel.id}`);
  await expect(page.getByRole("main")).toContainText("Tester A review: clean room");
  await page.goto(`/bookings/hotels/${single.id}`);
});

test("A-F02 edit the review, remove all its text, keep only the rating: it is saved", async ({ page, ev }) => {
  await loginTraveler1(page);
  await page.goto(`/bookings/hotels/${single.id}`);
  const sec = section(page);
  await sec.getByRole("button", { name: "Edit" }).click();
  await sec.getByRole("textbox").fill("");
  await sec.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Review updated")).toBeVisible();
  await page.reload();
  await expect(section(page)).not.toContainText("Tester A review");
  const d = (await (await page.request.get(`/api/hotel-bookings/${single.id}`)).json()) as Detail;
  ev.note(`after saving with empty text: rating ${d.review?.rating}, text ${JSON.stringify(d.review?.text)}`);
  expect(d.review?.rating).toBe(2);
  expect(d.review?.text ?? "").toBe("");
});

test("A-F03 edit the review again, then delete it; the average updates each time", async ({ page, ev }) => {
  await loginTraveler1(page);
  await page.goto(`/bookings/hotels/${single.id}`);
  const a1 = await avg(page.request, single.hotel.id);
  const sec = section(page);
  await sec.getByRole("button", { name: "Edit" }).click();
  await sec.getByRole("radio", { name: "5 stars" }).check({ force: true });
  await sec.getByRole("textbox").fill("Tester A: changed my mind, great stay.");
  await sec.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Review updated")).toBeVisible();
  const a2 = await avg(page.request, single.hotel.id);
  ev.note(`2 -> 5 stars: ${fmt(a1)} -> ${fmt(a2)}`);
  expect(a2.count).toBe(a1.count);
  expect(a2.average).toBeGreaterThan(a1.average);
  await page.waitForTimeout(1000);
  await section(page).getByRole("button", { name: "Delete" }).click();
  const dlg = page.getByRole("alertdialog");
  await expect(dlg).toContainText("Delete your review?");
  await dlg.getByRole("button", { name: "Delete review" }).click();
  await expect(page.getByText("Review deleted")).toBeVisible();
  const a3 = await avg(page.request, single.hotel.id);
  ev.note(`after delete: ${fmt(a3)} (back to the start: ${fmt(before)})`);
  expect(a3.count).toBe(before.count);
  expect(a3.average).toBeCloseTo(before.average, 1);
  await expect(section(page).getByRole("button", { name: "Post review" })).toBeVisible();
});

test("A-F04 you cannot review a stay that is not completed", async ({ page, ev }) => {
  await loginMain(page);
  const r = await makeRoom(page.request, 50, 1);
  const b = await paidStay(page.request, [r]);
  await page.goto(`/bookings/hotels/${b.id}`);
  await expect(section(page)).toContainText("You can review your stay after check-out.");
  await expect(section(page).getByRole("button", { name: "Post review" })).toHaveCount(0);
  const api = await page.request.post(`/api/hotel-bookings/${b.id}/review`, { data: { rating: 5 } });
  ev.note(`Confirmed (future) stay: no review form, only the hint; posting through the API anyway: ${api.status()} ${((await api.json()) as { message?: string }).message ?? ""}`);
  expect(api.status()).toBeGreaterThanOrEqual(400);
});

test("A-F05 one review per stay (even with several rooms); over 1000 characters is refused", async ({ page, ev }) => {
  await loginTraveler1(page);
  const multi = (await completedStays(page.request)).find((s) => !s.review && s.rooms.length > 1)!;
  expect(multi, "a Completed multi-room stay without a review").toBeTruthy();
  await page.goto(`/bookings/hotels/${multi.id}`);
  const sec = section(page);
  // over 1000 characters: the box stops at 1000, and the API refuses 1001
  const long = "x".repeat(1005);
  await sec.getByRole("textbox").fill(long);
  const typed = (await sec.getByRole("textbox").inputValue()).length;
  const api1001 = await page.request.post(`/api/hotel-bookings/${multi.id}/review`, { data: { rating: 4, text: "y".repeat(1001) } });
  ev.note(`${multi.rooms.length}-room stay at ${multi.hotel.name}. Typing 1005 characters: the box keeps ${typed}; posting 1001 through the API: ${api1001.status()}`);
  expect(typed).toBeLessThanOrEqual(1000);
  expect(api1001.status()).toBe(400);
  await sec.getByRole("textbox").fill("Tester A: one review for two rooms.");
  await sec.getByRole("radio", { name: "4 stars" }).check({ force: true });
  await sec.getByRole("button", { name: "Post review" }).click();
  await expect(page.getByText("Review posted")).toBeVisible();
  await page.reload();
  await expect(section(page).getByRole("button", { name: "Post review" })).toHaveCount(0);
  const second = await page.request.post(`/api/hotel-bookings/${multi.id}/review`, { data: { rating: 1, text: "second" } });
  ev.note(`second review for the same stay: ${second.status()} ${((await second.json()) as { message?: string }).message ?? ""}; the page only offers Edit/Delete`);
  expect(second.status()).toBe(409);
  // clean up: delete this review again so traveler1's data is as before
  const d = (await (await page.request.get(`/api/hotel-bookings/${multi.id}`)).json()) as Detail;
  if (d.review) {
    const del = await page.request.delete(`/api/reviews/${d.review.id}`);
    ev.note(`(the review was deleted again to leave demo.traveler1 as found: ${del.status()})`);
  }
});
