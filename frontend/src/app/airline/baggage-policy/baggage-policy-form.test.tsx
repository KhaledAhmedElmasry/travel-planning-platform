// P-40 baggage policy form (FLT-08, PAY-04). Faked: fetch (backend), the Next.js router and the toast.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const refresh = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }));
vi.mock("sonner", () => ({ toast }));

import { BaggagePolicyForm, type BaggagePolicy } from "./baggage-policy-form";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});

const SET: BaggagePolicy = { extraBagPrice: 3000, maxExtraBagsPerPassenger: 2, currency: "USD" };
const UNSET: BaggagePolicy = { extraBagPrice: null, maxExtraBagsPerPassenger: 0, currency: "USD" };

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
function saved(body: Partial<BaggagePolicy> = {}) {
  return json(200, { airlineId: "a1", ...SET, ...body });
}
function apiError(status: number, message: string, fieldErrors?: { field: string; messages: string[] }[]) {
  return json(status, { statusCode: status, error: "ERROR", message, fieldErrors });
}

const price = () => screen.getByLabelText(/^Extra bag price/) as HTMLInputElement;
const max = () => screen.getByLabelText(/^Maximum extra bags per passenger/) as HTMLInputElement;
const type = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });
const saveButton = () => screen.getByRole("button", { name: "Save baggage policy" }) as HTMLButtonElement;
const discardButton = () => screen.getByRole("button", { name: "Discard changes" }) as HTMLButtonElement;
const save = () => fireEvent.click(saveButton());
const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body as string);
const savedPrice = () => screen.getByText(/^Current saved price:/).textContent!.replace(/\s+/g, "");

function renderForm(initialPolicy: BaggagePolicy = SET) {
  return render(<BaggagePolicyForm initialPolicy={initialPolicy} airlineId="a1" />);
}

/** The messages linked to an input for screen readers (its error and hint). */
function messagesOf(input: HTMLInputElement): string[] {
  const ids = input.getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids.map((id) => document.getElementById(id)!.textContent!);
}

const PRICE_ERROR = "Enter an amount above 0, with at most 2 decimals.";
const MAX_ERROR = "Enter a whole number of extra bags, 0 or more.";

// source: user decision 29 Nov (the moderator types the amount, like the room form); Excel PAY-04
test("the saved price 3000 cents fills the price field as the amount 30.00", () => {
  renderForm();
  expect(price().value).toBe("30.00");
});

// source: Excel FLT-08 "a maximum number of extra bags per passenger"
test("the saved maximum fills its field", () => {
  renderForm();
  expect(max().value).toBe("2");
});

// source: user decision 29 Nov ("Extra bag price" + currency code in the label); Excel PAY-04
test("the price label shows the currency the backend sent", () => {
  renderForm({ ...SET, currency: "EUR" });
  expect(screen.queryByLabelText(/^Extra bag price \(EUR\)/)).not.toBeNull();
});

// source: user decision 29 Nov (saved price shown with <Price>); spec section 1 "always format it ... show the currency code"
test("the saved price is shown formatted with its currency code", () => {
  renderForm();
  expect(savedPrice()).toBe("Currentsavedprice:$30.00USD");
});

// source: user decision 29 Nov "No raw cents anywhere"
test("no text on the form mentions cents", () => {
  const { container } = renderForm();
  expect(container.textContent).not.toMatch(/cents/i);
});

// source: PDF .md section 8 "PUT /api/airlines/:id/baggage-policy"; openapi BaggagePolicyRequest (integer cents)
test("saving sends the amount as integer cents and the maximum with PUT", async () => {
  fetchMock.mockResolvedValue(saved());
  renderForm();
  type(price(), "45.5");
  type(max(), "3");
  save();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(fetchMock.mock.calls[0][0]).toBe("/api/airlines/a1/baggage-policy");
  expect(fetchMock.mock.calls[0][1].method).toBe("PUT");
  expect(sentBody()).toEqual({ extraBagPrice: 4550, maxExtraBagsPerPassenger: 3 });
});

// source: user decision 29 Nov (30.00 is sent as 3000, exactly like the room form: whole amounts, comma, spaces, float-safe)
test.each([
  ["30.00", 3000],
  ["30", 3000],
  ["30,5", 3050],
  [" 12.34 ", 1234],
  ["0.29", 29],
  ["1.15", 115],
])("the amount %j is sent as %i cents", async (text, cents) => {
  fetchMock.mockResolvedValue(saved());
  // F-fe-airline-4: Save works only after a change, so start from no price ("30.00" would equal the saved price).
  renderForm(UNSET);
  type(price(), text);
  save();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(sentBody().extraBagPrice).toBe(cents);
});

// source: Excel FLT-08 "price per extra bag (>0)" and "maximum ... (>=0)": the smallest allowed values
test("the limits 0.01 and 0 extra bags are saved", async () => {
  fetchMock.mockResolvedValue(saved());
  renderForm();
  type(price(), "0.01");
  type(max(), "0");
  save();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(sentBody()).toEqual({ extraBagPrice: 1, maxExtraBagsPerPassenger: 0 });
});

// source: Excel FLT-08 "price per extra bag (>0)"; Excel GEN-02; user decision 29 Nov (the room form's text)
test.each(["", "0", "0.00", "0.004", "-5", "30.123", "abc", "1e3", "99999999999999999999"])(
  "the price %j is not saved and the message is under the price field only",
  (text) => {
    renderForm();
    type(price(), text);
    save();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(price().getAttribute("aria-invalid")).toBe("true");
    expect(messagesOf(price())).toContain(PRICE_ERROR);
    expect(max().getAttribute("aria-invalid")).toBeNull();
  },
);

// source: Excel FLT-08 "maximum number of extra bags per passenger (>=0)"; Excel GEN-02
test.each(["", "-1", "1.5"])("the maximum %j is not saved and the message is under the maximum field only", (text) => {
  renderForm();
  type(max(), text);
  save();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(max().getAttribute("aria-invalid")).toBe("true");
  expect(messagesOf(max())).toContain(MAX_ERROR);
  expect(price().getAttribute("aria-invalid")).toBeNull();
});

// source: Excel GEN-02 "field-level validation messages on all forms"
test("both fields invalid: both messages are shown", () => {
  renderForm(UNSET);
  type(max(), "");
  save();
  expect(messagesOf(price())).toContain(PRICE_ERROR);
  expect(messagesOf(max())).toContain(MAX_ERROR);
});

// source: AGENTS.md section 2 "success (toast)"; spec GEN-16 success feedback
test("a successful save is announced with one toast and no second message", async () => {
  fetchMock.mockResolvedValue(saved());
  renderForm();
  type(price(), "40");
  save();
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  expect(toast.success).toHaveBeenCalledWith("Baggage policy saved");
  expect(screen.queryByRole("status")).toBeNull();
});

// source: user decision 29 Nov (the saved price is shown with <Price>; the PUT response has the currency)
test("after a save the saved price and the fields show what the backend saved", async () => {
  fetchMock.mockResolvedValue(saved({ extraBagPrice: 4000, maxExtraBagsPerPassenger: 5 }));
  renderForm();
  type(price(), "40");
  type(max(), "5");
  save();
  await waitFor(() => expect(savedPrice()).toBe("Currentsavedprice:$40.00USD"));
  expect(price().value).toBe("40.00");
  expect(max().value).toBe("5");
});

// source: AGENTS.md section 4 "Mutations: after success, router.refresh()"; same as the hotel policies form
test("after a save the page data is refreshed", async () => {
  fetchMock.mockResolvedValue(saved());
  renderForm();
  // F-fe-airline-4: Save works only after a change, so the test changes a field first.
  type(price(), "40");
  save();
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  expect(refresh).toHaveBeenCalledTimes(1);
});

// source: openapi BaggagePolicy "null when the airline has not set one"
test("an airline without a price sees the not configured message and an empty price field", () => {
  renderForm(UNSET);
  expect(screen.queryByText("Extra baggage price is not configured.")).not.toBeNull();
  expect(screen.queryByText(/^Current saved price:/)).toBeNull();
  expect(price().value).toBe("");
  expect(max().value).toBe("0");
});

// source: Excel PAY-04; user decision 29 Nov (the currency comes with the policy even before a price is set)
test("an airline without a price still sees the currency in the label", () => {
  renderForm(UNSET);
  expect(screen.queryByLabelText(/^Extra bag price \(USD\)/)).not.toBeNull();
});

// source: Excel FLT-08 (the first price is defined)
test("setting the first price replaces the not configured message", async () => {
  fetchMock.mockResolvedValue(saved());
  renderForm(UNSET);
  type(price(), "30");
  type(max(), "2");
  save();
  await waitFor(() => expect(screen.queryByText("Extra baggage price is not configured.")).toBeNull());
  expect(savedPrice()).toBe("Currentsavedprice:$30.00USD");
});

// source: Excel GEN-02; backend BaggagePolicyDto messages
test("a backend error on the maximum is shown under the maximum field", async () => {
  fetchMock.mockResolvedValue(
    apiError(400, "Validation failed", [
      { field: "maxExtraBagsPerPassenger", messages: ["maxExtraBagsPerPassenger must not be negative"] },
    ]),
  );
  renderForm();
  // F-fe-airline-4: Save works only after a change, so the test changes a field first.
  type(price(), "40");
  save();
  await waitFor(() => expect(max().getAttribute("aria-invalid")).toBe("true"));
  expect(messagesOf(max())).toContain("maxExtraBagsPerPassenger must not be negative");
  expect(price().getAttribute("aria-invalid")).toBeNull();
});

// source: Excel GEN-02; backend BaggagePolicyDto messages
test("a backend error on the price is shown under the price field", async () => {
  fetchMock.mockResolvedValue(
    apiError(400, "Validation failed", [{ field: "extraBagPrice", messages: ["extraBagPrice must be greater than 0"] }]),
  );
  renderForm();
  // F-fe-airline-4: Save works only after a change, so the test changes a field first.
  type(max(), "3");
  save();
  await waitFor(() => expect(price().getAttribute("aria-invalid")).toBe("true"));
  expect(messagesOf(price())).toContain("extraBagPrice must be greater than 0");
  expect(max().getAttribute("aria-invalid")).toBeNull();
});

// source: openapi PUT baggage-policy 403 / 404; Excel GEN-16 error feedback
test.each([
  [403, "This airline is deactivated."],
  [404, "Airline not found."],
  [409, "Conflict from the backend."],
])("a %i answer shows the backend's message and keeps what was typed", async (status, message) => {
  fetchMock.mockResolvedValue(apiError(status, message));
  renderForm();
  type(price(), "55.5");
  save();
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  expect(price().value).toBe("55.5");
  expect(toast.success).not.toHaveBeenCalled();
});

// source: user decision 29 Nov (a network failure must be handled too); Excel GEN-16 error feedback; Excel GEN-17
// REPLACED (F-fe-airline-4, Q0/GEN-17 one rule for the airline forms): a network failure is a toast, as on the
// profile and cancellation forms; the typed values stay.
test("a network failure shows a toast and keeps what was typed", async () => {
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
  renderForm();
  type(price(), "55.5");
  save();
  await waitFor(() =>
    expect(toast.error.mock.calls).toEqual([["We couldn't save the baggage policy. Check your connection and try again."]]),
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(price().value).toBe("55.5");
  expect(saveButton().disabled).toBe(false);
});

// source: Excel GEN-16 (recovery: the form can be sent again after a failure)
// REPLACED (F-fe-airline-4): the network failure is now a toast, so the test waits for the toast instead of an alert.
test("after a failed save the next save works and the error is gone", async () => {
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(saved());
  renderForm();
  // F-fe-airline-4: Save works only after a change, so the test changes a field first.
  type(price(), "40");
  save();
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
  save();
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("alert")).toBeNull();
});

// source: Excel GEN-16 "prevent common input errors" (double submit)
test("two submits at once send one request", async () => {
  let answer!: (res: Response) => void;
  fetchMock.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
  const { container } = renderForm();
  const form = container.querySelector("form")!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  answer(saved());
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

// source: Excel GEN-16 loading feedback
test("while saving, the buttons and the fields are disabled", async () => {
  let answer!: (res: Response) => void;
  fetchMock.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
  renderForm();
  type(price(), "40");
  save();
  expect(saveButton().disabled).toBe(true);
  expect(discardButton().disabled).toBe(true);
  expect(price().disabled).toBe(true);
  expect(max().disabled).toBe(true);
  // F-fe-airline-4: a refused save keeps the change, so Save is enabled again when the request ends
  // (after a successful save nothing is changed and Save stays disabled).
  answer(apiError(409, "Conflict from the backend."));
  await waitFor(() => expect(saveButton().disabled).toBe(false));
});

// source: Excel GEN-14 "cancel actions where applicable"; same as the hotel policies form
test("Discard changes puts back the saved values without saving", () => {
  renderForm();
  type(price(), "99");
  type(max(), "9");
  fireEvent.click(discardButton());
  expect(price().value).toBe("30.00");
  expect(max().value).toBe("2");
  expect(fetchMock).not.toHaveBeenCalled();
});

// source: Excel GEN-14
test("Discard changes goes back to the last saved values, not the first ones", async () => {
  fetchMock.mockResolvedValue(saved({ extraBagPrice: 4000 }));
  renderForm();
  type(price(), "40");
  save();
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  type(price(), "99");
  fireEvent.click(discardButton());
  expect(price().value).toBe("40.00");
});

// source: Excel GEN-17 "consistent ... buttons, forms"; Khaled decision 2026-12-04 (best practice: always-enabled submit; F-fe-airline-4, GEN-17)
test("Save baggage policy is enabled on an unchanged form and saves the shown policy", async () => {
  fetchMock.mockResolvedValue(saved());
  renderForm();
  expect(saveButton().disabled).toBe(false);
  save();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(sentBody()).toEqual({ extraBagPrice: 3000, maxExtraBagsPerPassenger: 2 });
});

// source: Excel GEN-14; same as the hotel policies form (disabled when nothing changed)
test("Discard changes is disabled while nothing is changed", () => {
  renderForm();
  expect(discardButton().disabled).toBe(true);
  type(max(), "9");
  expect(discardButton().disabled).toBe(false);
});

// source: Excel GEN-14
test("Discard changes removes the error messages", () => {
  renderForm();
  type(price(), "0");
  save();
  fireEvent.click(discardButton());
  expect(screen.queryByRole("alert")).toBeNull();
  expect(price().getAttribute("aria-invalid")).toBeNull();
});
