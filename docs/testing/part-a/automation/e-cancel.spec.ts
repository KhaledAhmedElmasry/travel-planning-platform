// Section E: Cancellations and refunds. Own Demo Air flights / Demo Hotel Cairo rooms at exact days ahead so each tier
// (14+ = 100%, 7-13 = 50%, 2-6 = 25%, < 2 = 0%) is hit; cancelling is done in the UI with the confirm pop-up.
import type { Page } from "@playwright/test";
import { test, expect, loginMain, loginTraveler1, money } from "./fixtures";
import { makeFlight, ECO, paidFlight, hold, payApi, booking, waitStatus, makeRoom, paidStay, holdRooms, payInUi, adultP, type Booking } from "./tx";

async function cancelInUi(page: Page, kind: "flight" | "hotel", b: Booking, pct: number) {
  await page.goto(`/bookings/${kind}s/${b.id}`);
  const btn = kind === "flight" ? "Cancel booking" : "Cancel reservation";
  await page.getByRole("button", { name: btn, exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  if (pct > 0) await expect(dialog.getByText(`(${pct}%)`)).toBeVisible();
  else await expect(dialog.getByText("No refund (0%).")).toBeVisible();
  if (pct > 0) await expect(dialog).toContainText(money(Math.floor((b.totalAmount * pct) / 100)));
  const dialogText = (await dialog.innerText()).replace(/\s+/g, " ");
  await dialog.getByRole("button", { name: btn, exact: true }).click();
  await expect(page.getByText(kind === "flight" ? "Booking cancelled" : "Reservation cancelled").first()).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();
  return dialogText;
}

for (const [id, day, pct] of [["A-E01", 20, 100], ["A-E02", 10, 50], ["A-E03", 4, 25], ["A-E04", 1, 0]] as const) {
  test(`${id} cancel a flight ${day} days before departure: ${pct}% refund`, async ({ page, ev }) => {
    await loginMain(page);
    const f = await makeFlight("CAI", "FRA", day, [ECO(30, 20000)]);
    const b = await paidFlight(page.request, f);
    expect(b.cancellation.refundPercentage, "tier offered").toBe(pct);
    const dlg = await cancelInUi(page, "flight", b, pct);
    const after = await booking(page.request, "flight", b.id);
    expect(after.status).toBe("cancelled");
    if (pct > 0) expect(after.refund?.amount).toBe(Math.floor((b.totalAmount * pct) / 100));
    else expect(after.refund).toBeNull();
    ev.note(`${f.flightNumber} departs in ${b.cancellation.daysBefore} days; paid ${money(b.totalAmount)}; pop-up: "${dlg.slice(0, 140)}"; refund ${after.refund ? money(after.refund.amount) : "none"}; status Cancelled`);
  });
}

test("A-E05 cancel a round trip: whole booking cancelled, refund by the outbound date", async ({ page, ev }) => {
  await loginMain(page);
  const out = await makeFlight("CAI", "FRA", 10, [ECO(30, 20000)]);
  const back = await makeFlight("FRA", "CAI", 20, [ECO(30, 20000)]);
  const h = await hold(page.request, [{ flightId: out.id, cabinClass: "economy" }, { flightId: back.id, cabinClass: "economy" }]);
  const b = await payApi(page.request, "flight", h.id);
  expect(b.cancellation.refundPercentage, "outbound 10 days -> 50%, not the return's 100%").toBe(50);
  await cancelInUi(page, "flight", b, 50);
  const after = (await (await page.request.get(`/api/flight-bookings/${b.id}`)).json()) as Booking & { segments: unknown[] };
  expect(after.status).toBe("cancelled");
  expect(after.refund?.amount).toBe(Math.floor(b.totalAmount * 0.5));
  ev.note(`outbound in 10 days, return in 20 days: 50% of ${money(b.totalAmount)} = ${money(after.refund!.amount)}; both flights cancelled together`);
});

test("A-E06 a flight that already departed cannot be cancelled (demo.traveler1 past booking)", async ({ page, ev }) => {
  await loginTraveler1(page);
  const r = (await (await page.request.get("/api/flight-bookings?group=past&page=1")).json()) as { items: { id: string; status: string }[] };
  const b = r.items[0];
  await page.goto(`/bookings/flights/${b.id}`);
  await expect(page.getByRole("button", { name: "Cancel booking", exact: true })).toHaveCount(0);
  const api = await booking(page.request, "flight", b.id);
  expect(api.cancellation.cancellable).toBe(false);
  ev.note(`past booking status ${b.status}: no Cancel button; API cancellable=false (${api.cancellation.reason ?? ""})`);
});

for (const [id, day, pct] of [["A-E07", 20, 100], ["A-E08", 10, 50], ["A-E09", 1, 0]] as const) {
  test(`${id} cancel a hotel reservation ${day} days before check-in: ${pct}% refund`, async ({ page, ev }) => {
    await loginMain(page);
    const r = await makeRoom(page.request, day, 2, { price: 10000 });
    const b = await paidStay(page.request, [r]);
    expect(b.cancellation.refundPercentage).toBe(pct);
    const dlg = await cancelInUi(page, "hotel", b, pct);
    const after = await booking(page.request, "hotel", b.id);
    expect(after.status).toBe("cancelled");
    ev.note(`check-in ${r.checkIn} (${b.cancellation.daysBefore} days); paid ${money(b.totalAmount)}; pop-up: "${dlg.slice(0, 120)}"; refund ${after.refund ? money(after.refund.amount) : "none"}`);
  });
}

test("A-E10 hotel with check-in today, paid: it cannot be cancelled", async ({ page, ev }) => {
  await loginMain(page);
  const r = await makeRoom(page.request, 0, 1);
  const b = await paidStay(page.request, [r]);
  await page.goto(`/bookings/hotels/${b.id}`);
  await expect(page.getByText("Confirmed", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel reservation", exact: true })).toHaveCount(0);
  const api = await booking(page.request, "hotel", b.id);
  expect(api.cancellation.cancellable).toBe(false);
  ev.note(`${b.reference}: check-in ${r.checkIn} (today), check-out ${r.checkOut}; no Cancel button; reason "${api.cancellation.reason ?? ""}". This stay is used for section F once completed.`);
  require("node:fs").writeFileSync(require("node:path").join(__dirname, ".state", "todaystay.json"), JSON.stringify({ id: b.id, reference: b.reference, hotelId: r.hotelId }));
});

test("A-E11 the pop-up shows the refund; pressing Keep booking changes nothing", async ({ page, ev }) => {
  await loginMain(page);
  const f = await makeFlight("CAI", "FRA", 21, [ECO(30, 20000)]);
  const b = await paidFlight(page.request, f);
  await page.goto(`/bookings/flights/${b.id}`);
  await page.getByRole("button", { name: "Cancel booking", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText(money(b.totalAmount));
  await expect(dialog.getByText("(100%)")).toBeVisible();
  const dismiss = dialog.getByRole("button").filter({ hasNotText: /^Cancel booking$/ }).first();
  const label = (await dismiss.innerText()).trim();
  await page.screenshot({ path: require("node:path").join(require("./fixtures").OUT, "A-E11-popup.png") });
  await dismiss.click();
  await expect(dialog).toHaveCount(0);
  expect((await booking(page.request, "flight", b.id)).status).toBe("confirmed");
  await expect(page.getByText("Confirmed", { exact: true }).first()).toBeVisible();
  ev.note(`pop-up shows refund ${money(b.totalAmount)} (100%); "${label}" closes it, booking still Confirmed (see also A-E11-popup.png)`);
});

test("A-E12 after cancelling: status Cancelled, refund Pending then Refunded, no cancel button", async ({ page, ev }) => {
  test.setTimeout(240_000);
  await loginMain(page);
  const f = await makeFlight("CAI", "FRA", 22, [ECO(30, 20000)]);
  const b = await paidFlight(page.request, f);
  await cancelInUi(page, "flight", b, 100);
  const region = page.getByRole("region", { name: "Refund status" });
  await expect(region).toBeVisible();
  const first = (await region.innerText()).replace(/\s+/g, " ");
  await expect.poll(async () => (await booking(page.request, "flight", b.id)).refund?.status, { timeout: 180_000, intervals: [3000] }).toBe("refunded");
  await page.reload();
  await expect(region.getByText("Refunded", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel booking", exact: true })).toHaveCount(0);
  ev.note(`right after cancel: "${first}"; later: Refunded; no Cancel button`);
});

test("A-E13 a notification about the cancellation and refund appears", async ({ page, ev }) => {
  await loginMain(page);
  const f = await makeFlight("CAI", "FRA", 23, [ECO(30, 20000)]);
  const b = await paidFlight(page.request, f);
  await cancelInUi(page, "flight", b, 100);
  await page.waitForTimeout(3000);
  await page.goto("/notifications");
  const items = page.getByRole("main").getByText(b.reference!);
  await expect(items.first()).toBeVisible();
  const texts = (await page.getByRole("main").innerText()).split("\n").filter((l) => /cancel|refund/i.test(l)).slice(0, 4);
  ev.note(`notifications: ${texts.join(" | ")}`);
});

test("A-E14 a hotel reservation can only be cancelled as a whole", async ({ page, ev }) => {
  await loginMain(page);
  const a = await makeRoom(page.request, 25), c = await makeRoom(page.request, 25);
  const b = await paidStay(page.request, [a, c]);
  await page.goto(`/bookings/hotels/${b.id}`);
  await expect(page.getByRole("main")).toContainText(a.roomNumber);
  await expect(page.getByRole("main")).toContainText(c.roomNumber);
  await expect(page.getByRole("button", { name: /cancel/i })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Cancel reservation", exact: true })).toBeVisible();
  ev.note(`2-room reservation ${b.reference}: one button "Cancel reservation", no per-room cancel`);
});

test("A-E15 cancelled seats and rooms can be booked again", async ({ page, ev }) => {
  await loginMain(page);
  const f = await makeFlight("CAI", "FRA", 24, [ECO(1, 20000)]);
  const b = await paidFlight(page.request, f);
  expect((await page.request.post("/api/flight-bookings/hold", { data: { segments: [{ flightId: f.id, cabinClass: "economy" }], passengers: [adultP()] } })).status(), "sold out before").not.toBe(201);
  await cancelInUi(page, "flight", b, 100);
  const again = await hold(page.request, [{ flightId: f.id, cabinClass: "economy" }]);
  const r = await makeRoom(page.request, 26);
  const s = await paidStay(page.request, [r]);
  await cancelInUi(page, "hotel", s, 100);
  const roomAgain = await holdRooms(page.request, [r]);
  expect(roomAgain.status()).toBe(201);
  await page.goto(`/flights/${f.id}`);
  ev.note(`1-seat flight ${f.flightNumber}: full before, booked again after cancel (hold ${again.id}); room ${r.roomNumber}: held again after cancel`);
});

test("A-E16 card 5126: cancel, about a minute later the refund shows Failed", async ({ page, ev }) => {
  test.setTimeout(300_000);
  await loginMain(page);
  const f = await makeFlight("CAI", "FRA", 27, [ECO(30, 20000)]);
  const h = await hold(page.request, [{ flightId: f.id, cabinClass: "economy" }]);
  await page.goto(`/checkout/flight/${h.id}`);
  await payInUi(page, "4000000000005126");
  await expect(page).toHaveURL(new RegExp(`/checkout/flight/${h.id}/done$`), { timeout: 90_000 });
  const b = await waitStatus(page.request, "flight", h.id, "confirmed");
  await cancelInUi(page, "flight", b, 100);
  const t0 = Date.now();
  await expect.poll(async () => (await booking(page.request, "flight", b.id)).refund?.status, { timeout: 240_000, intervals: [5000] }).toBe("failed");
  const secs = Math.round((Date.now() - t0) / 1000);
  await page.reload();
  await expect(page.getByRole("region", { name: "Refund status" })).toContainText(/failed/i);
  ev.note(`paid with 4000 0000 0000 5126, cancelled; the refund turned Failed about ${secs} s after cancelling; page shows "Refund failed"`);
});
