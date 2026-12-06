// FlightBookingActions on P-39: the airline moderator cancels one booking or edits its passenger names.
// source: 01-questions.md Q21 ANSWER "moderators (own provider's bookings) can: ... cancel a booking; edit booking
//   details"; Q24 ANSWER "names/contact only (passenger names ...)"; Excel PAY-03 (Mandatory row 58)
//   "provider-initiated cancellations at 100%", "The user receives an in-app notification"; GEN-03 (confirm a
//   destructive action first); GEN-02 (field errors under the field).
// not in source (Q0): the button labels, dialog texts and toasts; the routes (openapi POST
//   /api/flights/{id}/bookings/{bookingId}/cancel, PATCH /api/flights/{id}/bookings/{bookingId}).
// Faked: fetch (backend), the Next.js router and the toast.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("sonner", () => ({ toast }));

import { FlightBookingActions } from "./flight-booking-actions";

const FLIGHT = "665f1c2a9b1e8a00123400a1";
const BOOKING = { id: "b1", reference: "TP7K2Q", passengerNames: ["Mona Adell", "Omar Adel"] };
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const apiError = (status: number, message: string, fieldErrors?: { field: string; messages: string[] }[]) =>
  json(status, { statusCode: status, error: "ERROR", message, fieldErrors });
const sent = (call = 0) => JSON.parse(fetchMock.mock.calls[call][1].body as string);
const renderActions = () => render(<FlightBookingActions flightId={FLIGHT} booking={BOOKING} />);
const openEdit = () => fireEvent.click(screen.getByRole("button", { name: "Edit names of booking TP7K2Q" }));
const nameInput = (n: number) => screen.getByLabelText(new RegExp(`^Passenger ${n} full name`)) as HTMLInputElement;
const type = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save names" }));

// --- Cancel (Q21, PAY-03, GEN-03) ---

test("cancel asks first, saying the refund is 100% and the traveller is notified", () => {
  renderActions();
  fireEvent.click(screen.getByRole("button", { name: "Cancel booking TP7K2Q" }));
  const dialog = screen.getByRole("alertdialog");
  expect(dialog.textContent).toContain("Cancel booking TP7K2Q?");
  expect(dialog.textContent).toContain(
    "The booking will be cancelled with a 100% refund to the traveller, its seats go back on sale and the traveller is notified. This cannot be undone.",
  );
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep booking" }));
  expect(fetchMock).not.toHaveBeenCalled();
});

test("confirming cancels this booking of this flight, shows a success toast and refreshes the list", async () => {
  fetchMock.mockResolvedValue(json(200, { id: "b1", status: "cancelled", refund: { amount: 30000 } }));
  renderActions();
  fireEvent.click(screen.getByRole("button", { name: "Cancel booking TP7K2Q" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm cancellation" }));
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith("Booking TP7K2Q cancelled with a 100% refund. The traveller was notified."),
  );
  expect(fetchMock.mock.calls.map((c) => [c[0], c[1].method])).toEqual([
    [`/api/flights/${FLIGHT}/bookings/b1/cancel`, "POST"],
  ]);
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

test("a refused cancellation shows the backend message and changes nothing", async () => {
  fetchMock.mockResolvedValue(apiError(409, "The flight has already departed; the booking cannot be cancelled."));
  renderActions();
  fireEvent.click(screen.getByRole("button", { name: "Cancel booking TP7K2Q" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm cancellation" }));
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith("The flight has already departed; the booking cannot be cancelled."),
  );
  expect(router.refresh).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
});

// --- Edit names (Q21, Q24) ---

test("edit shows one field per passenger with the current names, and no other booking field", () => {
  renderActions();
  openEdit();
  expect(nameInput(1).value).toBe("Mona Adell");
  expect(nameInput(2).value).toBe("Omar Adel");
  expect(screen.getAllByRole("textbox")).toHaveLength(2);
});

test("saving sends only the names, in passenger order, then closes, toasts and refreshes", async () => {
  fetchMock.mockResolvedValue(json(200, { id: "b1", passengerNames: ["Mona Adel", "Omar Adel"] }));
  renderActions();
  openEdit();
  type(nameInput(1), "  Mona Adel ");
  save();
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Passenger names of booking TP7K2Q updated."));
  expect(fetchMock.mock.calls.map((c) => [c[0], c[1].method])).toEqual([[`/api/flights/${FLIGHT}/bookings/b1`, "PATCH"]]);
  expect(sent()).toEqual({ passengers: [{ fullName: "Mona Adel" }, { fullName: "Omar Adel" }] });
  expect(router.refresh).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a blank name is refused before sending (FLT-19 full name)", () => {
  renderActions();
  openEdit();
  type(nameInput(2), "   ");
  save();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(nameInput(2).getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("Enter the passenger's full name.")).toBeTruthy();
});

test("a field error from the backend is shown under that passenger's field; the dialog stays open", async () => {
  fetchMock.mockResolvedValue(
    apiError(400, "Validation failed", [{ field: "passengers.1.fullName", messages: ["fullName must be 1 to 100 characters"] }]),
  );
  renderActions();
  openEdit();
  save();
  await waitFor(() => expect(screen.getByText("fullName must be 1 to 100 characters")).toBeTruthy());
  expect(nameInput(2).getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(router.refresh).not.toHaveBeenCalled();
});

test("any other refusal shows the backend message in the dialog", async () => {
  fetchMock.mockResolvedValue(apiError(409, "This booking is cancelled; only a confirmed booking can be edited."));
  renderActions();
  openEdit();
  save();
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain("This booking is cancelled; only a confirmed booking can be edited."),
  );
  expect(router.refresh).not.toHaveBeenCalled();
});
