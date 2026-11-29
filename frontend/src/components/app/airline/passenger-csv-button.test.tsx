// PassengerCsvButton (FLT-29 "export the passenger list as CSV"; spec P-39 "Export passenger list as CSV" button).
// Faked: fetch (backend), the toast, object URLs and the link click (browser APIs jsdom lacks).
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { PassengerCsvButton } from "./passenger-csv-button";

const FLIGHT = "665f1c2a9b1e8a00123400a1";
// source: openapi GET /api/flights/{id}/passengers/export
const CSV = "reference,passengerName,type,cabin,status\nTP7K2Q,Mona Adel,adult,economy,confirmed\n";
const blobs: Blob[] = [];
const createObjectURL = vi.fn((blob: Blob) => {
  blobs.push(blob);
  return "blob:csv-1";
});
const revokeObjectURL = vi.fn();
const clicked: { href: string; download: string }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ href: this.getAttribute("href") ?? "", download: this.download });
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  clicked.length = 0;
  blobs.length = 0;
  toast.success.mockReset();
  toast.error.mockReset();
});

const csv = (headers: Record<string, string> = { "content-disposition": `attachment; filename="passengers-${FLIGHT}.csv"` }) =>
  new Response(CSV, { status: 200, headers: { "content-type": "text/csv; charset=utf-8", ...headers } });
const failure = (statusCode: number, error: string, message: string) =>
  new Response(JSON.stringify({ statusCode, error, message }), { status: statusCode, headers: { "content-type": "application/json" } });
const button = () => screen.getByRole("button", { name: "Export passenger CSV" });

function clickWith(answer: () => Promise<Response>) {
  const fetchMock = vi.fn<(path: string) => Promise<Response>>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(<PassengerCsvButton flightId={FLIGHT} />);
  fireEvent.click(button());
  return fetchMock;
}

// source: Excel FLT-29; backend FlightsController disposition filename="passengers-<flight id>.csv"
test("downloads the flight's passenger list with the backend's file name and content", async () => {
  const fetchMock = clickWith(async () => csv());
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Passenger list downloaded."));
  expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([`/api/flights/${FLIGHT}/passengers/export`]);
  expect(clicked).toEqual([{ href: "blob:csv-1", download: `passengers-${FLIGHT}.csv` }]);
  expect(blobs.map((b) => b.size)).toEqual([CSV.length]);
  expect(toast.error).not.toHaveBeenCalled();
});

// source: apiBlob "filename is the one in the backend's Content-Disposition, else null"
test("without a file name from the backend the file is passengers.csv", async () => {
  clickWith(async () => csv({}));
  await waitFor(() => expect(clicked).toEqual([{ href: "blob:csv-1", download: "passengers.csv" }]));
});

// source: MDN URL.createObjectURL (the file stays in memory until it is revoked)
test("frees the file after the download, not before", async () => {
  clickWith(async () => csv());
  await waitFor(() => expect(clicked).toHaveLength(1));
  expect(revokeObjectURL).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(revokeObjectURL.mock.calls).toEqual([["blob:csv-1"]]);
});

// source: openapi 403 / 404; ACC-15 deactivated airline is a 403 too; same as the itinerary ExportPdfButton
test.each([
  [403, "FORBIDDEN", "Not the moderator of this flight's airline."],
  [404, "NOT_FOUND", "Flight not found."],
])("a %i shows the backend's message and downloads nothing", async (status, error, message) => {
  clickWith(async () => failure(status, error, message));
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
  expect(toast.error).toHaveBeenCalledWith(message);
  expect(clicked).toEqual([]);
  expect(toast.success).not.toHaveBeenCalled();
});

// source: GEN-16; a network failure is handled too (not only ApiError)
test("a network failure shows a message and the button works again", async () => {
  clickWith(async () => {
    throw new TypeError("Failed to fetch");
  });
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("We couldn't export the passenger list. Please try again."));
  await waitFor(() => expect(button().hasAttribute("disabled")).toBe(false));
  expect(clicked).toEqual([]);
});

// source: GEN-16 loading feedback; no double submit
test("a second click while downloading sends nothing, and the button is busy until the file came", async () => {
  let answer!: (r: Response) => void;
  const fetchMock = clickWith(() => new Promise<Response>((resolve) => (answer = resolve)));
  await waitFor(() => expect(button().getAttribute("aria-busy")).toBe("true"));
  fireEvent.click(button());
  expect(fetchMock).toHaveBeenCalledTimes(1);
  answer(csv());
  await waitFor(() => expect(button().getAttribute("aria-busy")).toBeNull());
  expect(clicked).toHaveLength(1);
});
