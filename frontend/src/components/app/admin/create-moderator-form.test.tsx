// P-49 Create moderator form (ACC-13): role, exactly one airline or hotel from GET /api/admin/providers,
// POST /api/admin/moderators and its errors. Only fetch, the router and the toast are faked.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const refresh = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push, replace: vi.fn() }) }));

import { CreateModeratorForm } from "./create-moderator-form";

beforeAll(() => {
  // Radix Select needs these in jsdom (same as accounts-table.test.tsx)
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  toast.success.mockReset();
  toast.error.mockReset();
  refresh.mockReset();
  push.mockReset();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// openapi ProviderListItem: id, type, name, code (airlines) / cityId + countryCode (hotels), active, moderators, createdAt
const airline = (id: string, name: string, code: string) => ({
  id, type: "airline", name, code, logoUrl: null, active: true, moderators: [], createdAt: "2026-11-01T10:00:00.000Z",
});
const hotel = (id: string, name: string) => ({
  id, type: "hotel", name, cityId: "cairo", countryCode: "EG", photoUrl: null, active: true, moderators: [], createdAt: "2026-11-01T10:00:00.000Z",
});
// openapi PaginatedList: items, page, pageSize (10, GEN-05), total, totalPages
const providerPage = (items: unknown[], page: number, totalPages: number) =>
  json(200, { items, page, pageSize: 10, total: items.length, totalPages });

// source: Mock Data UPDATED.xlsx, Countries.csv (EG Egypt) and Cities.csv (cairo Cairo), as loaded by the page
// from GET /api/countries and GET /api/cities
const COUNTRY_NAMES = { EG: "Egypt" };
const CITY_NAMES = { cairo: "Cairo" };

// openapi CreateModeratorRequest examples (name "Omar Fathy", email, temporaryPassword "Temp2026x")
const VALID = { name: "Omar Fathy", email: "omar.moderator@example.com", temporaryPassword: "Temp2026x" };

type Answer = (url: string, init?: RequestInit) => Response | Promise<Response>;
/** Fakes fetch: provider lists come from `providers`, the POST from `create`. */
function stubFetch({ providers, create }: { providers: Answer; create?: Answer }) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.startsWith("/api/admin/providers")) return Promise.resolve(providers(url, init));
    if (url === "/api/admin/moderators") return Promise.resolve(create!(url, init));
    throw new Error(`unexpected ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const providerCalls = (fetchMock: ReturnType<typeof stubFetch>) =>
  fetchMock.mock.calls.map(([url]) => url).filter((url) => url.startsWith("/api/admin/providers"));
const postCalls = (fetchMock: ReturnType<typeof stubFetch>) =>
  fetchMock.mock.calls.filter(([url]) => url === "/api/admin/moderators");

async function choose(combobox: string, option: string | RegExp) {
  // a provider select is disabled until its list has loaded
  await waitFor(() => expect(screen.getByRole("combobox", { name: combobox }).hasAttribute("disabled")).toBe(false));
  fireEvent.keyDown(screen.getByRole("combobox", { name: combobox }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

function typeDetails(values = VALID) {
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: values.name } });
  fireEvent.change(screen.getByRole("textbox", { name: "Email" }), { target: { value: values.email } });
  fireEvent.change(screen.getByLabelText(/^Temporary password/), { target: { value: values.temporaryPassword } });
}

/** Fills every field with VALID, an airline moderator for Nile Air, and submits. */
async function fillAndSubmit() {
  render(<CreateModeratorForm countryNames={COUNTRY_NAMES} cityNames={CITY_NAMES} />);
  typeDetails();
  await choose("Role", "Airline moderator");
  await choose("Airline", /Nile Air/);
  fireEvent.click(screen.getByRole("button", { name: "Create moderator" }));
}

const oneAirline = () => providerPage([airline("665f1c2a9b1e8a0012345678", "Nile Air", "NA")], 1, 1);

// source: Excel GEN-02 (field-level messages on all forms) and GEN-15 (understandable labels):
// each select is reachable by its visible label, like the text inputs
test("the role and provider selects are named by their labels", async () => {
  stubFetch({ providers: oneAirline });
  render(<CreateModeratorForm countryNames={COUNTRY_NAMES} cityNames={CITY_NAMES} />);

  expect(screen.getByRole("combobox", { name: "Role" })).toBeTruthy();
  await choose("Role", "Airline moderator");
  expect(await screen.findByRole("combobox", { name: "Airline" })).toBeTruthy();
});

// source: Excel ACC-13 "hotel or airline moderator account (name, email, role)";
// openapi CreateModeratorRequest.role enum [airline_moderator, hotel_moderator]
test("the role offers exactly an airline moderator and a hotel moderator", async () => {
  stubFetch({ providers: oneAirline });
  render(<CreateModeratorForm countryNames={COUNTRY_NAMES} cityNames={CITY_NAMES} />);

  fireEvent.keyDown(screen.getByRole("combobox", { name: "Role" }), { key: "Enter" });
  const options = (await screen.findAllByRole("option")).map((option) => option.textContent);
  expect(options).toEqual(["Airline moderator", "Hotel moderator"]);
});

// source: Excel ACC-13 "linked to exactly one hotel or airline"; Excel GEN-05 (page size 10);
// openapi GET /api/admin/providers (type required: airline | hotel, page param)
test("an airline moderator picks from the airlines of every page of the provider list", async () => {
  const fetchMock = stubFetch({
    providers: (url) => {
      const page = Number(new URL(url, "http://x").searchParams.get("page"));
      return page === 1
        ? providerPage([airline("a1", "Nile Air", "NA"), airline("a2", "Sky Egypt", "SE")], 1, 2)
        : providerPage([airline("a3", "Delta Nile", "DN")], 2, 2);
    },
  });
  render(<CreateModeratorForm countryNames={COUNTRY_NAMES} cityNames={CITY_NAMES} />);
  await choose("Role", "Airline moderator");

  await waitFor(() => expect(providerCalls(fetchMock)).toHaveLength(2));
  const urls = providerCalls(fetchMock).map((url) => new URL(url, "http://x"));
  expect(urls.map((url) => url.pathname)).toEqual(["/api/admin/providers", "/api/admin/providers"]);
  expect(urls.map((url) => url.searchParams.get("type"))).toEqual(["airline", "airline"]);
  expect(urls.map((url) => url.searchParams.get("page"))).toEqual(["1", "2"]);

  await waitFor(() => expect(screen.getByRole("combobox", { name: "Airline" }).hasAttribute("disabled")).toBe(false));
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Airline" }), { key: "Enter" });
  const options = (await screen.findAllByRole("option")).map((option) => option.textContent);
  expect(options).toHaveLength(3);
  expect(options.map((text) => text!.split(" (")[0])).toEqual(["Nile Air", "Sky Egypt", "Delta Nile"]);
});

// source: Excel ACC-13 (hotel moderator linked to exactly one hotel); openapi GET /api/admin/providers type=hotel
test("a hotel moderator picks from the hotels, and switching the role clears the chosen provider", async () => {
  const fetchMock = stubFetch({
    providers: (url) =>
      new URL(url, "http://x").searchParams.get("type") === "hotel"
        ? providerPage([hotel("h1", "Nile View Hotel")], 1, 1)
        : oneAirline(),
  });
  render(<CreateModeratorForm countryNames={COUNTRY_NAMES} cityNames={CITY_NAMES} />);
  typeDetails();
  await choose("Role", "Airline moderator");
  await choose("Airline", /Nile Air/);

  await choose("Role", "Hotel moderator");
  await waitFor(() => expect(providerCalls(fetchMock).some((url) => url.includes("type=hotel"))).toBe(true));
  const hotelSelect = await screen.findByRole("combobox", { name: "Hotel" });
  // the airline chosen before is not kept for a hotel moderator (exactly one provider of the role's type)
  expect(hotelSelect.textContent).not.toContain("Nile Air");
  await waitFor(() => expect(hotelSelect.hasAttribute("disabled")).toBe(false));
  // no hotel chosen yet, so the form cannot be sent with the old airline id
  expect(screen.getByRole("button", { name: "Create moderator" }).hasAttribute("disabled")).toBe(true);
  fireEvent.keyDown(hotelSelect, { key: "Enter" });
  const options = (await screen.findAllByRole("option")).map((option) => option.textContent!.split(" (")[0]);
  expect(options).toEqual(["Nile View Hotel"]);
});

// source: Khaled decision 1 Dec 2026 - hotel options show the full city and country names, e.g.
// "Nile View (Cairo, Egypt)", not the raw ids (same rule as the team leader's 24 Nov favourites decision)
test("a hotel option shows the hotel with its full city and country names", async () => {
  stubFetch({ providers: () => providerPage([hotel("h1", "Nile View")], 1, 1) });
  render(<CreateModeratorForm countryNames={COUNTRY_NAMES} cityNames={CITY_NAMES} />);
  await choose("Role", "Hotel moderator");
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Hotel" }).hasAttribute("disabled")).toBe(false));
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Hotel" }), { key: "Enter" });
  const options = (await screen.findAllByRole("option")).map((option) => option.textContent);
  expect(options).toEqual(["Nile View (Cairo, Egypt)"]);
});

// source: Khaled decision 1 Dec 2026 - a name missing from the lists falls back to the raw id, as the
// favourites list does (team leader 24 Nov)
test("a hotel whose city or country name is unknown shows the raw ids", async () => {
  stubFetch({ providers: () => providerPage([hotel("h1", "Nile View")], 1, 1) });
  render(<CreateModeratorForm countryNames={{}} cityNames={{}} />);
  await choose("Role", "Hotel moderator");
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Hotel" }).hasAttribute("disabled")).toBe(false));
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Hotel" }), { key: "Enter" });
  const options = (await screen.findAllByRole("option")).map((option) => option.textContent);
  expect(options).toEqual(["Nile View (cairo, EG)"]);
});

// source: Khaled decision 1 Dec 2026 - after a successful create (toast) the admin goes to /admin/accounts
test("after a successful create the admin is taken to /admin/accounts", async () => {
  stubFetch({
    providers: oneAirline,
    create: () => json(201, { id: "u9", name: VALID.name, email: VALID.email, role: "airline_moderator", status: "active" }),
  });
  await fillAndSubmit();

  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  expect(push.mock.calls).toEqual([["/admin/accounts"]]);
});

// source: Excel ACC-13 (name, email, role, exactly one provider, temporary password set by the admin);
// openapi POST /api/admin/moderators CreateModeratorRequest {name, email, role, providerId, temporaryPassword}, 201
test("submitting sends the moderator to POST /api/admin/moderators and confirms success", async () => {
  const fetchMock = stubFetch({
    providers: oneAirline,
    create: () => json(201, { id: "u9", name: VALID.name, email: VALID.email, role: "airline_moderator", status: "active" }),
  });
  await fillAndSubmit();

  await waitFor(() => expect(postCalls(fetchMock)).toHaveLength(1));
  const [, init] = postCalls(fetchMock)[0];
  expect(init?.method).toBe("POST");
  expect(JSON.parse(String(init?.body))).toEqual({
    name: "Omar Fathy",
    email: "omar.moderator@example.com",
    role: "airline_moderator",
    providerId: "665f1c2a9b1e8a0012345678",
    temporaryPassword: "Temp2026x",
  });
  // source: Excel GEN-16 (clear feedback for success)
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
});

// source: openapi POST /api/admin/moderators 409 "The email is already registered."; Excel GEN-02 (field-level
// messages) and GEN-16 (recovery options): the message is on the email field and nothing typed is lost
test("a 409 shows the backend message on the email field and keeps every entered value", async () => {
  stubFetch({
    providers: oneAirline,
    create: () => json(409, { statusCode: 409, error: "CONFLICT", message: "The email is already registered.", path: "/api/admin/moderators" }),
  });
  await fillAndSubmit();

  const email = screen.getByRole("textbox", { name: "Email" });
  await waitFor(() => expect(email.getAttribute("aria-invalid")).toBe("true"));
  const describedBy = email.getAttribute("aria-describedby")!.split(" ");
  expect(describedBy.map((id) => document.getElementById(id)?.textContent)).toContain("The email is already registered.");
  expect((email as HTMLInputElement).value).toBe("omar.moderator@example.com");
  expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Omar Fathy");
  expect((screen.getByLabelText(/^Temporary password/) as HTMLInputElement).value).toBe("Temp2026x");
  expect(screen.getByRole("combobox", { name: "Airline" }).textContent).toContain("Nile Air");
  expect(toast.success).not.toHaveBeenCalled();
});

// source: openapi POST /api/admin/moderators 404 "The airline or hotel does not exist."; Excel GEN-02, GEN-16
test("a 404 shows the backend message on the provider field and keeps every entered value", async () => {
  stubFetch({
    providers: oneAirline,
    create: () => json(404, { statusCode: 404, error: "NOT_FOUND", message: "The airline or hotel does not exist.", path: "/api/admin/moderators" }),
  });
  await fillAndSubmit();

  const provider = screen.getByRole("combobox", { name: "Airline" });
  await waitFor(() => expect(provider.getAttribute("aria-invalid")).toBe("true"));
  const describedBy = provider.getAttribute("aria-describedby")!.split(" ");
  expect(describedBy.map((id) => document.getElementById(id)?.textContent)).toContain("The airline or hotel does not exist.");
  expect((screen.getByRole("textbox", { name: "Email" }) as HTMLInputElement).value).toBe("omar.moderator@example.com");
  expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Omar Fathy");
  expect(toast.success).not.toHaveBeenCalled();
});

// source: openapi POST /api/admin/moderators 400 ValidationError (Error.fieldErrors [{field, messages}]); Excel GEN-02
test("a 400 shows each field error under its own field", async () => {
  stubFetch({
    providers: oneAirline,
    create: () =>
      json(400, {
        statusCode: 400,
        error: "BAD_REQUEST",
        message: "Validation failed",
        fieldErrors: [{ field: "name", messages: ["Name is required"] }],
      }),
  });
  await fillAndSubmit();

  const name = screen.getByRole("textbox", { name: "Name" });
  await waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
  const describedBy = name.getAttribute("aria-describedby")!.split(" ");
  expect(describedBy.map((id) => document.getElementById(id)?.textContent)).toContain("Name is required");
});

// source: Excel GEN-16 (understandable error messages and recovery options): a failed connection is reported
// and the entered values stay so the admin can try again
test("when the backend cannot be reached, an error is shown and the entered values stay", async () => {
  stubFetch({ providers: oneAirline, create: () => Promise.reject(new TypeError("Failed to fetch")) });
  await fillAndSubmit();

  await waitFor(() => expect(screen.getAllByRole("alert").length).toBeGreaterThan(0));
  expect(screen.getAllByRole("alert").some((alert) => (alert.textContent ?? "").trim().length > 0)).toBe(true);
  expect((screen.getByRole("textbox", { name: "Email" }) as HTMLInputElement).value).toBe("omar.moderator@example.com");
  expect(screen.getByRole("button", { name: "Create moderator" }).hasAttribute("disabled")).toBe(false);
  expect(toast.success).not.toHaveBeenCalled();
});

// source: Excel GEN-04 (friendly empty state when a list has no results); ACC-13 (exactly one provider needed)
test("without airlines an empty state is shown and the form cannot be sent", async () => {
  const fetchMock = stubFetch({ providers: () => providerPage([], 1, 0) });
  render(<CreateModeratorForm countryNames={COUNTRY_NAMES} cityNames={CITY_NAMES} />);
  typeDetails();
  await choose("Role", "Airline moderator");

  expect(await screen.findByRole("heading", { name: /no airlines/i })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Create moderator" }).hasAttribute("disabled")).toBe(true);
  expect(postCalls(fetchMock)).toHaveLength(0);
});

// source: Excel GEN-16 (loading and error states, recovery options) for the provider list
test("a failed provider list shows an error, and Try again reloads it without sending the form", async () => {
  let answers = 0;
  const fetchMock = stubFetch({
    providers: () => (answers++ === 0 ? json(500, { statusCode: 500, error: "INTERNAL", message: "Server error" }) : oneAirline()),
    create: () => json(201, {}),
  });
  render(<CreateModeratorForm countryNames={COUNTRY_NAMES} cityNames={CITY_NAMES} />);
  typeDetails();
  await choose("Role", "Airline moderator");

  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));

  await waitFor(() => expect(providerCalls(fetchMock)).toHaveLength(2));
  expect(postCalls(fetchMock)).toHaveLength(0);
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Airline" }).hasAttribute("disabled")).toBe(false));
});

// source: openapi CreateModeratorRequest.name maxLength 100; temporaryPassword minLength 8,
// pattern ^(?=.*[A-Za-z])(?=.*\d).{8,}$ (Excel ACC-01 password rule: 8+ characters, 1 letter, 1 digit)
test("the name stops at 100 characters and the temporary password is required", () => {
  stubFetch({ providers: oneAirline });
  render(<CreateModeratorForm countryNames={COUNTRY_NAMES} cityNames={CITY_NAMES} />);

  expect(screen.getByRole("textbox", { name: "Name" }).getAttribute("maxlength")).toBe("100");
  expect(screen.getByLabelText(/^Temporary password/).hasAttribute("required")).toBe(true);
  expect(screen.getByRole("textbox", { name: "Email" }).getAttribute("type")).toBe("email");
});
