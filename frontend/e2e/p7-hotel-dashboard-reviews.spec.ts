// Phase 7 browser pass, area hotel-dashboard: review replies (bonus HTL-26). Sources: Excel Bonus HTL-26 "The system shall allow a hotel
// moderator to reply to a review" (01b-bonus.md; scenarios 1-3: own hotel succeeds; another hotel's moderator, a Registered User, an
// airline moderator and a guest are denied); decision Q-t-hotels-1 (2026-12-04: test airline moderator 403 and guest 401). One reply
// per review, edit/delete of a reply and the length are UNSPECIFIED in the sources (the page: 1-1000 characters, one reply: not in
// source (Q0)). A review needs a Completed stay, which no API can create, so the reply test uses the first Demo Hotel Cairo review that
// has no reply yet and replies to it for good (reseed to repeat); it passes with a note when all of them are answered.
import { expect, test } from "@playwright/test";
import { demoPassword, loginAsDemo } from "./support/login";
import { guestApi } from "./support/p7-hotels";
import { baseOf, signInAs, withHotel } from "./support/p7-hotel-dashboard";

const CAIRO = "demo.hotel.cairo@yallaway.local";
test.describe.configure({ timeout: 120_000 });
type Review = { id: string; reply: { text: string; date: string } | null; author: { name: string } };

async function cairoReviews(request: import("@playwright/test").APIRequestContext): Promise<{ hotelId: string; items: Review[] }> {
  const me = (await (await request.get("/api/auth/me")).json()) as { hotelId: string };
  const body = (await (await request.get(`/api/hotels/${me.hotelId}/reviews?page=1`)).json()) as { items: Review[] };
  return { hotelId: me.hotelId, items: body.items };
}

// HD-21. source: HTL-26 scenario 1 (moderator of hotel H replies to a review of H) + 01b scenario 5 (one reply per review is UNSPECIFIED:
// the second reply answering 409 is the current behavior, not in source (Q0)); the reply shows on the public hotel page.
test("HD-21 the hotel moderator replies to a review; the reply is on the review and on the public hotel page; the empty reply is refused", async ({ page, playwright }, info) => {
  await loginAsDemo(page, CAIRO);
  const { hotelId, items } = await cairoReviews(page.request);
  expect(items.length, "Demo Hotel Cairo needs reviews (npm run seed:demo)").toBeGreaterThan(0);
  const open = items.find((r) => !r.reply);
  if (!open) {
    info.annotations.push({ type: "note", description: "every Cairo review already has a reply: reseed to repeat the reply step" });
    const again = await page.request.post(`/api/reviews/${items[0].id}/reply`, { data: { text: "Second reply" } });
    expect(again.status()).toBe(409);
    return;
  }
  const text = `Thank you from the audit ${Date.now()}`;
  await page.goto("/hotel/reviews");
  const card = page.getByRole("listitem").filter({ hasText: open.author.name }).first();
  await card.getByRole("button", { name: "Reply" }).click();
  await card.getByRole("button", { name: "Send reply" }).click();
  await expect(card.getByText("Write your reply.")).toBeVisible();
  await card.getByLabel("Your reply").fill(text);
  await card.getByRole("button", { name: "Send reply" }).click();
  await expect(page.getByText("Reply sent")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: open.author.name }).first()).toContainText(text);
  await expect(page.getByRole("listitem").filter({ hasText: open.author.name }).first().getByRole("button", { name: "Reply" })).toHaveCount(0);

  const guest = await guestApi(playwright, baseOf(info));
  const publicList = (await (await guest.get(`/api/hotels/${hotelId}/reviews?page=1`)).json()) as { items: Review[] };
  expect(publicList.items.find((r) => r.id === open.id)?.reply?.text).toBe(text);
  await guest.dispose();
  await page.goto(`/hotels/${hotelId}`);
  await expect(page.locator('section[aria-labelledby="hotel-reviews"]')).toContainText(text);
  expect((await page.request.post(`/api/reviews/${open.id}/reply`, { data: { text: "Again" } })).status()).toBe(409);
});

// HD-22. source: HTL-26 scenarios 2 and 3 + Q-t-hotels-1: the moderator of another hotel, a Registered User and an airline moderator
// answer 403, a guest 401; nothing is written.
test("HD-22 the reply endpoint refuses another hotel's moderator, a user and an airline moderator with 403 and a guest with 401", async ({ page, playwright }, info) => {
  await loginAsDemo(page, CAIRO);
  const { hotelId, items } = await cairoReviews(page.request);
  const target = items[0];
  const body = { data: { text: "Not allowed" } };
  const before = JSON.stringify(target.reply);

  const guest = await guestApi(playwright, baseOf(info));
  expect((await guest.post(`/api/reviews/${target.id}/reply`, body)).status()).toBe(401);
  for (const email of ["demo.user@yallaway.local", "demo.airline@yallaway.local"]) {
    const api = await guestApi(playwright, baseOf(info));
    expect((await api.post("/api/auth/login", { data: { email, password: demoPassword() } })).status()).toBe(200);
    expect((await api.post(`/api/reviews/${target.id}/reply`, body)).status(), email).toBe(403);
    await api.dispose();
  }
  await withHotel(playwright, info, "hd22", "one", async (other) => {
    expect((await other.mod.post(`/api/reviews/${target.id}/reply`, body)).status()).toBe(403);
    await signInAs(page, other);
  });
  const after = (await (await guest.get(`/api/hotels/${hotelId}/reviews?page=1`)).json()) as { items: Review[] };
  expect(JSON.stringify(after.items.find((r) => r.id === target.id)?.reply)).toBe(before);
  await guest.dispose();
});
