// P-38 Manage flight (/airline/flights/[id]) against the real backend as demo.airline (FLT-04, FLT-05, FLT-06,
// FLT-30). Read-only: nothing is changed. Needs the demo data (npm run seed:demo: Demo Air and its flights).
import { expect, test } from "@playwright/test";
import { loginAsDemo } from "./support/login";

// source: Excel FLT-04/05/06 actor Airline Moderator; openapi GET /api/airlines/{id}/flights (the airline's flights)
test("a flight of the moderator's airline answers 200 with its page", async ({ page }) => {
  await loginAsDemo(page, "demo.airline@yallaway.local");
  const me = (await (await page.request.get("/api/auth/me")).json()) as { airlineId: string };
  const list = (await (await page.request.get(`/api/airlines/${me.airlineId}/flights?page=1`)).json()) as {
    items: { id: string; flightNumber: string }[];
  };
  expect(list.items.length, "Demo Air needs a flight (npm run seed:demo)").toBeGreaterThan(0);
  const flight = list.items[0];

  const response = await page.goto(`/airline/flights/${flight.id}`);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: `Flight ${flight.flightNumber}` })).toBeVisible();
});

// source: Excel ACC-11 - unknown resources are rejected with 404; openapi GET /api/flights/{id} 404 "Flight not found";
// Khaled decision 1 Dec 2026: a real HTTP 404 (Next.js 16 docs, streaming guide "The HTTP contract": notFound() before
// the Suspense boundary). The id is the openapi example id, which no seeded flight has.
test("an unknown flight id answers 404 with the not-found page", async ({ page }) => {
  await loginAsDemo(page, "demo.airline@yallaway.local");
  const id = "665f1c2a9b1e8a00123400a1";
  expect((await page.request.get(`/api/flights/${id}`)).status()).toBe(404);
  const response = await page.goto(`/airline/flights/${id}`);
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "We can’t find that page" })).toBeVisible();
});

// source: Excel ACC-11; Khaled decision 1 Dec 2026 - a malformed id (the backend answers 400 for the id path param)
// shows the not-found page with a real HTTP 404
// The backend's 400 for a malformed id: not in source (Q0), the same on every id route (openapi Id parameter).
test("a malformed flight id answers 404 with the not-found page", async ({ page }) => {
  await loginAsDemo(page, "demo.airline@yallaway.local");
  expect((await page.request.get("/api/flights/not-a-flight")).status()).toBe(400);
  const response = await page.goto("/airline/flights/not-a-flight");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "We can’t find that page" })).toBeVisible();
});
