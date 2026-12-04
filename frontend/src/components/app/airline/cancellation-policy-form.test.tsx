// P-41 cancellation policy form (FLT-09). Faked: fetch (backend), the Next.js router and the toasts.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const refresh = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }));
vi.mock("sonner", () => ({ toast }));

import { CancellationPolicyForm } from "./cancellation-policy-form";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  refresh.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Tiers = { daysBefore: number; refundPercentage: number }[];

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const saved = (cancellationTiers: Tiers) => json(200, { airlineId: "a1", cancellationTiers });
function failed(statusCode: number, message: string, fieldErrors?: { field: string; messages: string[] }[]) {
  return json(statusCode, { statusCode, error: "ERROR", message, fieldErrors, path: "/", timestamp: "2026-11-29T10:00:00.000Z" });
}

// Tiers listed with the most days first, so the row on screen = the index in the array.
const initial: Tiers = [
  { daysBefore: 30, refundPercentage: 100 },
  { daysBefore: 7, refundPercentage: 50 },
];

const days = () => screen.queryAllByLabelText("Days before departure") as HTMLInputElement[];
const refunds = () => screen.queryAllByLabelText("Refund %") as HTMLInputElement[];
const values = () => days().map((input, i) => [input.value, refunds()[i].value]);
const set = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const save = () => fireEvent.click(button("Save policy"));
const discard = () => fireEvent.click(button("Discard changes"));
const group = () => screen.getByRole("group", { name: "Cancellation tiers" }) as HTMLFieldSetElement;
const describedText = (element: HTMLElement) => {
  const id = element.getAttribute("aria-describedby");
  return id ? (document.getElementById(id)?.textContent ?? null) : null;
};
const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body as string);

function renderForm(tiers: Tiers = initial) {
  render(<CancellationPolicyForm airlineId="a1" initialTiers={tiers} />);
}

// A save that stays open until the test answers it.
function pendingSave() {
  let finish: (response: Response) => void = () => {};
  fetchMock.mockReturnValue(new Promise<Response>((resolve) => (finish = resolve)));
  return (response: Response) => finish(response);
}

// source: PDF .md section 8 "PUT /api/airlines/:id/cancellation-policy" (FLT-09); openapi CancellationPolicyRequest
test("saving sends the complete list of tiers with PUT /api/airlines/{id}/cancellation-policy", async () => {
  fetchMock.mockResolvedValue(saved([]));
  renderForm();
  set(days()[1], "10");
  set(refunds()[1], "40");
  save();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(fetchMock.mock.calls[0][0]).toBe("/api/airlines/a1/cancellation-policy");
  expect(fetchMock.mock.calls[0][1].method).toBe("PUT");
  expect(sentBody()).toEqual({
    tiers: [
      { daysBefore: 30, refundPercentage: 100 },
      { daysBefore: 10, refundPercentage: 40 },
    ],
  });
});

// source: spec P-41 "Add and remove rows"
test("an added tier is saved with the others", async () => {
  fetchMock.mockResolvedValue(saved([]));
  renderForm();
  fireEvent.click(button("Add tier"));
  set(days()[2], "1");
  set(refunds()[2], "10");
  save();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(sentBody()).toEqual({ tiers: [...initial, { daysBefore: 1, refundPercentage: 10 }] });
});

// source: spec P-41 "Add and remove rows"
test("a removed tier is not saved", async () => {
  fetchMock.mockResolvedValue(saved([]));
  renderForm();
  fireEvent.click(button("Remove tier 30 days"));
  save();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(sentBody()).toEqual({ tiers: [{ daysBefore: 7, refundPercentage: 50 }] });
});

// source: openapi CancellationPolicyRequest "An empty list means no refunds"; Excel FLT-09 "if no tier applies, the refund is 0%"
test("removing every tier saves an empty list", async () => {
  fetchMock.mockResolvedValue(saved([]));
  renderForm();
  fireEvent.click(button("Remove tier 30 days"));
  fireEvent.click(button("Remove tier 7 days"));
  save();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(sentBody()).toEqual({ tiers: [] });
});

// source: Excel FLT-09 "threshold (integer >=0)" and "refund percentage (0-100%)": 0 days, 0% and 100% are allowed
test("the limits 0 days, 0% and 100% are saved", async () => {
  fetchMock.mockResolvedValue(saved([]));
  renderForm();
  set(days()[1], "0");
  set(refunds()[1], "0");
  save();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(sentBody()).toEqual({
    tiers: [
      { daysBefore: 30, refundPercentage: 100 },
      { daysBefore: 0, refundPercentage: 0 },
    ],
  });
});

// source: Excel FLT-09 "days-before-departure threshold (integer >=0)"; Excel GEN-02
test.each(["-1", "1.5", ""])("days before departure of '%s' are refused under their tier", (value) => {
  renderForm();
  set(days()[1], value);
  save();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(describedText(days()[1])).toBe("Days must be a whole number, 0 or more.");
  expect(describedText(days()[0])).toBeNull();
});

// source: Excel FLT-09 "refund percentage (0-100%)"; team leader 26 Nov (whole numbers); Excel GEN-02
test.each(["-1", "101", "12.5", ""])("a refund of '%s' is refused under its tier", (value) => {
  renderForm();
  set(refunds()[1], value);
  save();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(describedText(refunds()[1])).toBe("Refund must be a whole number from 0 to 100%.");
  expect(describedText(refunds()[0])).toBeNull();
});

// source: Excel FLT-09 "each with a unique days-before-departure threshold"; Excel GEN-02
test("two tiers with the same days are refused under the second one", () => {
  renderForm();
  set(days()[1], "30");
  save();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(describedText(days()[1])).toBe("Another tier already uses 30 days.");
  expect(describedText(days()[0])).toBeNull();
});

// source: Excel GEN-16 "clear feedback ... error states" (the row can be far above the Save button)
test("when only tiers are wrong the error summary is shown and takes the focus", () => {
  renderForm();
  set(days()[1], "-1");
  save();
  expect(screen.queryByRole("alert")?.textContent).toBe("Please fix the highlighted fields.");
  expect(document.activeElement).toBe(screen.getByRole("alert"));
});

// source: Excel GEN-16 (an error belongs to the tier that caused it)
test("removing the tier with the error does not move the error to another tier", () => {
  renderForm();
  set(refunds()[0], "101");
  save();
  expect(describedText(refunds()[0])).toBe("Refund must be a whole number from 0 to 100%.");
  fireEvent.click(button("Remove tier 30 days"));
  expect(values()).toEqual([["7", "50"]]);
  expect(describedText(days()[0])).toBeNull();
});

// source: Excel GEN-16 (no request to fix fields when none is highlighted any more)
test("the summary of tier errors disappears with the last tier error", () => {
  renderForm();
  set(refunds()[0], "101");
  save();
  set(refunds()[0], "100");
  expect(describedText(refunds()[0])).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});

// source: Excel GEN-16 (an error belongs to the tier that caused it)
test("removing a tier keeps the error of another tier on that tier", () => {
  renderForm();
  set(refunds()[1], "101");
  save();
  fireEvent.click(button("Remove tier 30 days"));
  expect(values()).toEqual([["7", "101"]]);
  expect(describedText(refunds()[0])).toBe("Refund must be a whole number from 0 to 100%.");
});

// source: Excel GEN-16 "understandable error messages" (the corrected tier is not marked wrong any more)
test("editing a tier removes only its own error and leaves the focus where it is", () => {
  renderForm();
  set(refunds()[0], "101");
  set(refunds()[1], "102");
  save();
  refunds()[0].focus();
  set(refunds()[0], "90");
  expect(describedText(refunds()[0])).toBeNull();
  expect(describedText(refunds()[1])).toBe("Refund must be a whole number from 0 to 100%.");
  expect(document.activeElement).toBe(refunds()[0]);
});

// source: Excel GEN-02; backend cancellation-policy.dto.ts field names "tiers.N.refundPercentage"
test("a backend error on the second tier is shown on that tier only", async () => {
  fetchMock.mockResolvedValue(
    failed(400, "Validation failed", [
      { field: "tiers.1.refundPercentage", messages: ["refundPercentage must be between 0 and 100"] },
    ]),
  );
  renderForm();
  // F-fe-airline-4: Save works only after a change, so the test changes a tier first.
  set(refunds()[1], "60");
  save();
  await waitFor(() => expect(describedText(refunds()[1])).toBe("refundPercentage must be between 0 and 100"));
  expect(describedText(refunds()[0])).toBeNull();
  expect(screen.getByRole("alert").textContent).toBe("Validation failed");
});

// source: Excel GEN-02; backend cancellation-policy.dto.ts ArrayMaxSize(20) "tiers must have at most 20 tiers"
test("the backend's limit of 20 tiers is shown in the summary", async () => {
  fetchMock.mockResolvedValue(
    failed(400, "Validation failed", [{ field: "tiers", messages: ["tiers must have at most 20 tiers"] }]),
  );
  renderForm();
  // F-fe-airline-4: Save works only after a change, so the test changes a tier first.
  set(refunds()[1], "60");
  save();
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Validation failedCancellation tiers: tiers must have at most 20 tiers",
  );
});

// source: Excel GEN-02 "field-level validation messages"; kit FormErrorSummary "The inline errors under each field stay"
test("the backend's limit of 20 tiers is also shown with the tiers", async () => {
  fetchMock.mockResolvedValue(
    failed(400, "Validation failed", [{ field: "tiers", messages: ["tiers must have at most 20 tiers"] }]),
  );
  renderForm();
  // F-fe-airline-4: Save works only after a change, so the test changes a tier first.
  set(refunds()[1], "60");
  save();
  await screen.findByRole("alert");
  expect(describedText(group())).toBe("tiers must have at most 20 tiers");
});

// source: kit FormErrorSummary "each item links to its field"; Excel GEN-02
test("the summary's link to the tiers moves the focus to them", async () => {
  fetchMock.mockResolvedValue(
    failed(400, "Validation failed", [{ field: "tiers", messages: ["tiers must have at most 20 tiers"] }]),
  );
  renderForm();
  // F-fe-airline-4: Save works only after a change, so the test changes a tier first.
  set(refunds()[1], "60");
  save();
  fireEvent.click(await screen.findByRole("link", { name: "Cancellation tiers" }));
  expect(document.activeElement).toBe(group());
});

// source: openapi PUT cancellation-policy 400 / 403 / 404 examples; Excel ACC-15 (deactivated airline)
test.each([
  [400, "The threshold daysBefore 7 is used more than once. Each tier needs a different daysBefore."],
  [403, "This airline is deactivated."],
  [403, "Not the moderator of this airline."],
  [404, "Airline not found."],
  [409, "Conflict"],
])("the backend's %i message is shown and the typed tiers stay: %s", async (status, message) => {
  fetchMock.mockResolvedValue(failed(status, message));
  renderForm();
  set(refunds()[1], "60");
  save();
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  expect(values()).toEqual([
    ["30", "100"],
    ["7", "60"],
  ]);
  expect(toast.success).not.toHaveBeenCalled();
});

// source: Excel GEN-16 error states and recovery options (network failure)
test("a network failure shows an error, keeps the typed tiers and lets the moderator save again", async () => {
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
  renderForm();
  set(refunds()[1], "60");
  save();
  await waitFor(() =>
    expect(toast.error.mock.calls).toEqual([
      ["We couldn't save the cancellation policy. Check your connection and try again."],
    ]),
  );
  expect(values()[1]).toEqual(["7", "60"]);
  await waitFor(() => expect(button("Save policy").disabled).toBe(false));
});

// source: Excel GEN-16 success state; openapi 200 "The saved tiers, sorted by threshold (highest daysBefore first)"
test("after saving, the success message and the tiers the backend saved are shown", async () => {
  fetchMock.mockResolvedValue(
    saved([
      { daysBefore: 60, refundPercentage: 90 },
      { daysBefore: 30, refundPercentage: 100 },
    ]),
  );
  renderForm();
  set(days()[1], "60");
  save();
  await waitFor(() => expect(toast.success.mock.calls).toEqual([["Cancellation policy saved"]]));
  expect(values()).toEqual([
    ["60", "90"],
    ["30", "100"],
  ]);
  expect(refresh).toHaveBeenCalledTimes(1);
});

// source: Excel GEN-14 (after a save there is nothing left to discard)
test("after saving, Discard changes is disabled", async () => {
  fetchMock.mockResolvedValue(
    saved([
      { daysBefore: 30, refundPercentage: 100 },
      { daysBefore: 7, refundPercentage: 60 },
    ]),
  );
  renderForm();
  set(refunds()[1], "60");
  expect(button("Discard changes").disabled).toBe(false);
  save();
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  expect(button("Discard changes").disabled).toBe(true);
});

// source: Excel GEN-02 (errors of an earlier attempt are gone after a successful save)
test("a successful save removes the errors of the attempt before it", async () => {
  fetchMock.mockResolvedValueOnce(failed(403, "This airline is deactivated.")).mockResolvedValueOnce(saved(initial));
  renderForm();
  // F-fe-airline-4: Save works only after a change, so the test changes a tier first.
  set(refunds()[1], "60");
  save();
  await screen.findByRole("alert");
  save();
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("alert")).toBeNull();
});

// source: Excel GEN-16 "loading ... states", "prevent common input errors" (double submit)
test("a second click on Save while saving sends nothing", async () => {
  const finish = pendingSave();
  renderForm();
  // F-fe-airline-4: Save works only after a change, so the test changes a tier first.
  set(refunds()[1], "60");
  save();
  save();
  expect(button("Save policy").disabled).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  // A refused save keeps the change, so Save is enabled again when the request ends.
  finish(failed(409, "Conflict"));
  await waitFor(() => expect(button("Save policy").disabled).toBe(false));
});

// source: Excel GEN-14 "without losing unrelated data" (the saved list replaces what is on screen)
test("the tiers cannot be changed while they are being saved", async () => {
  const finish = pendingSave();
  renderForm();
  // F-fe-airline-4: Save works only after a change, so the test changes a tier first.
  set(refunds()[1], "60");
  save();
  expect(group().disabled).toBe(true);
  finish(saved(initial));
  await waitFor(() => expect(group().disabled).toBe(false));
});

// source: Excel GEN-14 "cancel actions where applicable"
test("Discard changes puts back the loaded tiers and removes the errors without saving", () => {
  renderForm();
  set(refunds()[1], "101");
  fireEvent.click(button("Add tier"));
  save();
  discard();
  expect(values()).toEqual([
    ["30", "100"],
    ["7", "50"],
  ]);
  expect(describedText(refunds()[1])).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

// source: Excel GEN-14 "cancel actions" (back to the last saved tiers, not the ones first loaded)
test("after a save, Discard changes goes back to the saved tiers", async () => {
  fetchMock.mockResolvedValue(saved([{ daysBefore: 14, refundPercentage: 80 }]));
  renderForm();
  // F-fe-airline-4: Save works only after a change, so the test changes a tier first.
  set(refunds()[1], "60");
  save();
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  set(refunds()[0], "20");
  discard();
  expect(values()).toEqual([["14", "80"]]);
});

// source: Excel GEN-17 "consistent ... buttons, forms"; Khaled decision 2026-12-04 (best practice: always-enabled submit; F-fe-airline-4, GEN-17)
test("Save policy is enabled on an unchanged form and saves the shown tiers", async () => {
  fetchMock.mockResolvedValue(saved(initial));
  renderForm();
  expect(button("Save policy").disabled).toBe(false);
  save();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(sentBody()).toEqual({ tiers: initial });
});

// source: Excel GEN-14 (nothing to discard before a change)
test("Discard changes is disabled while nothing changed", () => {
  renderForm();
  expect(button("Discard changes").disabled).toBe(true);
});

// source: spec P-41 helper text; Excel FLT-09 "the tier with the highest threshold not exceeding the days remaining"
test("the editor explains the rule for flights", () => {
  renderForm();
  expect(
    screen.queryByText(
      "The tier with the highest number of days that is still within the days left before departure applies. With no matching tier, the refund is 0%.",
    ),
  ).not.toBeNull();
});
