// ReservationsCsvButton (HTL-22 + Q21 ANSWER "view + export passenger list" for the hotel moderator).
// Same approach as the airline PassengerCsvButton (FLT-29). Faked: fetch, the toast, object URLs and the link click.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { ReservationsCsvButton } from "./reservations-csv-button";

const HOTEL = "665f1c2a9b1e8a00123400b2";
// source: openapi GET /api/hotels/{id}/reservations/export (columns not in source, Q0)
const CSV = "reference,guestName,guestEmail,guestPhone,rooms,checkIn,checkOut,status\nTP7K2Q,Mona Adel,mona@x.io,,101,2027-03-15,2027-03-18,confirmed\n";
const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:csv-1");
const revokeObjectURL = vi.fn();
const clicked: { href: string; download: string }[] = [];

beforeEach(() => {
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ href: this.getAttribute("href") ?? "", download: this.download });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  createObjectURL.mockClear();
  clicked.length = 0;
  toast.success.mockReset();
  toast.error.mockReset();
});

const button = () => screen.getByRole("button", { name: "Export reservations CSV" });

function clickWith(answer: () => Promise<Response>) {
  const fetchMock = vi.fn<(path: string) => Promise<Response>>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(<ReservationsCsvButton hotelId={HOTEL} />);
  fireEvent.click(button());
  return fetchMock;
}

// source: Q21 ANSWER "export passenger list"; backend disposition filename="reservations-<hotel id>.csv" (Q0)
test("downloads the hotel's reservation list with the backend's file name", async () => {
  const fetchMock = clickWith(
    async () =>
      new Response(CSV, {
        status: 200,
        headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="reservations-${HOTEL}.csv"` },
      }),
  );
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Reservation list downloaded."));
  expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([`/api/hotels/${HOTEL}/reservations/export`]);
  expect(clicked).toEqual([{ href: "blob:csv-1", download: `reservations-${HOTEL}.csv` }]);
});

// source: Q21 (own hotel only) -> backend 403 message; GEN-16 error feedback
test("a 403 shows the backend's message and downloads nothing", async () => {
  clickWith(
    async () =>
      new Response(JSON.stringify({ statusCode: 403, error: "FORBIDDEN", message: "You can only manage the hotel you are assigned to." }), {
        status: 403,
        headers: { "content-type": "application/json" },
      }),
  );
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("You can only manage the hotel you are assigned to."));
  expect(clicked).toEqual([]);
});

// source: GEN-16; a network failure is handled too
test("a network failure shows a message", async () => {
  clickWith(async () => {
    throw new TypeError("Failed to fetch");
  });
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("We couldn't export the reservations. Please try again."));
  expect(clicked).toEqual([]);
});
