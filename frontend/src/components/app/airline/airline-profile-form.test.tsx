// P-35 airline profile form (FLT-01, GEN-08, GEN-02, GEN-14, GEN-16). Only fetch, the router, the toast and the
// browser's blob URLs / image loader are faked. Multipart names are the PATCH /api/airlines/{id} contract
// (openapi AirlineUpdateForm); error texts are the backend's (airlines.service.ts, airline-logo.ts).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { AirlineProfileForm, type AirlineProfile } from "./airline-profile-form";

// source: openapi GET /api/airlines/{id} example
const airline: AirlineProfile = {
  id: "665f1c2a9b1e8a00123400a1",
  name: "EgyptAir",
  code: "MS",
  logoUrl: "/uploads/airlines/old.png",
};

const fetchMock = vi.fn();
let blobCount = 0;

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  // jsdom loads no images: every image counts as already loaded, so the Radix avatar shows it (not our code).
  vi.stubGlobal(
    "Image",
    class {
      complete = true;
      naturalWidth = 1;
      src = "";
      addEventListener() {}
      removeEventListener() {}
    },
  );
  blobCount = 0;
  Object.assign(URL, { createObjectURL: vi.fn(() => `blob:${blobCount++}`), revokeObjectURL: vi.fn() });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  router.refresh.mockReset();
});

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const refuse = (statusCode: number, message: string, fieldErrors?: unknown) =>
  fetchMock.mockResolvedValue(json(statusCode, { statusCode, error: "ERROR", message, fieldErrors }));
const accept = (changes: Partial<AirlineProfile> = {}) =>
  fetchMock.mockResolvedValue(json(200, { ...airline, active: true, ...changes }));

const renderForm = (changes: Partial<AirlineProfile> = {}) => render(<AirlineProfileForm initial={{ ...airline, ...changes }} />);
const nameInput = () => screen.getByRole("textbox", { name: /airline name/i }) as HTMLInputElement;
const codeInput = () => screen.getByRole("textbox", { name: /airline code/i }) as HTMLInputElement;
const saveButton = () => screen.getByRole("button", { name: "Save profile" }) as HTMLButtonElement;
const discardButton = () => screen.getByRole("button", { name: "Discard changes" }) as HTMLButtonElement;
const type = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });
const png = (name = "logo.png") => new File(["png-bytes"], name, { type: "image/png" });
const images = () => Array.from(document.querySelectorAll("img")).map((img) => img.getAttribute("src"));
const revoked = () => vi.mocked(URL.revokeObjectURL).mock.calls.map(([url]) => url);

/** Chooses files and waits until the uploader has handed them over (its own spinner preview is gone). */
async function choose(...files: File[]) {
  await act(async () => {
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files } });
  });
}

/** The message under the field (its first aria-describedby), or null when the field is not flagged. */
function errorOf(input: HTMLInputElement) {
  if (input.getAttribute("aria-invalid") !== "true") return null;
  return document.getElementById(input.getAttribute("aria-describedby")!.split(" ")[0])?.textContent;
}

/** The texts equal to `message` outside the summary at the top: the one under the logo field. */
const underField = (message: string) => screen.getAllByText(message).filter((node) => !node.closest('[role="alert"]'));

async function sent() {
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  return Array.from((fetchMock.mock.calls[0][1].body as FormData).entries());
}

// source: Excel FLT-01 (name, code, logo); GEN-08 "served by URL"
test("the form starts with the saved name, code and logo", () => {
  renderForm();
  expect(nameInput().value).toBe("EgyptAir");
  expect(codeInput().value).toBe("MS");
  expect(screen.getByRole("img", { name: "EgyptAir logo" }).getAttribute("src")).toBe("/uploads/airlines/old.png");
});

// source: openapi Airline.logoUrl null (no logo yet)
test("an airline without a logo says so", () => {
  renderForm({ logoUrl: null });
  expect(screen.queryByText("No logo is currently set.")).not.toBeNull();
  expect(images()).toEqual([]);
});

// source: Excel GEN-14 understandable labels - with no logo there is nothing to replace
test("the logo field of an airline without a logo does not talk about replacing one", () => {
  renderForm({ logoUrl: null });
  expect(screen.queryAllByText(/replace/i)).toEqual([]);
  expect(screen.queryByText("JPG or PNG, up to 5 MB.")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Logo" }).textContent).toBe("Add logo");
});

// source: Excel GEN-14; openapi PATCH "A new logo replaces the old one"
test("the logo field of an airline with a logo is the Replace logo field", () => {
  renderForm();
  expect(screen.queryByRole("button", { name: "Replace logo" })).not.toBeNull();
  expect(screen.queryByText("JPG or PNG, up to 5 MB. A selected logo replaces the current logo when saved.")).not.toBeNull();
});

// source: openapi PATCH /api/airlines/{id} "Send only the fields to change"
test("changing only the name sends only the trimmed name", async () => {
  accept({ name: "Egypt Air" });
  renderForm();
  type(nameInput(), "  Egypt Air ");
  fireEvent.click(saveButton());
  expect(await sent()).toEqual([["name", "Egypt Air"]]);
  expect(fetchMock.mock.calls[0][0]).toBe("/api/airlines/665f1c2a9b1e8a00123400a1");
  expect(fetchMock.mock.calls[0][1].method).toBe("PATCH");
});

// source: openapi AirlineUpdateForm is multipart/form-data: the browser must set the boundary itself
test("the request sets no content type of its own", async () => {
  accept();
  renderForm();
  type(nameInput(), "Egypt Air");
  fireEvent.click(saveButton());
  await sent();
  expect((fetchMock.mock.calls[0][1].headers as Headers).get("content-type")).toBeNull();
});

// source: openapi PATCH "Send only the fields to change"; update-airline.dto.ts (code stored in upper case)
test("changing only the code sends only the upper-case code", async () => {
  accept({ code: "EGY" });
  renderForm();
  type(codeInput(), "egy");
  fireEvent.click(saveButton());
  expect(await sent()).toEqual([["code", "EGY"]]);
});

// source: openapi PATCH "Send only the fields to change"; Excel GEN-08 JPG or PNG
test.each(["image/png", "image/jpeg"])("choosing only a logo (%s) sends only that file", async (mime) => {
  accept({ logoUrl: "/uploads/airlines/new.png" });
  renderForm();
  const logo = new File(["bytes"], "logo", { type: mime });
  await choose(logo);
  fireEvent.click(saveButton());
  expect(await sent()).toEqual([["logo", logo]]);
});

// source: openapi PATCH - name, code and logo in one multipart request
test("all three changes go in one request", async () => {
  accept();
  renderForm();
  const logo = png();
  type(nameInput(), "Nile Air");
  type(codeInput(), "NP");
  await choose(logo);
  fireEvent.click(saveButton());
  expect(await sent()).toEqual([
    ["name", "Nile Air"],
    ["code", "NP"],
    ["logo", logo],
  ]);
});

// source: Khaled decision 2026-12-04 (best practice: always-enabled submit; F-fe-airline-4, GEN-17); Excel GEN-14 (nothing to discard)
// REPLACED (Khaled decision 2026-12-04 (best practice: always-enabled submit; F-fe-airline-4, GEN-17)): Save is no longer disabled on an unchanged form.
test("with nothing changed Save is enabled and there is nothing to discard", () => {
  renderForm();
  expect(saveButton().disabled).toBe(false);
  expect(discardButton().disabled).toBe(true);
});

// source: Khaled decision 2026-12-04 (best practice: always-enabled submit; F-fe-airline-4, GEN-17); update-airline.dto.ts trims and upper-cases, so spaces and letter case are not a change and no
// field is sent (the backend then answers 400 "Send at least one field to change", shown like every backend error)
// REPLACED (Khaled decision 2026-12-04 (best practice: always-enabled submit; F-fe-airline-4, GEN-17)): Save is no longer disabled on an unchanged form.
test("spaces and letter case alone are not a change: Save sends no field", async () => {
  fetchMock.mockResolvedValue(json(400, { statusCode: 400, error: "BAD_REQUEST", message: "Send at least one field to change (name, code or logo)." }));
  renderForm();
  type(nameInput(), " EgyptAir ");
  type(codeInput(), "ms");
  expect(saveButton().disabled).toBe(false);
  fireEvent.click(saveButton());
  expect(await sent()).toEqual([]);
});

// source: Excel GEN-16 success feedback
test("after saving the form shows the saved profile with a success message and refreshes the page data", async () => {
  accept({ name: "Egypt Air", code: "EA", logoUrl: "/uploads/airlines/new.png" });
  renderForm();
  type(nameInput(), "Egypt Air");
  await choose(png());
  fireEvent.click(saveButton());
  await waitFor(() => expect(toast.success.mock.calls).toEqual([["Airline profile saved"]]));
  expect(router.refresh).toHaveBeenCalledTimes(1);
  expect(nameInput().value).toBe("Egypt Air");
  expect(codeInput().value).toBe("EA");
  expect(images()).toEqual(["/uploads/airlines/new.png"]);
  // REPLACED (Khaled decision 2026-12-04 (best practice: always-enabled submit; F-fe-airline-4, GEN-17)): Save stays enabled after a save; nothing is left to discard.
  expect(saveButton().disabled).toBe(false);
  expect(discardButton().disabled).toBe(true);
});

// source: openapi PATCH "Send only the fields to change" - the second save compares with the first save's result
test("after a save only newer changes are sent", async () => {
  accept({ name: "Egypt Air" });
  renderForm();
  type(nameInput(), "Egypt Air");
  fireEvent.click(saveButton());
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  fetchMock.mockClear();
  accept({ name: "Egypt Air", code: "EA" });
  type(codeInput(), "EA");
  fireEvent.click(saveButton());
  expect(await sent()).toEqual([["code", "EA"]]);
});

// source: Excel GEN-08 - the first logo of an airline without one
test("the first logo is shown after saving", async () => {
  accept({ logoUrl: "/uploads/airlines/first.png" });
  renderForm({ logoUrl: null });
  await choose(png());
  fireEvent.click(saveButton());
  expect((await screen.findByRole("img", { name: "EgyptAir logo" })).getAttribute("src")).toBe("/uploads/airlines/first.png");
  expect(screen.queryByText("No logo is currently set.")).toBeNull();
});

// source: update-airline.dto.ts @IsNotEmpty @MaxLength(100), @Matches(/^[A-Z0-9]{2,3}$/); Excel GEN-02
const CODE_RULE = "Enter an airline code with 2 or 3 letters or digits, for example MS.";
test.each([
  ["an empty name", "   ", "MS", "Enter the airline name.", null],
  ["a 101-character name", "a".repeat(101), "MS", "Use at most 100 characters.", null],
  ["an empty code", "EgyptAir", "", null, CODE_RULE],
  ["a 1-character code", "EgyptAir", "M", null, CODE_RULE],
  ["a 4-character code", "EgyptAir", "MSRX", null, CODE_RULE],
  ["a code with a symbol", "EgyptAir", "M-S", null, CODE_RULE],
  ["both fields empty", "", "", "Enter the airline name.", CODE_RULE],
])("%s is flagged under its own field and nothing is sent", (_, name, code, nameError, codeError) => {
  renderForm();
  type(nameInput(), name);
  type(codeInput(), code);
  fireEvent.click(saveButton());
  expect(errorOf(nameInput())).toBe(nameError);
  expect(errorOf(codeInput())).toBe(codeError);
  expect(fetchMock).not.toHaveBeenCalled();
});

// source: update-airline.dto.ts boundaries: name 1 to 100 characters, code 2 or 3 letters or digits
test.each([
  ["a 100-character name and a 3-character code", "a".repeat(100), "MS1"],
  ["a 1-character name and a 2-digit code", "a", "99"],
])("%s are accepted", async (_, name, code) => {
  accept({ name, code });
  renderForm();
  type(nameInput(), name);
  type(codeInput(), code);
  fireEvent.click(saveButton());
  expect(await sent()).toEqual([
    ["name", name],
    ["code", code],
  ]);
});

// source: Excel GEN-02 - a backend field error is shown under its field
test("a backend field error is shown under its field", async () => {
  refuse(400, "Validation failed", [{ field: "name", messages: ["name must be at most 100 characters"] }]);
  renderForm();
  type(nameInput(), "Other");
  fireEvent.click(saveButton());
  await waitFor(() => expect(errorOf(nameInput())).toBe("name must be at most 100 characters"));
  expect(errorOf(codeInput())).toBeNull();
  expect(toast.success).not.toHaveBeenCalled();
});

// source: openapi PATCH 409 "Another airline already uses this code."; Excel GEN-02
test("a code used by another airline is flagged under the code and the typed code stays", async () => {
  refuse(409, "Another airline already uses this code.");
  renderForm();
  type(codeInput(), "LH");
  fireEvent.click(saveButton());
  await waitFor(() => expect(errorOf(codeInput())).toBe("Another airline already uses this code."));
  expect(codeInput().value).toBe("LH");
  expect(toast.success).not.toHaveBeenCalled();
  expect(router.refresh).not.toHaveBeenCalled();
});

// source: airline-logo.ts validateLogo() - its three 400 messages; Excel GEN-08 "rejected with an error", GEN-02
test.each(["The logo file is empty.", "The logo must be at most 5 MB.", "The logo must be a JPG or PNG image."])(
  "the backend's logo error '%s' is shown in the logo field and the saved logo stays",
  async (message) => {
    refuse(400, message);
    renderForm();
    await choose(png());
    fireEvent.click(saveButton());
    await screen.findByRole("alert");
    expect(underField(message)).toHaveLength(1);
    expect(errorOf(nameInput())).toBeNull();
    expect(images()[0]).toBe("/uploads/airlines/old.png");
    expect(toast.success).not.toHaveBeenCalled();
  },
);

// source: openapi PATCH 403 (ACC-11, ACC-15) - no field is wrong
test.each(["Not the moderator of this airline.", "This airline is deactivated."])(
  "a 403 '%s' is shown at the top without blaming a field",
  async (message) => {
    refuse(403, message);
    renderForm();
    type(nameInput(), "Other");
    fireEvent.click(saveButton());
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(errorOf(nameInput())).toBeNull();
    expect(errorOf(codeInput())).toBeNull();
  },
);

// source: Excel GEN-16 error feedback - no connection: the edits stay and can be saved again
test("a network failure is reported and the edits can be saved again", async () => {
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
  renderForm();
  type(nameInput(), "Other");
  fireEvent.click(saveButton());
  await waitFor(() =>
    expect(toast.error.mock.calls).toEqual([["We couldn't save the airline profile. Check your connection and try again."]]),
  );
  expect(nameInput().value).toBe("Other");
  expect(saveButton().disabled).toBe(false);
  expect(toast.success).not.toHaveBeenCalled();
});

// source: Excel GEN-16 loading feedback - a double click saves once
test("saving twice at once sends one request", () => {
  fetchMock.mockReturnValue(new Promise(() => {}));
  renderForm();
  type(nameInput(), "Other");
  fireEvent.click(saveButton());
  expect(saveButton().disabled).toBe(true);
  expect(saveButton().getAttribute("aria-busy")).toBe("true");
  expect(discardButton().disabled).toBe(true);
  fireEvent.click(saveButton());
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

// source: Excel GEN-02 - errors of the last try disappear when the next try succeeds
test("a later successful save clears the error", async () => {
  refuse(409, "Another airline already uses this code.");
  renderForm();
  type(codeInput(), "LH");
  fireEvent.click(saveButton());
  await screen.findByRole("alert");
  accept({ code: "LX" });
  type(codeInput(), "LX");
  fireEvent.click(saveButton());
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("alert")).toBeNull();
});

// source: Excel GEN-14 - users can cancel without losing unrelated data: back to the saved profile
test("discarding restores the saved profile and removes the chosen logo and the errors", async () => {
  renderForm();
  type(nameInput(), "");
  type(codeInput(), "LH");
  await choose(png());
  fireEvent.click(saveButton());
  expect(screen.queryByRole("alert")).not.toBeNull();
  fireEvent.click(discardButton());
  expect(nameInput().value).toBe("EgyptAir");
  expect(codeInput().value).toBe("MS");
  expect(images()).toEqual(["/uploads/airlines/old.png"]);
  expect(screen.queryByRole("alert")).toBeNull();
  // REPLACED (Khaled decision 2026-12-04 (best practice: always-enabled submit; F-fe-airline-4, GEN-17)): Save stays enabled; nothing is left to discard.
  expect(saveButton().disabled).toBe(false);
  expect(discardButton().disabled).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
});

// source: Excel GEN-14 - after a save, discard goes back to what was saved last
test("discarding after a save goes back to the last saved profile", async () => {
  accept({ name: "Egypt Air" });
  renderForm();
  type(nameInput(), "Egypt Air");
  fireEvent.click(saveButton());
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  type(nameInput(), "Wrong");
  fireEvent.click(discardButton());
  expect(nameInput().value).toBe("Egypt Air");
});

// source: Excel GEN-08 - only JPG or PNG, up to 5 MB; other uploads are rejected with an error
test.each([
  ["a GIF", new File(["gif"], "anim.gif", { type: "image/gif" }), "anim.gif: only JPG or PNG images are allowed."],
  ["a file of 5 MB + 1 byte", new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.png", { type: "image/png" }), "big.png: larger than 5 MB."],
])("%s is refused with an error and is not a change", async (_, file, message) => {
  renderForm();
  await choose(file);
  expect(screen.getByRole("alert").textContent).toBe(message);
  expect(images()).toEqual(["/uploads/airlines/old.png"]);
  // REPLACED (Khaled decision 2026-12-04 (best practice: always-enabled submit; F-fe-airline-4, GEN-17)): "not a change" = nothing to discard (Save is always enabled).
  expect(discardButton().disabled).toBe(true);
});

// source: Excel GEN-08 - exactly 5 MB is allowed
test("a logo of exactly 5 MB is accepted", async () => {
  accept();
  renderForm();
  const logo = new File([new Uint8Array(5 * 1024 * 1024)], "five.png", { type: "image/png" });
  await choose(logo);
  fireEvent.click(saveButton());
  expect(await sent()).toEqual([["logo", logo]]);
});

// source: Excel GEN-08 - 1 logo per airline
test("choosing two files keeps one logo and says so", async () => {
  accept();
  renderForm();
  const first = png("first.png");
  await choose(first, png("second.png"));
  expect(screen.getByRole("alert").textContent).toBe("Only 1 logo allowed; extra files were not added.");
  fireEvent.click(saveButton());
  expect(await sent()).toEqual([["logo", first]]);
});

// source: Excel GEN-08 - 1 logo per airline
test("once a logo is chosen no second one can be added", async () => {
  renderForm();
  await choose(png());
  expect(screen.queryByText("Add logo")).toBeNull();
  expect(screen.queryByText(/1 of 1/)).not.toBeNull();
});

// source: Excel GEN-14 - the choice can be taken back
test("removing the chosen logo takes the change back", async () => {
  renderForm();
  await choose(png());
  fireEvent.click(screen.getByRole("button", { name: "Remove logo" }));
  expect(images()).toEqual(["/uploads/airlines/old.png"]);
  // REPLACED (Khaled decision 2026-12-04 (best practice: always-enabled submit; F-fe-airline-4, GEN-17)): "not a change" = nothing to discard (Save is always enabled).
  expect(discardButton().disabled).toBe(true);
});

// source: MDN URL.createObjectURL "each must be released"; a shown preview must stay valid (also in StrictMode)
test("the preview stays valid while shown and is released when removed", async () => {
  render(
    <StrictMode>
      <AirlineProfileForm initial={airline} />
    </StrictMode>,
  );
  await choose(png());
  const preview = images()[1];
  expect(preview).toMatch(/^blob:\d+$/);
  expect(revoked()).not.toContain(preview);
  fireEvent.click(screen.getByRole("button", { name: "Remove logo" }));
  expect(revoked()).toContain(preview);
});

// source: MDN URL.createObjectURL "each must be released"
test("the preview is released when the page is left", async () => {
  const { unmount } = renderForm();
  await choose(png());
  const preview = images()[1];
  expect(revoked()).not.toContain(preview);
  unmount();
  expect(revoked()).toContain(preview);
});
