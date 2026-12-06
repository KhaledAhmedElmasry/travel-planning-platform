// 10-minute waits of sections C and D (hold expiry, seats after payment). Real time, run in parallel.
import type { Page } from "@playwright/test";
import { test, expect, loginMain, OUT } from "./fixtures";
import { makeFlight, ECO, hold, adultP, booking, payApi, makeRoom, holdRooms, ACCEPT } from "./tx";

test.describe.configure({ mode: "parallel" });
const MIN = 60_000;

async function seatsLeft(page: Page, flightId: string): Promise<number> {
  await page.goto(`/flights/${flightId}`);
  const t = await page.getByText(/\d+ seats left|No seats left/).first().textContent();
  return /No seats/.test(t ?? "") ? 0 : Number(t!.match(/(\d+) seats left/)![1]);
}

test("A-C20 after paying, seats left goes down and does not go back up after 10 minutes", async ({ page, ev }) => {
  test.setTimeout(20 * MIN);
  await loginMain(page);
  const f = await makeFlight("CAI", "LHR", 40, [ECO(10, 15000)]);
  const before = await seatsLeft(page, f.id);
  const h = await hold(page.request, [{ flightId: f.id, cabinClass: "economy" }], [adultP("Seat One"), adultP("Seat Two")]);
  await payApi(page.request, "flight", h.id);
  const after = await seatsLeft(page, f.id);
  ev.note(`${f.flightNumber}: ${before} seats left before, ${after} right after paying for 2 passengers`);
  expect(after).toBe(before - 2);
  await page.waitForTimeout(11 * MIN);
  const later = await seatsLeft(page, f.id);
  ev.note(`11 minutes later: ${later} seats left`);
  expect(later).toBe(after);
});

test("A-C25 an unpaid booking becomes Expired after 10 minutes and its seats are free again", async ({ page, ev }) => {
  test.setTimeout(20 * MIN);
  await loginMain(page);
  const f = await makeFlight("CAI", "LHR", 41, [ECO(10, 15000)]);
  const before = await seatsLeft(page, f.id);
  // start the booking in the UI, stop at the payment step
  await page.goto(`/flights/${f.id}/book?cabinClass=economy&adults=1`);
  const card = page.getByRole("group", { name: "Adult 1", exact: true });
  await card.getByLabel(/Full name/).fill("Expiry Tester");
  await card.getByLabel(/Date of birth/).fill("1990-01-01");
  await card.getByLabel(/Passport or ID number/).fill("A1234567");
  await page.getByRole("button", { name: "Continue" }).click();
  const held = page.waitForResponse((r) => r.url().includes("/api/flight-bookings/hold") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Proceed to payment" }).click();
  const id = ((await (await held).json()) as { id: string }).id;
  await expect(page.getByRole("checkbox", { name: ACCEPT })).toBeVisible();
  const heldAt = Date.now();
  const during = await seatsLeft(page, f.id);
  ev.note(`${f.flightNumber}: ${before} seats left, ${during} while the unpaid booking holds a seat`);
  expect(during).toBe(before - 1);
  await expect.poll(async () => (await booking(page.request, "flight", id)).status, { timeout: 14 * MIN, intervals: [30_000] }).toBe("expired");
  ev.note(`booking became Expired ${((Date.now() - heldAt) / MIN).toFixed(1)} minutes after the hold`);
  const freed = await seatsLeft(page, f.id);
  ev.note(`${freed} seats left after expiry`);
  expect(freed).toBe(before);
  await page.goto(`/bookings/flights/${id}`);
  await expect(page.getByRole("main")).toContainText(/Expired/);
});

test("A-C26 an Expired booking can no longer be paid (no Continue payment)", async ({ page, ev }) => {
  test.setTimeout(20 * MIN);
  await loginMain(page);
  const f = await makeFlight("CAI", "LHR", 42, [ECO(10, 15000)]);
  const h = await hold(page.request, [{ flightId: f.id, cabinClass: "economy" }], [adultP("Expired Payer")]);
  await page.goto(`/bookings/flights/${h.id}`);
  await expect(page.getByRole("link", { name: "Continue payment" })).toBeVisible();
  ev.note("while pending: Continue payment is shown");
  await expect.poll(async () => (await booking(page.request, "flight", h.id)).status, { timeout: 14 * MIN, intervals: [30_000] }).toBe("expired");
  await page.goto(`/checkout/flight/${h.id}`);
  const expiredMsg = page.getByText("this booking can no longer be paid");
  await expect(expiredMsg).toBeVisible({ timeout: 60_000 });
  ev.note(`checkout page of the expired booking: "${(await page.getByRole("main").innerText()).replace(/\s+/g, " ").match(/Your hold[^.]*\./)?.[0] ?? ""}" with a "Search again" button`);
  await page.screenshot({ path: `${OUT}/A-C26-checkout.png` });
  const payBtn = await page.getByRole("button", { name: "Pay", exact: true }).isVisible().catch(() => false);
  ev.note(`opening /checkout for the expired booking: Pay button ${payBtn ? "VISIBLE" : "not shown"}`);
  const api = await page.request.post("/api/payments", { data: { bookingType: "flight", bookingId: h.id, paymentMethodId: "pm_card_visa" } });
  ev.note(`paying through the API is refused with ${api.status()}`);
  expect(api.ok()).toBe(false);
  expect(payBtn).toBe(false);
  await page.goto(`/bookings/flights/${h.id}`);
  await expect(page.getByRole("main")).toContainText(/Expired/);
  await expect(page.getByRole("link", { name: "Continue payment" })).toHaveCount(0);
});

test("A-D18 an unpaid hotel reservation expires after 10 minutes and its rooms are free again", async ({ page, ev }) => {
  test.setTimeout(20 * MIN);
  await loginMain(page);
  const r = await makeRoom(page.request, 45, 2);
  const free = async () => {
    const d = (await (await page.request.get(`/api/hotels/${r.hotelId}?checkIn=${r.checkIn}&checkOut=${r.checkOut}`)).json()) as { availableRooms?: { id: string }[] };
    return (d.availableRooms ?? []).some((x) => x.id === r.roomId);
  };
  expect(await free(), "room free before").toBe(true);
  const res = await holdRooms(page.request, [r]);
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { id: string }).id;
  const heldAt = Date.now();
  expect(await free(), "room not free while held").toBe(false);
  ev.note(`room ${r.roomNumber}: free before, not free while the unpaid reservation holds it`);
  await expect.poll(async () => (await booking(page.request, "hotel", id)).status, { timeout: 14 * MIN, intervals: [30_000] }).toBe("expired");
  ev.note(`reservation became Expired ${((Date.now() - heldAt) / MIN).toFixed(1)} minutes after the hold`);
  expect(await free(), "room free again").toBe(true);
  ev.note("room free again after expiry");
  await page.goto(`/bookings/hotels/${id}`);
  await expect(page.getByRole("main")).toContainText(/Expired/);
  await expect(page.getByRole("link", { name: "Continue payment" })).toHaveCount(0);
});
