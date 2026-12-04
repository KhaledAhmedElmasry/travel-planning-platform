// CabinsEditor and CancelFlightControl on P-38 (FLT-04 cabins, FLT-05 cabin edits, FLT-06 cancel, FLT-30 status).
// Faked: fetch (backend), the Next.js router, the toast and the browser APIs jsdom lacks.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("sonner", () => ({ toast }));

import { CabinsEditor, CancelFlightControl, type FlightCabin } from "./cabins-editor";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// source: openapi POST /api/flights/{id}/cabins 201 example (economy, 150 seats, 25000 cents, 1 bag, 23 kg);
// 3 booked or held seats as in the PATCH 400 example.
const ECONOMY: FlightCabin = {
  id: "c1",
  cabinClass: "economy",
  seats: 150,
  bookedSeats: 2,
  heldSeats: 1,
  availableSeats: 147,
  price: 25000,
  freeBags: 1,
  maxBagWeightKg: 23,
};
const FLIGHT = { id: "f1", flightNumber: "MS911", status: "scheduled", cabins: [ECONOMY] };

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
function apiError(status: number, message: string, fieldErrors?: { field: string; messages: string[] }[]) {
  return json(status, { statusCode: status, error: "ERROR", message, fieldErrors });
}
function renderEditor({ cabins = [ECONOMY], editable = true } = {}) {
  return render(<CabinsEditor flightId="f1" cabins={cabins} currency="USD" editable={editable} />);
}
const sent = (call = 0) => JSON.parse(fetchMock.mock.calls[call][1].body as string);
const type = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const messagesOf = (control: HTMLElement) =>
  (control.getAttribute("aria-describedby")?.split(" ") ?? []).map((id) => document.getElementById(id)!.textContent!);

const row = (name = "Economy") => within(screen.getByRole("article", { name }));
const rowField = (label: RegExp, name = "Economy") => row(name).getByLabelText(label) as HTMLInputElement;
const rowSave = (name = "Economy") => row(name).getByRole("button", { name: "Save cabin changes" }) as HTMLButtonElement;
const addForm = () => within(screen.getByRole("form", { name: "Add a cabin category" }));
const addField = (label: RegExp) => addForm().getByLabelText(label) as HTMLInputElement;
const addButton = () => addForm().getByRole("button", { name: "Add cabin" }) as HTMLButtonElement;
async function chooseCategory(option: string) {
  fireEvent.keyDown(addForm().getByRole("combobox", { name: /^cabin category/i }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
}
async function offeredCategories() {
  fireEvent.keyDown(addForm().getByRole("combobox", { name: /^cabin category/i }), { key: "Enter" });
  return (await screen.findAllByRole("option")).map((option) => option.textContent);
}
async function fillAdd(category: string, { seats = "150", price = "250.00", bags = "1", weight = "23" } = {}) {
  await chooseCategory(category);
  type(addField(/^total seats/i), seats);
  type(addField(/^price/i), price);
  type(addField(/^free baggage count/i), bags);
  type(addField(/^maximum weight per bag/i), weight);
}

describe("add a cabin category (FLT-04)", () => {
  // source: Excel FLT-04 (category, seat count, price, free bag count, max kg per bag); openapi CreateCabinRequest
  // (price in integer cents, PAY-04); user decision 29 Nov "No raw cents anywhere" (the moderator types the amount)
  test("sends the category, seats, price in cents, free bags and maximum weight", async () => {
    fetchMock.mockResolvedValue(json(201, { ...FLIGHT, cabins: [ECONOMY, { ...ECONOMY, id: "c2", cabinClass: "business" }] }));
    renderEditor();
    await fillAdd("Business");
    fireEvent.click(addButton());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/flights/f1/cabins");
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(sent()).toEqual({ cabinClass: "business", seats: 150, price: 25000, freeBags: 1, maxBagWeightKg: 23 });
  });

  // source: Excel FLT-04 "from the fixed set {Economy, Premium Economy, Business, First}, each used at most once per flight"
  test("only the categories the flight does not have yet are offered", async () => {
    renderEditor();
    expect(await offeredCategories()).toEqual(["Premium Economy", "Business", "First"]);
  });

  // source: Excel FLT-04 "each used at most once per flight"
  test("when all four categories exist no category can be added", () => {
    renderEditor({
      cabins: (["economy", "premium_economy", "business", "first"] as const).map((cabinClass, index) => ({
        ...ECONOMY,
        id: `c${index}`,
        cabinClass,
      })),
    });
    expect(screen.queryByRole("button", { name: "Add cabin" })).toBeNull();
  });

  // source: Excel FLT-04 "seat count (whole number, >0)", "price (>0)"; openapi CreateCabinRequest freeBags minimum 0
  test("the smallest allowed values 1 seat, 0.01, 0 free bags are sent", async () => {
    fetchMock.mockResolvedValue(json(201, FLIGHT));
    renderEditor();
    await fillAdd("First", { seats: "1", price: "0.01", bags: "0", weight: "0.5" });
    fireEvent.click(addButton());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual({ cabinClass: "first", seats: 1, price: 1, freeBags: 0, maxBagWeightKg: 0.5 });
  });

  // source: Excel FLT-04 "seat count (whole number, >0)"; GEN-02 field-level validation
  test.each(["0", "-1", "1.5", ""])("the seat count %j is refused under its field and nothing is sent", async (seats) => {
    renderEditor();
    await fillAdd("First", { seats });
    fireEvent.click(addButton());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(addField(/^total seats/i).getAttribute("aria-invalid")).toBe("true");
    expect(addField(/^price/i).getAttribute("aria-invalid")).toBeNull();
  });

  // source: Excel FLT-04 "price (>0)"; user decision 29 Nov (the room form's text: an amount above 0, at most 2 decimals)
  test.each(["0", "0.00", "0.004", "30.123", "-5", "abc", ""])("the price %j is refused under its field and nothing is sent", async (price) => {
    renderEditor();
    await fillAdd("First", { price });
    fireEvent.click(addButton());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(messagesOf(addField(/^price/i))).toContain("Enter an amount above 0, with at most 2 decimals.");
    expect(addField(/^total seats/i).getAttribute("aria-invalid")).toBeNull();
  });

  // source: openapi CreateCabinRequest maxBagWeightKg "minimum 0, exclusiveMinimum"; freeBags minimum 0
  test.each([
    [/^maximum weight per bag/i, { weight: "0" }],
    [/^free baggage count/i, { bags: "-1" }],
  ])("%s out of range is refused and nothing is sent", async (label, values) => {
    renderEditor();
    await fillAdd("First", values);
    fireEvent.click(addButton());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(addField(label).getAttribute("aria-invalid")).toBe("true");
  });

  // source: openapi POST cabins 409 "The flight already has this cabin class, or the flight is not scheduled."
  test("a 409 shows the backend message and keeps what was typed", async () => {
    const message = "The flight already has this cabin class, or the flight is not scheduled.";
    fetchMock.mockResolvedValue(apiError(409, message));
    renderEditor();
    await fillAdd("Business");
    fireEvent.click(addButton());
    expect((await addForm().findByRole("alert")).textContent).toBe(message);
    expect(addField(/^total seats/i).value).toBe("150");
    expect(toast.success).not.toHaveBeenCalled();
  });

  // source: openapi responses ValidationError (fieldErrors); Excel GEN-02
  test("the backend's field errors are shown under their fields", async () => {
    fetchMock.mockResolvedValue(apiError(400, "Validation failed", [{ field: "seats", messages: ["seats must be a positive number"] }]));
    renderEditor();
    await fillAdd("Business");
    fireEvent.click(addButton());
    await waitFor(() => expect(messagesOf(addField(/^total seats/i))).toContain("seats must be a positive number"));
  });

  // source: Excel GEN-16 error feedback with recovery; Excel GEN-17
  // REPLACED (F-fe-airline-4, Q0/GEN-17 one rule for the airline forms): a network failure is a toast, as on the
  // profile and cancellation forms; the typed values stay.
  test("a network failure shows a toast and keeps what was typed", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    renderEditor();
    await fillAdd("Business");
    fireEvent.click(addButton());
    await waitFor(() =>
      expect(toast.error.mock.calls).toEqual([["We couldn't add this cabin. Check your connection and try again."]]),
    );
    expect(addForm().queryByRole("alert")).toBeNull();
    expect(addField(/^total seats/i).value).toBe("150");
    expect(toast.success).not.toHaveBeenCalled();
  });

  // source: Excel GEN-16 success feedback; AGENTS.md "Mutations: after success, router.refresh()"
  test("after adding, a toast is shown, the new cabin is listed and the page is refreshed", async () => {
    fetchMock.mockResolvedValue(json(201, { ...FLIGHT, cabins: [ECONOMY, { ...ECONOMY, id: "c2", cabinClass: "business" }] }));
    renderEditor();
    await fillAdd("Business");
    fireEvent.click(addButton());
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("article", { name: "Business" })).not.toBeNull();
  });

  // source: Excel GEN-16 (no double actions): a second submit while adding sends nothing.
  // The form itself is submitted: the button's disabled state cannot hide a missing guard.
  test("a second submit while adding sends nothing", async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    renderEditor();
    await fillAdd("Business");
    const form = screen.getByRole("form", { name: "Add a cabin category" });
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // source: Excel GEN-16 (no double actions): a second submit while a cabin is saving sends nothing
  test("a second submit while a cabin is saving sends nothing", () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    renderEditor();
    type(rowField(/^total seats/i), "160");
    const form = rowField(/^total seats/i).closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("edit a cabin (FLT-05)", () => {
  // source: openapi UpdateCabinRequest "Send only the fields to change" (price 27000 cents); user decision 29 Nov "No raw cents anywhere"
  test("a new price typed as an amount is sent alone, in cents", async () => {
    fetchMock.mockResolvedValue(json(200, { ...FLIGHT, cabins: [{ ...ECONOMY, price: 27000 }] }));
    renderEditor();
    type(rowField(/^price/i), "270");
    fireEvent.click(rowSave());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/flights/f1/cabins/c1");
    expect(fetchMock.mock.calls[0][1].method).toBe("PATCH");
    expect(sent()).toEqual({ price: 27000 });
  });

  // source: user decision 29 Nov "No raw cents anywhere": the saved price is shown as an amount (25000 cents = 250.00)
  test("the saved price is shown as an amount in the field", () => {
    renderEditor();
    expect(rowField(/^price/i).value).toBe("250.00");
  });

  // source: user decision 29 Nov "No raw cents anywhere"
  test("no text of the editor mentions cents", () => {
    const { container } = renderEditor();
    expect(container.textContent).not.toMatch(/cents/i);
  });

  // source: Excel FLT-05 "Seat counts cannot be reduced below seats already booked or held" (2 booked + 1 held = 3)
  test("a seat count of exactly the booked and held seats is sent", async () => {
    fetchMock.mockResolvedValue(json(200, { ...FLIGHT, cabins: [{ ...ECONOMY, seats: 3 }] }));
    renderEditor();
    type(rowField(/^total seats/i), "3");
    fireEvent.click(rowSave());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual({ seats: 3 });
  });

  // source: Excel FLT-05 "Seat counts cannot be reduced below seats already booked or held"
  test("a seat count below the booked and held seats is refused and nothing is sent", () => {
    renderEditor();
    type(rowField(/^total seats/i), "2");
    fireEvent.click(rowSave());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rowField(/^total seats/i).getAttribute("aria-invalid")).toBe("true");
  });

  // source: openapi PATCH cabins 400 example "The seat count cannot be lower than the 3 seats already booked or held."
  test("the backend's seat count message is shown under the seats", async () => {
    const message = "The seat count cannot be lower than the 3 seats already booked or held.";
    fetchMock.mockResolvedValue(apiError(400, message));
    renderEditor();
    type(rowField(/^total seats/i), "100");
    fireEvent.click(rowSave());
    await waitFor(() => expect(messagesOf(rowField(/^total seats/i))).toContain(message));
  });

  // source: Khaled decision 2026-12-04 (best practice: always-enabled submit; F-fe-airline-4, GEN-17); openapi PATCH /api/flights/{id}/cabins/{cabinId} (an empty change is refused: "Send at
  // least one field to change ..."): Save gives feedback instead of doing nothing
  // REPLACED: an unchanged cabin used to have a disabled Save.
  test("saving an unchanged cabin shows the backend's answer in the cabin", async () => {
    const message = "Send at least one field to change (seats, price, freeBags or maxBagWeightKg).";
    fetchMock.mockResolvedValue(apiError(400, message));
    renderEditor();
    type(rowField(/^price/i), "250");
    expect(rowSave().disabled).toBe(false);
    fireEvent.click(rowSave());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual({});
    expect((await row().findByRole("alert")).textContent).toContain(message);
  });

  // source: Excel GEN-02 + GEN-16 (recovery): the summary link takes the moderator to the wrong field of this cabin
  test("the error summary link of a cabin moves focus to that cabin's field", () => {
    renderEditor();
    type(rowField(/^total seats/i), "2");
    fireEvent.click(rowSave());
    fireEvent.click(row().getByRole("link", { name: "Total seats" }));
    expect(document.activeElement).toBe(rowField(/^total seats/i));
  });

  // source: Excel GEN-16 success feedback; AGENTS.md "Mutations: after success, router.refresh()"
  test("after saving, a toast is shown and the page is refreshed", async () => {
    fetchMock.mockResolvedValue(json(200, { ...FLIGHT, cabins: [{ ...ECONOMY, freeBags: 2 }] }));
    renderEditor();
    type(rowField(/^free baggage count/i), "2");
    fireEvent.click(rowSave());
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual({ freeBags: 2 });
  });

  // source: Excel GEN-16 error feedback with recovery; Excel GEN-17
  // REPLACED (F-fe-airline-4, Q0/GEN-17 one rule for the airline forms): a network failure is a toast, as on the
  // profile and cancellation forms; the typed values stay.
  test("a network failure shows a toast and keeps what was typed in the cabin", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    renderEditor();
    type(rowField(/^total seats/i), "160");
    fireEvent.click(rowSave());
    await waitFor(() =>
      expect(toast.error.mock.calls).toEqual([["We couldn't update this cabin. Check your connection and try again."]]),
    );
    expect(row().queryByRole("alert")).toBeNull();
    expect(rowField(/^total seats/i).value).toBe("160");
  });
});

describe("discard the changes of a cabin (FLT-05)", () => {
  const rowDiscard = (name = "Economy") => row(name).getByRole("button", { name: "Discard changes" }) as HTMLButtonElement;
  const BUSINESS: FlightCabin = { ...ECONOMY, id: "c2", cabinClass: "business", seats: 20, price: 90000 };

  // source: Khaled decision 1 Dec 2026 (each cabin row gets the FlightForm "Discard changes" button,
  // disabled when nothing changed); Excel GEN-14 "cancel actions where applicable without losing unrelated data"
  test("with nothing changed there is nothing to discard", () => {
    renderEditor();
    expect(rowDiscard().disabled).toBe(true);
  });

  // source: Khaled decision 1 Dec 2026 (restores the row's last saved values and clears that row's errors);
  // saved values from the openapi example cabin: 150 seats, 25000 cents shown as 250.00, 1 bag, 23 kg
  test("discarding restores the saved values, removes the errors and sends nothing", () => {
    renderEditor();
    type(rowField(/^total seats/i), "2");
    type(rowField(/^price/i), "300");
    type(rowField(/^free baggage count/i), "4");
    type(rowField(/^maximum weight per bag/i), "30");
    fireEvent.click(rowSave());
    expect(row().queryByRole("alert")).not.toBeNull();
    fireEvent.click(rowDiscard());
    expect(rowField(/^total seats/i).value).toBe("150");
    expect(rowField(/^price/i).value).toBe("250.00");
    expect(rowField(/^free baggage count/i).value).toBe("1");
    expect(rowField(/^maximum weight per bag/i).value).toBe("23");
    expect(row().queryByRole("alert")).toBeNull();
    expect(rowField(/^total seats/i).getAttribute("aria-invalid")).toBeNull();
    // REPLACED (Khaled decision 2026-12-04, best practice: always-enabled submit): Save stays enabled.
    expect(rowSave().disabled).toBe(false);
    expect(rowDiscard().disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // source: Khaled decision 1 Dec 2026 ("restores the row's last saved values"): after a save the new values are the saved ones
  test("discarding after a save goes back to the last saved values", async () => {
    fetchMock.mockResolvedValue(json(200, { ...FLIGHT, cabins: [{ ...ECONOMY, price: 27000 }] }));
    renderEditor();
    type(rowField(/^price/i), "270");
    fireEvent.click(rowSave());
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(rowSave().getAttribute("aria-busy")).toBeNull());
    type(rowField(/^price/i), "300");
    fireEvent.click(rowDiscard());
    expect(rowField(/^price/i).value).toBe("270.00");
  });

  // source: Khaled decision 1 Dec 2026 ("disabled ... while saving"); Excel GEN-16 (no double actions)
  test("the changes of a cabin cannot be discarded while they are being saved", () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    renderEditor();
    type(rowField(/^total seats/i), "160");
    fireEvent.click(rowSave());
    expect(rowDiscard().disabled).toBe(true);
  });

  // source: Khaled decision 1 Dec 2026 ("It must not affect other rows or the add form");
  // Excel GEN-14 "without losing unrelated data"
  test("discarding one cabin keeps the other cabin's changes and errors and the add form", async () => {
    renderEditor({ cabins: [ECONOMY, BUSINESS] });
    type(rowField(/^total seats/i, "Business"), "2");
    fireEvent.click(rowSave("Business"));
    await chooseCategory("First");
    type(addField(/^total seats/i), "8");
    type(rowField(/^total seats/i), "160");
    fireEvent.click(rowDiscard());
    expect(rowField(/^total seats/i).value).toBe("150");
    expect(rowField(/^total seats/i, "Business").value).toBe("2");
    expect(rowField(/^total seats/i, "Business").getAttribute("aria-invalid")).toBe("true");
    expect(row("Business").queryByRole("alert")).not.toBeNull();
    expect(rowDiscard("Business").disabled).toBe(false);
    expect(addField(/^total seats/i).value).toBe("8");
    expect(addForm().getByRole("combobox", { name: /^cabin category/i }).textContent).toContain("First");
  });
});

describe("cabins of a flight that is not Scheduled (FLT-30)", () => {
  // source: Excel FLT-30 "only Scheduled flights are searchable, editable or bookable"
  test("no field, save or add action is offered", () => {
    renderEditor({ editable: false });
    expect(screen.queryAllByRole("textbox")).toEqual([]);
    expect(screen.queryAllByRole("spinbutton")).toEqual([]);
    expect(screen.queryByRole("button", { name: "Save cabin changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add cabin" })).toBeNull();
  });

  // source: Excel FLT-04 (each cabin has a seat count, price, free bag count and max kg per bag); PAY-04 currency
  test("each cabin still shows its price, seats and baggage allowance", () => {
    renderEditor({ editable: false });
    const text = screen.getByRole("article", { name: "Economy" }).textContent;
    expect(text).toContain("$250.00");
    expect(text).toContain("150 total");
    expect(text).toContain("23 kg");
  });
});

describe("cancel the flight (FLT-06)", () => {
  const cancelButton = () => screen.getByRole("button", { name: "Cancel flight" });
  const confirm = () => fireEvent.click(screen.getByRole("button", { name: "Confirm cancellation" }));

  // source: Excel GEN-03 (confirmation before cancel); FLT-06 "after confirmation"
  test("nothing is sent before the moderator confirms", async () => {
    render(<CancelFlightControl flightId="f1" />);
    fireEvent.click(cancelButton());
    expect(await screen.findByRole("alertdialog")).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // source: spec P-38 "a confirmation dialog explaining that all bookings are cancelled with a 100% refund"; FLT-06
  test("the dialog explains the 100% refund of the Confirmed bookings", async () => {
    render(<CancelFlightControl flightId="f1" />);
    fireEvent.click(cancelButton());
    expect((await screen.findByRole("alertdialog")).textContent).toContain("100% refund");
  });

  // source: openapi POST /api/flights/{id}/cancel 200 example (cancelledBookings 2, expiredHolds 1)
  test("confirming cancels the flight, shows a toast and refreshes the page", async () => {
    fetchMock.mockResolvedValue(json(200, { flight: { ...FLIGHT, status: "cancelled" }, cancelledBookings: 2, expiredHolds: 1 }));
    render(<CancelFlightControl flightId="f1" />);
    fireEvent.click(cancelButton());
    await screen.findByRole("alertdialog");
    confirm();
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/flights/f1/cancel");
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success.mock.calls[0][0]).toContain("2 confirmed booking");
  });

  // source: openapi POST cancel 409/403 (Error.message); Excel GEN-16 error feedback with recovery
  test("a refused cancel shows the backend message and keeps the dialog open", async () => {
    fetchMock.mockResolvedValue(apiError(403, "Not the moderator of this flight's airline."));
    render(<CancelFlightControl flightId="f1" />);
    fireEvent.click(cancelButton());
    await screen.findByRole("alertdialog");
    confirm();
    await waitFor(() => expect(toast.error.mock.calls).toEqual([["Not the moderator of this flight's airline."]]));
    expect(screen.queryByRole("alertdialog")).not.toBeNull();
    expect(router.refresh).not.toHaveBeenCalled();
  });
});
