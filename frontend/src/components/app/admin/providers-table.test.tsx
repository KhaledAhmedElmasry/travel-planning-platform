// P-50 ProvidersTable (ACC-15, FLT-01, HTL-01, GEN-12): the providers list, its filters, the
// deactivate / reactivate confirmations and the create airline / create hotel dialogs.
// The backend (apiFetch), the router and the toasts are faked.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const apiFetch = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), apiFetch }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("sonner", () => ({ toast }));

import { ApiError } from "@/lib/api";
import { ProvidersTable, type ProviderFilters, type ProviderList } from "./providers-table";

let blobs = 0;
const createObjectURL = vi.fn(() => `blob:preview-${blobs++}`);
const revokeObjectURL = vi.fn();
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  apiFetch.mockReset();
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  Object.values(router).forEach((fn) => fn.mockClear());
  Object.values(toast).forEach((fn) => fn.mockClear());
});

// source: Mock Data UPDATED.xlsx, Countries.csv and Cities.csv (first rows)
const COUNTRIES = [{ code: "EG", name: "Egypt" }, { code: "AE", name: "United Arab Emirates" }];
const CITIES = [{ cityId: "cairo", name: "Cairo", countryCode: "EG" }, { cityId: "dubai", name: "Dubai", countryCode: "AE" }];
// source: openapi ProviderListItem and its examples (Nile Air, NA; moderators id, name, email)
const ACTIVE_AIRLINE = {
  id: "665f1c2a9b1e8a00123400c3", type: "airline" as const, name: "Nile Air", code: "NA", active: true,
  moderators: [{ id: "m1", name: "Omar Nabil", email: "omar@nileair.example" }], createdAt: "2026-11-01T10:00:00.000Z",
};
const INACTIVE_AIRLINE = { ...ACTIVE_AIRLINE, id: "665f1c2a9b1e8a00123400c4", name: "Sky Egypt", code: "SE", active: false, moderators: [] };
const AIRLINES: ProviderList = { items: [ACTIVE_AIRLINE, INACTIVE_AIRLINE], page: 1, pageSize: 10, total: 2, totalPages: 1 };
const AIRLINE_FILTERS: ProviderFilters = { type: "airline", page: 1, search: "", active: "", hasModerator: "" };

function show(props: Partial<Parameters<typeof ProvidersTable>[0]> = {}) {
  render(
    <ProvidersTable
      providers={AIRLINES}
      providerError={null}
      countries={COUNTRIES}
      cities={CITIES}
      referenceError={null}
      filters={AIRLINE_FILTERS}
      {...props}
    />,
  );
}
function rowOf(name: string) {
  return screen.getByText(name).closest("tr")!;
}
async function choose(combobox: HTMLElement, option: string) {
  fireEvent.keyDown(combobox, { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
}
function png(name: string, bytes = 10) {
  return new File([new Uint8Array(bytes)], name, { type: "image/png" });
}
function addFiles(dialog: HTMLElement, files: File[]) {
  fireEvent.change(dialog.querySelector('input[type="file"]')!, { target: { files } });
}
function sentForm() {
  const [path, init] = apiFetch.mock.calls[0] as [string, { method: string; body: FormData }];
  return { path, method: init.method, body: init.body };
}

// ---------- List (ACC-13 moderators, ACC-15 active flag, GEN-04, GEN-05) ----------

// source: openapi ProviderListItem (name, code for airlines, moderators with name and email); Excel ACC-15
test("each provider row shows its name, code and every moderator's name and email", () => {
  show();
  const row = rowOf("Nile Air");
  expect(within(row).getByText("NA")).toBeTruthy();
  expect(within(row).getByText("Omar Nabil")).toBeTruthy();
  expect(within(row).getByText("omar@nileair.example")).toBeTruthy();
});

// source: Excel ACC-15 "deactivate and reactivate a hotel or airline"
test("an active provider offers Deactivate and a deactivated one offers Reactivate", () => {
  show();
  expect(within(rowOf("Nile Air")).getByRole("button", { name: "Deactivate" })).toBeTruthy();
  expect(within(rowOf("Nile Air")).queryByRole("button", { name: "Reactivate" })).toBeNull();
  expect(within(rowOf("Sky Egypt")).getByRole("button", { name: "Reactivate" })).toBeTruthy();
});

// source: Excel GEN-04 "friendly empty states when a list or search has no results"
test("an empty result shows an empty state instead of rows", () => {
  show({ providers: { items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 } });
  expect(screen.queryByRole("button", { name: "Deactivate" })).toBeNull();
  expect(screen.getByRole("heading", { name: "No providers match these filters" })).toBeTruthy();
});

// source: Excel GEN-05 (page size 10); openapi GET /api/admin/providers query params type, search, active, hasModerator, page
test("pagination links keep the type, search and filters of the URL", () => {
  const filters: ProviderFilters = { type: "hotel", page: 1, search: "nile", active: "false", hasModerator: "true" };
  show({ filters, providers: { items: [], page: 1, pageSize: 10, total: 11, totalPages: 2 } });
  const link = screen.getByRole("link", { name: "2" });
  const url = new URL(link.getAttribute("href")!, "http://x");
  expect(url.pathname).toBe("/admin/providers");
  expect(Object.fromEntries(url.searchParams)).toEqual({ type: "hotel", page: "2", search: "nile", active: "false", hasModerator: "true" });
});

// source: openapi GET /api/admin/providers query params type, search, active, hasModerator
test("applying the filters puts the type, search, status and moderator filter in the URL", async () => {
  show();
  await choose(screen.getByRole("combobox", { name: "Provider type" }), "Hotel");
  fireEvent.change(screen.getByRole("textbox", { name: "Search" }), { target: { value: "  nile  " } });
  await choose(screen.getByRole("combobox", { name: "Status" }), "Inactive");
  await choose(screen.getByRole("combobox", { name: "Moderator" }), "No moderator");
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  const url = new URL(router.push.mock.calls[0][0] as string, "http://x");
  expect(url.pathname).toBe("/admin/providers");
  expect(url.searchParams.get("type")).toBe("hotel");
  expect(url.searchParams.get("search")).toBe("nile");
  expect(url.searchParams.get("active")).toBe("false");
  expect(url.searchParams.get("hasModerator")).toBe("false");
});

// source: Excel GEN-16 "error states ... recovery options"
test("a failed provider list shows the error with a retry that reloads the data", () => {
  show({ providers: null, providerError: "We couldn't load providers. Please try again." });
  expect(screen.getByRole("alert").textContent).toContain("We couldn't load providers. Please try again.");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

// ---------- Deactivate / reactivate (ACC-15, GEN-03) ----------

// source: Excel ACC-15 ("hidden from search and cannot be booked; existing Confirmed bookings remain valid.
// Affected parties receive an in-app notification") and GEN-03 (confirmation before destructive actions)
test("Deactivate asks first and explains the effects of deactivation", async () => {
  show();
  fireEvent.click(within(rowOf("Nile Air")).getByRole("button", { name: "Deactivate" }));
  const dialog = await screen.findByRole("alertdialog");
  const text = dialog.textContent!;
  expect(text).toContain("hidden from search");
  expect(text).toContain("cannot be booked");
  expect(text).toContain("Confirmed bookings stay valid");
  expect(text).toContain("notified");
  expect(apiFetch).not.toHaveBeenCalled();
});

// source: Excel GEN-03; Excel GEN-14 "cancel actions ... without losing unrelated data"
test("going back from the confirmation changes nothing", async () => {
  show();
  fireEvent.click(within(rowOf("Nile Air")).getByRole("button", { name: "Deactivate" }));
  fireEvent.click(await screen.findByRole("button", { name: "Go back" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(apiFetch).not.toHaveBeenCalled();
});

// source: openapi PATCH /api/admin/providers/{type}/{id}/deactivate; Excel GEN-16 (success feedback)
test("confirming deactivation sends PATCH .../airline/{id}/deactivate and reloads the list", async () => {
  apiFetch.mockResolvedValue({ id: ACTIVE_AIRLINE.id, active: false, message: "Airline deactivated successfully." });
  show();
  fireEvent.click(within(rowOf("Nile Air")).getByRole("button", { name: "Deactivate" }));
  fireEvent.click(await screen.findByRole("button", { name: "Deactivate provider" }));
  await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
  expect(apiFetch.mock.calls).toEqual([[`/api/admin/providers/airline/${ACTIVE_AIRLINE.id}/deactivate`, { method: "PATCH" }]]);
  expect(toast.success).toHaveBeenCalledTimes(1);
});

// source: openapi PATCH /api/admin/providers/{type}/{id}/reactivate; Excel ACC-15 "reactivate a hotel or airline"
test("confirming reactivation of a hotel sends PATCH .../hotel/{id}/reactivate", async () => {
  apiFetch.mockResolvedValue({ id: "h1", active: true, message: "Hotel reactivated successfully." });
  const hotel = { id: "h1", type: "hotel" as const, name: "Nile View Hotel", cityId: "cairo", countryCode: "EG", active: false, moderators: [], createdAt: "2026-11-01T10:00:00.000Z" };
  show({ filters: { ...AIRLINE_FILTERS, type: "hotel" }, providers: { items: [hotel], page: 1, pageSize: 10, total: 1, totalPages: 1 } });
  fireEvent.click(within(rowOf("Nile View Hotel")).getByRole("button", { name: "Reactivate" }));
  fireEvent.click(await screen.findByRole("button", { name: "Reactivate provider" }));
  await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
  expect(apiFetch.mock.calls).toEqual([["/api/admin/providers/hotel/h1/reactivate", { method: "PATCH" }]]);
});

// source: Khaled decision 1 Dec 2026 - the hotel Location shows the full city and country names
// (same rule as the team leader's 24 Nov favourites decision); names from Mock Data UPDATED.xlsx
// Cities.csv (cairo -> Cairo) and Countries.csv (EG -> Egypt)
test("a hotel row shows its location as the full city and country names", () => {
  const hotel = { id: "h1", type: "hotel" as const, name: "Nile View Hotel", cityId: "cairo", countryCode: "EG", active: true, moderators: [], createdAt: "2026-11-01T10:00:00.000Z" };
  show({ filters: { ...AIRLINE_FILTERS, type: "hotel" }, providers: { items: [hotel], page: 1, pageSize: 10, total: 1, totalPages: 1 } });
  expect(within(rowOf("Nile View Hotel")).getByText("Cairo, Egypt")).toBeTruthy();
  expect(within(rowOf("Nile View Hotel")).queryByText("cairo, EG")).toBeNull();
});

// source: Khaled decision 1 Dec 2026 - a name missing from the lists falls back to the raw id, as the
// favourites list does (team leader 24 Nov); "alex" and "ZZ" are not in Mock Data Cities.csv / Countries.csv here
test("a hotel whose city or country is not in the lists shows the raw id instead", () => {
  const hotel = { id: "h2", type: "hotel" as const, name: "Unknown Inn", cityId: "alex", countryCode: "ZZ", active: true, moderators: [], createdAt: "2026-11-01T10:00:00.000Z" };
  show({ filters: { ...AIRLINE_FILTERS, type: "hotel" }, providers: { items: [hotel], page: 1, pageSize: 10, total: 1, totalPages: 1 } });
  expect(within(rowOf("Unknown Inn")).getByText("alex, ZZ")).toBeTruthy();
});

// source: openapi deactivate 409 "The provider is already deactivated." (example message); Excel GEN-16
// ("understandable error messages", "prevent common input errors"): the list is reloaded, so the
// confirmation closes instead of turning into the opposite action for the same row.
test("a 409 on deactivation shows the backend message, reloads the list and closes the confirmation", async () => {
  apiFetch.mockRejectedValue(new ApiError(409, { statusCode: 409, error: "CONFLICT", message: "The airline is already deactivated." }));
  show();
  fireEvent.click(within(rowOf("Nile Air")).getByRole("button", { name: "Deactivate" }));
  fireEvent.click(await screen.findByRole("button", { name: "Deactivate provider" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("The airline is already deactivated."));
  expect(router.refresh).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

// source: Excel GEN-16 (error state with recovery options): a network failure keeps the confirmation open to retry
test("a network failure on deactivation shows an error and keeps the confirmation open to retry", async () => {
  apiFetch.mockRejectedValue(new TypeError("Failed to fetch"));
  show();
  fireEvent.click(within(rowOf("Nile Air")).getByRole("button", { name: "Deactivate" }));
  fireEvent.click(await screen.findByRole("button", { name: "Deactivate provider" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  expect(router.refresh).not.toHaveBeenCalled();
});

// ---------- Create airline (FLT-01, GEN-08) ----------

async function openAirline() {
  fireEvent.click(screen.getByRole("button", { name: "Create airline" }));
  return screen.findByRole("dialog", { name: "Create airline" });
}
function fillAirline(dialog: HTMLElement, name: string, code: string) {
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: name } });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Code" }), { target: { value: code } });
}
function submitAirline(dialog: HTMLElement) {
  fireEvent.click(within(dialog).getByRole("button", { name: "Create airline" }));
}

// source: openapi POST /api/airlines (multipart AirlineForm: name, code, logo; example EgyptAir, MS); Excel FLT-01 (name, code, logo)
test("creating an airline sends name, code and logo as multipart to POST /api/airlines", async () => {
  apiFetch.mockResolvedValue({ id: "665f1c2a9b1e8a00123400a1", name: "EgyptAir", code: "MS", logoUrl: null, active: true });
  show();
  const dialog = await openAirline();
  fillAirline(dialog, "EgyptAir", "MS");
  const logo = png("logo.png");
  addFiles(dialog, [logo]);
  submitAirline(dialog);
  await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
  const { path, method, body } = sentForm();
  expect([path, method]).toEqual(["/api/airlines", "POST"]);
  expect(body.get("name")).toBe("EgyptAir");
  expect(body.get("code")).toBe("MS");
  expect(body.get("logo")).toBe(logo);
});

// source: openapi AirlineForm, logo is optional ("Optional logo")
test("an airline can be created without a logo", async () => {
  apiFetch.mockResolvedValue({ id: "a2", name: "EgyptAir", code: "MS", logoUrl: null, active: true });
  show();
  const dialog = await openAirline();
  fillAirline(dialog, "EgyptAir", "MS");
  submitAirline(dialog);
  await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
  expect(sentForm().body.has("logo")).toBe(false);
});

// source: openapi AirlineForm name maxLength 100 and code pattern ^[A-Z0-9]{2,3}$ (upper boundaries accepted)
test("a 100-character name and a 3-character code are accepted", async () => {
  apiFetch.mockResolvedValue({ id: "a3", active: true });
  show();
  const dialog = await openAirline();
  fillAirline(dialog, "A".repeat(100), "MS1");
  submitAirline(dialog);
  await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
  expect(sentForm().body.get("name")).toBe("A".repeat(100));
  expect(sentForm().body.get("code")).toBe("MS1");
});

// source: openapi AirlineForm required [name, code], name minLength 1 / maxLength 100, code ^[A-Z0-9]{2,3}$; Excel GEN-02
test.each([
  ["an empty name", "", "MS", "Name"],
  ["a 101-character name", "A".repeat(101), "MS", "Name"],
  ["a 1-character code", "EgyptAir", "M", "Code"],
  ["a lowercase code", "EgyptAir", "ms", "Code"],
  ["an empty code", "EgyptAir", "", "Code"],
])("%s is refused under its field and nothing is sent", async (_case, name, code, field) => {
  show();
  const dialog = await openAirline();
  fillAirline(dialog, name, code);
  submitAirline(dialog);
  await waitFor(() => expect(within(dialog).getByRole("textbox", { name: field }).getAttribute("aria-invalid")).toBe("true"));
  expect(apiFetch).not.toHaveBeenCalled();
});

// source: Excel GEN-08 "JPG or PNG format, up to 5 MB each ... 1 logo per airline"; openapi AirlineForm logo
test.each([
  ["a GIF logo", new File([new Uint8Array(10)], "logo.gif", { type: "image/gif" })],
  ["a PNG over 5 MB", png("big.png", 5 * 1024 * 1024 + 1)],
])("%s is not sent", async (_case, file) => {
  apiFetch.mockResolvedValue({ id: "a4", active: true });
  show();
  const dialog = await openAirline();
  fillAirline(dialog, "EgyptAir", "MS");
  addFiles(dialog, [file]);
  submitAirline(dialog);
  await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
  expect(sentForm().body.has("logo")).toBe(false);
});

// source: Excel GEN-08 (upper size boundary: "up to 5 MB" is accepted)
test("a PNG of exactly 5 MB is sent", async () => {
  apiFetch.mockResolvedValue({ id: "a5", active: true });
  show();
  const dialog = await openAirline();
  fillAirline(dialog, "EgyptAir", "MS");
  const logo = png("exact.png", 5 * 1024 * 1024);
  addFiles(dialog, [logo]);
  submitAirline(dialog);
  await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
  expect(sentForm().body.get("logo")).toBe(logo);
});

// source: Excel GEN-08 (1 logo per airline): removing the chosen logo frees its preview and it is not sent
test("removing the chosen logo frees its preview and the airline is sent without it", async () => {
  apiFetch.mockResolvedValue({ id: "a6", active: true });
  show();
  const dialog = await openAirline();
  fillAirline(dialog, "EgyptAir", "MS");
  addFiles(dialog, [png("logo.png")]);
  const previewUrl = createObjectURL.mock.results.at(-1)!.value as string;
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove logo" }));
  expect(revokeObjectURL).toHaveBeenCalledWith(previewUrl);
  submitAirline(dialog);
  await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
  expect(sentForm().body.has("logo")).toBe(false);
});

// source: openapi POST /api/airlines 409 "Another airline already uses this code."; Excel GEN-02 (field-level message)
test("a 409 duplicate code is shown under Code and the entered values stay", async () => {
  apiFetch.mockRejectedValue(new ApiError(409, { statusCode: 409, error: "CONFLICT", message: "Another airline already uses this code." }));
  show();
  const dialog = await openAirline();
  fillAirline(dialog, "EgyptAir", "MS");
  submitAirline(dialog);
  const code = within(dialog).getByRole("textbox", { name: "Code" });
  await waitFor(() => expect(code.getAttribute("aria-invalid")).toBe("true"));
  expect(document.getElementById(code.getAttribute("aria-describedby")!.split(" ")[0])!.textContent).toBe("Another airline already uses this code.");
  expect((within(dialog).getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("EgyptAir");
  expect((code as HTMLInputElement).value).toBe("MS");
  expect(router.refresh).not.toHaveBeenCalled();
});

// source: Excel GEN-16 (error state, recovery): a network failure keeps the dialog and its values
test("a network failure on create airline keeps the dialog open with the entered values", async () => {
  apiFetch.mockRejectedValue(new TypeError("Failed to fetch"));
  show();
  const dialog = await openAirline();
  fillAirline(dialog, "EgyptAir", "MS");
  submitAirline(dialog);
  await waitFor(() => expect(within(dialog).getByRole("alert")).toBeTruthy());
  expect(screen.getByRole("dialog", { name: "Create airline" })).toBeTruthy();
  expect((within(dialog).getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("EgyptAir");
});

// ---------- Create hotel (HTL-01, GEN-08, GEN-12) ----------

async function openHotel() {
  fireEvent.click(screen.getByRole("button", { name: "Create hotel" }));
  return screen.findByRole("dialog", { name: "Create hotel" });
}
async function fillHotel(dialog: HTMLElement) {
  // source: openapi HotelForm examples (Nile View Hotel, 12 Corniche El Nil, cairo, EG, starRating 4, amenities wifi/pool)
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: "Nile View Hotel" } });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Address" }), { target: { value: "12 Corniche El Nil, Garden City" } });
  await choose(within(dialog).getByRole("combobox", { name: "Country" }), "Egypt");
  await choose(within(dialog).getByRole("combobox", { name: "City" }), "Cairo");
  await choose(within(dialog).getByRole("combobox", { name: "Star rating" }), "4");
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Description" }), { target: { value: "A riverside hotel ten minutes from Tahrir Square." } });
  for (const amenity of ["wifi", "pool"]) {
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Amenities" }), { target: { value: amenity } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
  }
}
function submitHotel(dialog: HTMLElement) {
  fireEvent.click(within(dialog).getByRole("button", { name: "Create hotel" }));
}

// source: openapi POST /api/hotels (multipart HotelForm; amenities "Send the field once per amenity"; photos);
// Excel HTL-01 (name, address, city and country, description, photos, star class, amenities)
test("creating a hotel sends every HotelForm field as multipart to POST /api/hotels", async () => {
  apiFetch.mockResolvedValue({ id: "h1" });
  show();
  const dialog = await openHotel();
  await fillHotel(dialog);
  const photos = [png("a.png"), png("b.png")];
  addFiles(dialog, photos);
  submitHotel(dialog);
  await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
  const { path, method, body } = sentForm();
  expect([path, method]).toEqual(["/api/hotels", "POST"]);
  expect(body.get("name")).toBe("Nile View Hotel");
  expect(body.get("address")).toBe("12 Corniche El Nil, Garden City");
  expect(body.get("countryCode")).toBe("EG");
  expect(body.get("cityId")).toBe("cairo");
  expect(body.get("description")).toBe("A riverside hotel ten minutes from Tahrir Square.");
  expect(body.get("starRating")).toBe("4");
  expect(body.getAll("amenities")).toEqual(["wifi", "pool"]);
  expect(body.getAll("photos")).toEqual(photos);
});

// source: Excel GEN-12 + openapi HotelForm countryCode "The city must be in this country"; Mock Data Cities.csv (cairo EG, dubai AE)
test("the city list only offers the cities of the chosen country", async () => {
  show();
  const dialog = await openHotel();
  await choose(within(dialog).getByRole("combobox", { name: "Country" }), "Egypt");
  fireEvent.keyDown(within(dialog).getByRole("combobox", { name: "City" }), { key: "Enter" });
  const options = (await screen.findAllByRole("option")).map((option) => option.textContent);
  expect(options).toEqual(["Cairo"]);
});

// source: Excel GEN-08 "up to 5 images per ... hotel"; openapi HotelForm photos maxItems 5
test("at most 5 photos are sent", async () => {
  apiFetch.mockResolvedValue({ id: "h2" });
  show();
  const dialog = await openHotel();
  await fillHotel(dialog);
  const photos = ["1", "2", "3", "4", "5", "6"].map((n) => png(`${n}.png`));
  addFiles(dialog, photos);
  submitHotel(dialog);
  await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
  expect(sentForm().body.getAll("photos")).toEqual(photos.slice(0, 5));
});

// source: openapi HotelForm required [name, address, cityId, countryCode, description, starRating]; Excel GEN-02
test("an empty hotel form marks every required field and sends nothing", async () => {
  show();
  const dialog = await openHotel();
  submitHotel(dialog);
  await waitFor(() => expect(within(dialog).getByRole("textbox", { name: "Name" }).getAttribute("aria-invalid")).toBe("true"));
  for (const field of ["Address", "Description"]) {
    expect(within(dialog).getByRole("textbox", { name: field }).getAttribute("aria-invalid")).toBe("true");
  }
  for (const field of ["Country", "City", "Star rating"]) {
    expect(within(dialog).getByRole("combobox", { name: field }).getAttribute("aria-invalid")).toBe("true");
  }
  expect(apiFetch).not.toHaveBeenCalled();
});

// source: openapi HotelForm amenities items maxLength 50
test("an amenity over 50 characters is not added", async () => {
  apiFetch.mockResolvedValue({ id: "h3" });
  show();
  const dialog = await openHotel();
  await fillHotel(dialog);
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Amenities" }), { target: { value: "x".repeat(51) } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
  expect(within(dialog).getByRole("textbox", { name: "Amenities" }).getAttribute("aria-invalid")).toBe("true");
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Amenities" }), { target: { value: "y".repeat(50) } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
  submitHotel(dialog);
  await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
  expect(sentForm().body.getAll("amenities")).toEqual(["wifi", "pool", "y".repeat(50)]);
});

// source: openapi POST /api/hotels 400 (Error.fieldErrors); Excel GEN-02 (field-level messages)
test("backend field errors are shown under their fields and the entered values stay", async () => {
  apiFetch.mockRejectedValue(new ApiError(400, {
    statusCode: 400, error: "BAD_REQUEST", message: "Validation failed",
    fieldErrors: [{ field: "address", messages: ["address must be shorter than or equal to 200 characters"] }],
  }));
  show();
  const dialog = await openHotel();
  await fillHotel(dialog);
  submitHotel(dialog);
  const address = within(dialog).getByRole("textbox", { name: "Address" });
  await waitFor(() => expect(address.getAttribute("aria-invalid")).toBe("true"));
  expect((address as HTMLInputElement).value).toBe("12 Corniche El Nil, Garden City");
  expect((within(dialog).getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Nile View Hotel");
  expect(router.refresh).not.toHaveBeenCalled();
});

// source: Excel GEN-12 (city and country only from the seeded lists) and GEN-16 (recovery options)
test("without the country and city lists the hotel cannot be submitted and a retry is offered", async () => {
  show({ countries: [], cities: [], referenceError: "We couldn't load the country and city lists. Please try again." });
  const dialog = await openHotel();
  expect((within(dialog).getByRole("button", { name: "Create hotel" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

// source: Excel GEN-17 "Menus, buttons, forms, tables ... visually consistent" + Q0 ANSWER (free choice, consistent):
// the other filtered admin lists (bookings, analytics, reports, audit log) offer "Clear filters" back to the unfiltered list
test("Clear filters links back to the unfiltered providers list", () => {
  show({ filters: { type: "hotel", page: 2, search: "nile", active: "true", hasModerator: "false" } });

  expect(screen.getByRole("link", { name: "Clear filters" }).getAttribute("href")).toBe("/admin/providers");
});
