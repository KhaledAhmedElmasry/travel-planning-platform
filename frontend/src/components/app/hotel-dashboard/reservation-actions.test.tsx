// ReservationActions on P-47 (HTL-22 + Q21 ANSWER: the hotel moderator cancels a booking and edits booking
// details; Q24 ANSWER: edit = guest name and contact only). GEN-03 confirmation before cancelling.
// Only fetch, the router and the toast are faked.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }));

import { ReservationActions } from "./reservation-actions";
import type { Reservation } from "@/app/hotel/hotel-overview";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  toast.success.mockReset();
  toast.error.mockReset();
  refresh.mockReset();
});

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function stubFetch(response: () => Response) {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => response());
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const reservation = (over: Partial<Reservation> = {}): Reservation => ({
  id: "b1",
  reference: "TP7K2Q",
  guest: { id: "u1", name: "Mona Adel", email: "mona@x.io", phone: null },
  rooms: [{ roomId: "r1", roomNumber: "101", type: "Double" }],
  checkIn: "2027-03-15",
  checkOut: "2027-03-18",
  status: "confirmed",
  ...over,
});

const sentJson = (fetchMock: ReturnType<typeof stubFetch>, call = 0) => JSON.parse(String(fetchMock.mock.calls[call][1].body));

// source: GEN-11 "Confirmed -> Cancelled (user or provider cancellation)" (only Confirmed can be cancelled);
// editable statuses: not in source (Q0, backend allows Confirmed only)
test.each(["pending_payment", "cancelled", "completed", "expired"] as const)("a %s reservation offers no actions", (status) => {
  render(<ReservationActions hotelId="h1" reservation={reservation({ status })} />);
  expect(screen.queryByRole("button")).toBeNull();
});

// source: Excel GEN-03 "ask for confirmation before destructive actions (delete, cancel)"; Q21 "cancel a booking"
test("Cancel sends nothing until the cancellation is confirmed", async () => {
  const fetchMock = stubFetch(() => jsonResponse(200, {}));
  render(<ReservationActions hotelId="h1" reservation={reservation()} />);

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByRole("heading").textContent).toBe("Cancel reservation TP7K2Q?");
  // source: PAY-03 "provider-initiated cancellations at 100%" + "The user receives an in-app notification"
  expect(dialog.textContent).toContain("The guest gets a full refund of the amount paid and an in-app notification.");
  expect(fetchMock).not.toHaveBeenCalled();
});

// source: Q21 cancel; openapi POST /api/hotels/{id}/reservations/{reservationId}/cancel
test("confirming sends the cancellation, says so and reloads the list", async () => {
  const fetchMock = stubFetch(() => jsonResponse(200, { id: "b1", status: "cancelled" }));
  render(<ReservationActions hotelId="h1" reservation={reservation()} />);

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel reservation" }));

  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Reservation TP7K2Q cancelled. The guest gets a full refund."));
  expect(fetchMock.mock.calls.map((c) => [c[0], c[1].method])).toEqual([["/api/hotels/h1/reservations/b1/cancel", "POST"]]);
  expect(refresh).toHaveBeenCalledTimes(1);
});

// source: GEN-16 error feedback; backend 409 when the check-in date was reached (same rule as HTL-21, Q0)
test("a refused cancellation shows the backend's message and keeps the list", async () => {
  stubFetch(() =>
    jsonResponse(409, {
      statusCode: 409,
      error: "CONFLICT",
      message: "The check-in date has been reached; the reservation can no longer be cancelled.",
    }),
  );
  render(<ReservationActions hotelId="h1" reservation={reservation()} />);

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel reservation" }));

  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith("The check-in date has been reached; the reservation can no longer be cancelled."),
  );
  expect(refresh).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
  // The confirmation stays open so the moderator can retry or back out (ConfirmDialog contract, Q0).
  expect(screen.getByRole("alertdialog")).toBeTruthy();
});

// source: Q24 "names/contact only (guest names, contact details)"
test("Edit guest opens a form with the guest's current name, email and phone", async () => {
  render(<ReservationActions hotelId="h1" reservation={reservation({ guest: { id: "u1", name: "Mona Adel", email: "mona@x.io", phone: "+20 100 1234567" } })} />);

  fireEvent.click(screen.getByRole("button", { name: "Edit guest" }));

  const dialog = await screen.findByRole("dialog");
  expect((within(dialog).getByLabelText(/Guest name/) as HTMLInputElement).value).toBe("Mona Adel");
  expect((within(dialog).getByLabelText(/Email/) as HTMLInputElement).value).toBe("mona@x.io");
  expect((within(dialog).getByLabelText(/Phone/) as HTMLInputElement).value).toBe("+20 100 1234567");
  // Q24: no dates, rooms or status in the form
  expect(within(dialog).getAllByRole("textbox")).toHaveLength(3);
});

// source: Q24; openapi PATCH /api/hotels/{id}/reservations/{reservationId}
test("saving sends only the guest name and contact, says so and reloads the list", async () => {
  const fetchMock = stubFetch(() => jsonResponse(200, reservation()));
  render(<ReservationActions hotelId="h1" reservation={reservation()} />);

  fireEvent.click(screen.getByRole("button", { name: "Edit guest" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText(/Guest name/), { target: { value: "Mona Ali" } });
  fireEvent.change(within(dialog).getByLabelText(/Phone/), { target: { value: "+20 100 7654321" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save guest details" }));

  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Guest details saved."));
  expect(fetchMock.mock.calls[0][0]).toBe("/api/hotels/h1/reservations/b1");
  expect(fetchMock.mock.calls[0][1].method).toBe("PATCH");
  expect(sentJson(fetchMock)).toEqual({ guestName: "Mona Ali", guestEmail: "mona@x.io", guestPhone: "+20 100 7654321" });
  expect(refresh).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

// source: backend: guestPhone, when sent, must be a phone number (Q0); an empty phone is left out
test("an empty phone is not sent", async () => {
  const fetchMock = stubFetch(() => jsonResponse(200, reservation()));
  render(<ReservationActions hotelId="h1" reservation={reservation()} />);

  fireEvent.click(screen.getByRole("button", { name: "Edit guest" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Save guest details" }));

  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(sentJson(fetchMock)).toEqual({ guestName: "Mona Adel", guestEmail: "mona@x.io" });
});

// source: Excel GEN-02 "field-level validation messages on all forms"
test("an empty guest name or email is shown under the field and nothing is sent", async () => {
  const fetchMock = stubFetch(() => jsonResponse(200, reservation()));
  render(<ReservationActions hotelId="h1" reservation={reservation()} />);

  fireEvent.click(screen.getByRole("button", { name: "Edit guest" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText(/Guest name/), { target: { value: "  " } });
  fireEvent.change(within(dialog).getByLabelText(/Email/), { target: { value: "" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save guest details" }));

  expect(await within(dialog).findAllByText("Enter the guest's name.")).not.toHaveLength(0);
  expect(within(dialog).getAllByText("Enter an email address.")).not.toHaveLength(0);
  expect(fetchMock).not.toHaveBeenCalled();
});

// source: Excel GEN-02 field-level messages; backend 400 fieldErrors
test("a field error from the backend is shown under that field and the dialog stays open", async () => {
  stubFetch(() =>
    jsonResponse(400, {
      statusCode: 400,
      error: "BAD_REQUEST",
      message: "Validation failed",
      fieldErrors: [{ field: "guestEmail", messages: ["Enter a valid email address"] }],
    }),
  );
  render(<ReservationActions hotelId="h1" reservation={reservation()} />);

  fireEvent.click(screen.getByRole("button", { name: "Edit guest" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText(/Email/), { target: { value: "mona@x" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save guest details" }));

  expect(await within(dialog).findAllByText("Enter a valid email address")).not.toHaveLength(0);
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(refresh).not.toHaveBeenCalled();
});
