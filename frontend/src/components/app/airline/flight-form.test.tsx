// FlightForm (FLT-03 create on P-37, FLT-05 edit on P-38). Faked: fetch (backend), the Next.js router,
// the toast and the browser APIs jsdom lacks. The clock is fixed to 29 Nov 2026, 22:30 UTC.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("sonner", () => ({ toast }));

import { FlightForm, type FlightFormAirport } from "./flight-form";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-29T22:30:00.000Z"));
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// source: Mock Data Airports.csv (official ids and time zones)
const AIRPORTS: FlightFormAirport[] = [
  { iataCode: "CAI", name: "Cairo International Airport", cityId: "cairo", cityName: "Cairo", countryCode: "EG", timeZone: "Africa/Cairo" },
  { iataCode: "DXB", name: "Dubai International Airport", cityId: "dubai", cityName: "Dubai", countryCode: "AE", timeZone: "Asia/Dubai" },
  { iataCode: "JFK", name: "John F. Kennedy International Airport", cityId: "new-york", cityName: "New York", countryCode: "US", timeZone: "America/New_York" },
];
const INITIAL = {
  departureAirport: "CAI",
  arrivalAirport: "DXB",
  departureLocal: "2027-03-01T14:30",
  arrivalLocal: "2027-03-01T20:05",
};
const FLIGHT = { id: "f1", airlineId: "a1", flightNumber: "MS911", ...INITIAL, status: "scheduled", cabins: [] };

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
function apiError(status: number, message: string, fieldErrors?: { field: string; messages: string[] }[]) {
  return json(status, { statusCode: status, error: "ERROR", message, fieldErrors });
}

async function choose(label: RegExp, option: RegExp) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: label }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
}
async function pickDay(label: RegExp, day: RegExp) {
  const trigger = screen.getByRole("button", { name: label });
  fireEvent.click(trigger);
  // Under load the calendar may not take the first click yet: click until the picker shows a date.
  await waitFor(() => {
    const button = screen.queryByRole("button", { name: day });
    if (button) fireEvent.click(button);
    expect(trigger.textContent).not.toContain("Pick a date");
  });
  await waitFor(() => expect(screen.queryByRole("button", { name: day })).toBeNull());
}
const FROM = /^departure airport/i;
const TO = /^arrival airport/i;
const DEPARTURE = /^departure date and time/i;
const ARRIVAL = /^arrival date and time/i;
const number = () => screen.getByLabelText(/^flight number/i) as HTMLInputElement;
const typeNumber = (value: string) => fireEvent.change(number(), { target: { value } });
const setTime = (index: 0 | 1, value: string) =>
  fireEvent.change(screen.getAllByLabelText("Time")[index], { target: { value } });
const createButton = () => screen.getByRole("button", { name: "Create flight" }) as HTMLButtonElement;
const saveButton = () => screen.getByRole("button", { name: "Save flight changes" }) as HTMLButtonElement;
const sent = (call = 0) => JSON.parse(fetchMock.mock.calls[call][1].body as string);

/** Fills the create form with a valid flight: DA900, CAI -> DXB, 30 Nov 2026 14:30 -> 20:05. */
async function fillCreate() {
  typeNumber("DA900");
  await choose(FROM, /CAI/);
  await choose(TO, /DXB/);
  await pickDay(DEPARTURE, /November 30th, 2026/);
  setTime(0, "14:30");
  await pickDay(ARRIVAL, /November 30th, 2026/);
  setTime(1, "20:05");
}
async function submitCreate(response: Response) {
  fetchMock.mockResolvedValue(response);
  render(<FlightForm mode="create" airports={AIRPORTS} />);
  await fillCreate();
  fireEvent.click(createButton());
}
/** Submits the form itself: the button's disabled state cannot hide a missing guard. */
const submitForm = () => fireEvent.submit(document.querySelector("form")!);

/** The messages linked to a control for screen readers (its error and hint). */
function messagesOf(control: HTMLElement): string[] {
  const ids = control.getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids.map((id) => document.getElementById(id)!.textContent!);
}

describe("create (FLT-03)", () => {
  // source: openapi POST /api/flights CreateFlightRequest; Excel FLT-03 "entered in each airport's local time"
  test("sends the flight number, both airports and both local times", async () => {
    await submitCreate(json(201, { ...FLIGHT, id: "new1" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/flights");
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(sent()).toEqual({
      flightNumber: "DA900",
      departureAirport: "CAI",
      arrivalAirport: "DXB",
      departureLocal: "2026-11-30T14:30",
      arrivalLocal: "2026-11-30T20:05",
    });
  });

  // source: user decision 29 Nov "after a successful create -> toast, then go to the manage page /airline/flights/{new id}"
  test("after creating, shows a toast and opens the new flight's page", async () => {
    await submitCreate(json(201, { ...FLIGHT, id: "new1" }));
    await waitFor(() => expect(router.push.mock.calls).toEqual([["/airline/flights/new1"]]));
    expect(toast.success.mock.calls).toEqual([["Flight created."]]);
  });

  // source: user decision 29 Nov "cannot double create"
  test("a second submit while the first is on its way sends nothing", async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    await fillCreate();
    submitForm();
    submitForm();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // source: user decision 29 Nov "cannot double create" (the form is still on screen while the next page loads)
  test("submitting again after the flight was created sends nothing", async () => {
    await submitCreate(json(201, { ...FLIGHT, id: "new1" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    await new Promise((done) => setTimeout(done, 20));
    submitForm();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(createButton().disabled).toBe(true);
  });

  // source: Excel GEN-16 "recovery options": after a failed request the moderator can try again
  test("after a failed request the form can be sent again", async () => {
    await submitCreate(apiError(500, "Internal server error"));
    await screen.findByRole("alert");
    fetchMock.mockResolvedValue(json(201, { ...FLIGHT, id: "new2" }));
    fireEvent.click(createButton());
    await waitFor(() => expect(router.push.mock.calls).toEqual([["/airline/flights/new2"]]));
  });

  // source: backend CreateFlightDto @Transform trim + toUpperCase, /^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/
  test.each([
    ["ms911", "MS911"],
    [" MS911 ", "MS911"],
    ["U28", "U28"],
    ["abc1234d", "ABC1234D"],
  ])("accepts the flight number %j like the backend and sends %j", async (typed, expected) => {
    fetchMock.mockResolvedValue(json(201, { ...FLIGHT, id: "new1" }));
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    await fillCreate();
    typeNumber(typed);
    fireEvent.click(createButton());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sent().flightNumber).toBe(expected);
  });

  // source: backend CreateFlightDto /^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/ "flightNumber must look like MS911"
  test.each(["M1", "MSABC", "MS 911", "MS911AB", "MS-911", "ABC12345D"])(
    "refuses the flight number %j without calling the backend",
    async (typed) => {
      render(<FlightForm mode="create" airports={AIRPORTS} />);
      await fillCreate();
      typeNumber(typed);
      fireEvent.click(createButton());
      expect(messagesOf(number())).toContain("The flight number must look like MS911.");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  // source: backend CreateFlightDto trims first, so spaces around an 8 character number are valid
  test("the flight number field does not cut off what is typed or pasted", () => {
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    expect(number().hasAttribute("maxlength")).toBe(false);
  });

  // source: user decision 29 Nov "user words ... hint 'For example MS911.'"
  test("the flight number hint is in the moderator's words", () => {
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    expect(messagesOf(number())).toEqual(["For example MS911."]);
  });

  // source: Excel GEN-02 "field-level validation messages on all forms"
  test("an empty form shows one message per field and calls nothing", () => {
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    typeNumber("   ");
    fireEvent.click(createButton());
    expect(messagesOf(number())).toContain("Enter a flight number.");
    expect(messagesOf(screen.getByRole("combobox", { name: FROM }))).toEqual(["Choose a departure airport."]);
    expect(messagesOf(screen.getByRole("combobox", { name: TO }))).toEqual(["Choose an arrival airport."]);
    expect(messagesOf(screen.getByRole("button", { name: DEPARTURE }))).toEqual(["Choose the local departure date and time."]);
    expect(messagesOf(screen.getByRole("button", { name: ARRIVAL }))).toEqual(["Choose the local arrival date and time."]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // source: Excel GEN-02; FormErrorSummary "takes focus so keyboard and screen-reader users hear what to fix"
  test("a refused form moves focus to the error summary", () => {
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    fireEvent.click(createButton());
    expect(document.activeElement).toBe(screen.getByRole("alert"));
  });

  // source: Excel GEN-16 "prevent common input errors": correcting one field must not take the cursor away
  test("typing in a field after a refused form keeps the focus in that field", () => {
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    fireEvent.click(createButton());
    number().focus();
    typeNumber("M");
    expect(document.activeElement).toBe(number());
  });

  // source: Excel GEN-02 (the other fields still show what is missing)
  test("correcting one field removes its message and keeps the messages of the others", () => {
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    fireEvent.click(createButton());
    typeNumber("MS911");
    expect(messagesOf(number())).not.toContain("Enter a flight number.");
    expect(messagesOf(screen.getByRole("combobox", { name: FROM }))).toEqual(["Choose a departure airport."]);
  });

  // source: Excel FLT-03 "shall reject identical airports"
  test("the arrival list does not offer the departure airport", async () => {
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    await choose(FROM, /CAI/);
    fireEvent.keyDown(screen.getByRole("combobox", { name: TO }), { key: "Enter" });
    const list = await screen.findByRole("listbox");
    expect(within(list).getAllByRole("option").map((option) => option.textContent!.slice(0, 3))).toEqual(["DXB", "JFK"]);
  });

  // source: Excel FLT-03 "shall reject identical airports"
  test("choosing the arrival airport as departure empties the arrival airport", async () => {
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    await choose(TO, /DXB/);
    await choose(FROM, /DXB/);
    expect(screen.getByRole("combobox", { name: TO }).textContent).toBe("Choose an airport");
  });

  // source: Excel FLT-02 (IATA code, name, city, country)
  test("an airport is offered with its code, name, city and country", async () => {
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    fireEvent.keyDown(screen.getByRole("combobox", { name: FROM }), { key: "Enter" });
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "CAI · Cairo International Airport — Cairo, EG",
      "DXB · Dubai International Airport — Dubai, AE",
      "JFK · John F. Kennedy International Airport — New York, US",
    ]);
  });

  // source: Excel GEN-06 "flight times in each airport's local time zone"; user decision 29 Nov (shown once)
  test("the airport's local time zone is shown once per time field", async () => {
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    await choose(FROM, /CAI/);
    await choose(TO, /JFK/);
    expect(screen.getAllByText(/Local time at/).map((line) => line.textContent)).toEqual([
      "Local time at CAI (Africa/Cairo)",
      "Local time at JFK (America/New_York)",
    ]);
  });

  // source: Excel FLT-03 "a departure in the past"; at 22:30 UTC it is already 30 Nov in Cairo
  test("days before today at the departure airport cannot be picked", async () => {
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    await choose(FROM, /CAI/);
    fireEvent.click(screen.getByRole("button", { name: DEPARTURE }));
    expect((await screen.findByRole("button", { name: /November 29th, 2026/ })).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: /November 30th, 2026/ }).hasAttribute("disabled")).toBe(false);
  });

  // source: Excel FLT-03 "compared in UTC": at 22:30 UTC it is still 29 Nov in New York
  test("today at the departure airport can be picked even when it is already tomorrow elsewhere", async () => {
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    await choose(FROM, /JFK/);
    fireEvent.click(screen.getByRole("button", { name: DEPARTURE }));
    expect((await screen.findByRole("button", { name: /November 29th, 2026/ })).hasAttribute("disabled")).toBe(false);
  });

  // source: Excel FLT-03 "an arrival not after departure (compared in UTC)": the backend compares
  test("an arrival that looks earlier in local time is sent to the backend", async () => {
    fetchMock.mockResolvedValue(json(201, { ...FLIGHT, id: "new1" }));
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    await fillCreate();
    setTime(1, "09:00");
    fireEvent.click(createButton());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sent().departureLocal).toBe("2026-11-30T14:30");
    expect(sent().arrivalLocal).toBe("2026-11-30T09:00");
  });

  const DUPLICATE = "The airline already has this flight number on that departure date.";
  // source: backend FlightsService.create 409; user decision 29 Nov (under the flight number, as room-form)
  test("a duplicate flight number shows the backend message under the flight number", async () => {
    await submitCreate(apiError(409, DUPLICATE));
    await waitFor(() => expect(messagesOf(number())).toContain(DUPLICATE));
    expect(router.push).not.toHaveBeenCalled();
    expect(number().value).toBe("DA900");
  });

  // source: backend FlightsService.create / localToUtc messages; Excel GEN-02 (field-level messages)
  test.each([
    ["The departure must be in the future.", DEPARTURE],
    ['departureLocal "2026-11-30T14:30" is not a valid local time in Africa/Cairo.', DEPARTURE],
    ["The arrival must be after the departure (compared in UTC).", ARRIVAL],
    ['arrivalLocal "2026-11-30T20:05" is not a valid local time in Asia/Dubai.', ARRIVAL],
  ])("the 400 %j is shown under its time field", async (message, label) => {
    await submitCreate(apiError(400, message));
    await waitFor(() => expect(messagesOf(screen.getByRole("button", { name: label }))).toEqual([message]));
    const other = label === DEPARTURE ? ARRIVAL : DEPARTURE;
    expect(messagesOf(screen.getByRole("button", { name: other }))).toEqual([]);
  });

  // source: backend messages that name no single field are shown on the form
  test.each([
    [400, "The departure and arrival airports must be different."],
    [400, 'Airport "DXB" is not in the airport list.'],
    [403, "This airline is deactivated."],
  ])("the %i %j is shown in the error summary", async (status, message) => {
    await submitCreate(apiError(status, message));
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(router.push).not.toHaveBeenCalled();
  });

  // source: openapi Error.fieldErrors; Excel GEN-02
  test("the backend's field errors are shown under their fields", async () => {
    await submitCreate(apiError(400, "Validation failed", [{ field: "flightNumber", messages: ["flightNumber must look like MS911"] }]));
    await waitFor(() => expect(messagesOf(number())).toContain("flightNumber must look like MS911"));
    expect(screen.getByRole("alert").textContent).toContain("Validation failed");
  });

  // source: Excel GEN-16 "understandable error messages and recovery options"; Excel GEN-17
  // REPLACED (F-fe-airline-4, Q0/GEN-17 one rule for the airline forms): a network failure is a toast, as on the
  // profile and cancellation forms; the typed values stay.
  test("a network failure shows a toast and keeps what was typed", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    await fillCreate();
    fireEvent.click(createButton());
    await waitFor(() =>
      expect(toast.error.mock.calls).toEqual([
        ["We couldn't reach the service to save the flight. Check your connection and try again."],
      ]),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(number().value).toBe("DA900");
    expect(router.push).not.toHaveBeenCalled();
    await waitFor(() => expect(createButton().disabled).toBe(false));
  });

  // source: Excel GEN-02; FormErrorSummary links each message to its field
  test("the summary link of an airport moves focus to that airport list", () => {
    render(<FlightForm mode="create" airports={AIRPORTS} />);
    fireEvent.click(createButton());
    fireEvent.click(screen.getByRole("link", { name: "Arrival airport" }));
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: TO }));
  });
});

describe("edit (FLT-05)", () => {
  function renderEdit({ locked = false, initial = INITIAL, airports = AIRPORTS } = {}) {
    return render(<FlightForm mode="edit" flightId="f1" airports={airports} initial={initial} airportsLocked={locked} />);
  }

  // source: openapi PATCH /api/flights/{id} "Send only the fields to change"
  test("only the changed time is sent", async () => {
    fetchMock.mockResolvedValue(json(200, { ...FLIGHT, departureLocal: "2027-03-01T15:00" }));
    renderEdit();
    setTime(0, "15:00");
    fireEvent.click(saveButton());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/flights/f1");
    expect(fetchMock.mock.calls[0][1].method).toBe("PATCH");
    expect(sent()).toEqual({ departureLocal: "2027-03-01T15:00" });
  });

  // source: openapi PATCH /api/flights/{id} "Send only the fields to change"
  test("only the changed airport is sent", async () => {
    fetchMock.mockResolvedValue(json(200, { ...FLIGHT, arrivalAirport: "JFK" }));
    renderEdit();
    await choose(TO, /JFK/);
    fireEvent.click(saveButton());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual({ arrivalAirport: "JFK" });
  });

  // source: user decision 29 Nov "edit mode must not navigate away"
  test("after saving, the page is refreshed and not left", async () => {
    fetchMock.mockResolvedValue(json(200, { ...FLIGHT, departureLocal: "2027-03-01T15:00" }));
    renderEdit();
    setTime(0, "15:00");
    fireEvent.click(saveButton());
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(toast.success.mock.calls).toEqual([["Flight updated."]]);
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  // source: user decision 29 Nov "after save the dirty state stays right with router.refresh"; Khaled decision 2026-12-04 (best practice: always-enabled submit; F-fe-airline-4, GEN-17)
  // REPLACED: Save stays enabled after a save; nothing is left to discard.
  test("after saving there is nothing left to discard and Save stays enabled", async () => {
    fetchMock.mockResolvedValue(json(200, { ...FLIGHT, departureLocal: "2027-03-01T15:00" }));
    renderEdit();
    setTime(0, "15:00");
    fireEvent.click(saveButton());
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(saveButton().getAttribute("aria-busy")).toBeNull());
    expect(saveButton().disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Discard changes" }).hasAttribute("disabled")).toBe(true);
  });

  // source: openapi PATCH "Send only the fields to change": the second save does not repeat the first
  test("a second change sends only that change", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ...FLIGHT, departureLocal: "2027-03-01T15:00" }));
    renderEdit();
    setTime(0, "15:00");
    fireEvent.click(saveButton());
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(saveButton().getAttribute("aria-busy")).toBeNull());
    fetchMock.mockResolvedValueOnce(json(200, { ...FLIGHT, departureLocal: "2027-03-01T15:00", arrivalLocal: "2027-03-01T21:00" }));
    setTime(1, "21:00");
    fireEvent.click(saveButton());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(sent(1)).toEqual({ arrivalLocal: "2027-03-01T21:00" });
  });

  // source: Khaled decision 2026-12-04 (best practice: always-enabled submit; F-fe-airline-4, GEN-17); openapi PATCH /api/flights/{id} (an empty change is refused: "Send at least one field to
  // change ..."): Save gives feedback instead of doing nothing
  // REPLACED: an unchanged form used to have a disabled Save and send nothing.
  test("saving an unchanged form shows the backend's answer", async () => {
    const message = "Send at least one field to change (departureAirport, arrivalAirport, departureLocal or arrivalLocal).";
    fetchMock.mockResolvedValue(apiError(400, message));
    renderEdit();
    expect(saveButton().disabled).toBe(false);
    submitForm();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual({});
    expect((await screen.findByRole("alert")).textContent).toContain(message);
  });

  // source: Excel GEN-16; same guard as create
  test("a second submit while saving sends nothing", () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    renderEdit();
    setTime(0, "15:00");
    submitForm();
    submitForm();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // source: Excel FLT-05 "Airports cannot be changed once the flight has any booking"
  test("with bookings both airports are locked and the times are not", () => {
    renderEdit({ locked: true });
    for (const label of [FROM, TO]) {
      const list = screen.getByRole("combobox", { name: label }) as HTMLButtonElement;
      expect(list.disabled).toBe(true);
      expect(messagesOf(list)).toEqual(["Airport changes are locked because this flight has bookings."]);
    }
    expect((screen.getByRole("button", { name: DEPARTURE }) as HTMLButtonElement).disabled).toBe(false);
  });

  // source: Excel FLT-05 (without bookings the airports can change)
  test("without bookings the airports can be chosen", () => {
    renderEdit();
    expect((screen.getByRole("combobox", { name: FROM }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("combobox", { name: TO }) as HTMLButtonElement).disabled).toBe(false);
  });

  // source: Excel FLT-05 (the flight number is not among the editable fields)
  test("the flight number is not an input", () => {
    renderEdit();
    expect(screen.queryByLabelText(/^flight number/i)).toBeNull();
  });

  // source: backend FlightsService.update 409 (a booking arrived meanwhile)
  test("the airports-locked 409 shows the backend message and no field message", async () => {
    const message = "The airports cannot change because the flight has bookings.";
    fetchMock.mockResolvedValue(apiError(409, message));
    renderEdit();
    await choose(TO, /JFK/);
    fireEvent.click(saveButton());
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  // source: backend FlightsService.update 400; Excel GEN-02
  test("a past departure is shown under the departure", async () => {
    fetchMock.mockResolvedValue(apiError(400, "The departure must be in the future."));
    renderEdit();
    setTime(0, "15:00");
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(messagesOf(screen.getByRole("button", { name: DEPARTURE }))).toEqual(["The departure must be in the future."]),
    );
  });

  // source: Excel GEN-06 (local times need the airport's zone); user decision 29 Nov "airport in edit mode missing"
  test("a flight whose airport is missing from the list shows an error instead of the form", () => {
    renderEdit({ airports: AIRPORTS.filter((airport) => airport.iataCode !== "DXB") });
    expect(screen.queryByRole("button", { name: "Save flight changes" })).toBeNull();
    expect(screen.queryByText(/airport is missing from the current airport list/)).not.toBeNull();
  });

  // source: Excel FLT-05 (airports can change), FLT-03 (identical airports): the form stays usable
  test("choosing the arrival airport as departure while editing keeps the form and asks for an arrival", async () => {
    renderEdit();
    await choose(FROM, /DXB/);
    expect(screen.queryByText(/airport is missing from the current airport list/)).toBeNull();
    fireEvent.click(saveButton());
    expect(messagesOf(screen.getByRole("combobox", { name: TO }))).toEqual(["Choose an arrival airport."]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  const discardButton = () => screen.getByRole("button", { name: "Discard changes" }) as HTMLButtonElement;
  const times = () => screen.getAllByLabelText("Time").map((input) => (input as HTMLInputElement).value);

  // source: Excel GEN-14 "cancel actions where applicable without losing unrelated data"; lead note (P-38 "Discard changes")
  test("with nothing changed there is nothing to discard", () => {
    renderEdit();
    expect(discardButton().disabled).toBe(true);
  });

  // source: Excel GEN-14 (cancel an edit): the saved flight comes back, the errors go, nothing is sent
  test("discarding restores the saved airports and times and removes the messages", async () => {
    renderEdit();
    await choose(FROM, /DXB/);
    setTime(1, "21:00");
    fireEvent.click(saveButton());
    expect(screen.queryByRole("alert")).not.toBeNull();
    fireEvent.click(discardButton());
    expect(screen.getByRole("combobox", { name: FROM }).textContent).toContain("CAI");
    expect(screen.getByRole("combobox", { name: TO }).textContent).toContain("DXB");
    expect(times()).toEqual(["14:30", "20:05"]);
    expect(screen.queryByRole("alert")).toBeNull();
    // REPLACED (Khaled decision 2026-12-04 (best practice: always-enabled submit; F-fe-airline-4, GEN-17)): Save stays enabled; nothing is left to discard.
    expect(saveButton().disabled).toBe(false);
    expect(discardButton().disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // source: Excel GEN-14 - after a save, discard goes back to what was saved last
  test("discarding after a save goes back to the last saved times", async () => {
    fetchMock.mockResolvedValue(json(200, { ...FLIGHT, departureLocal: "2027-03-01T15:00" }));
    renderEdit();
    setTime(0, "15:00");
    fireEvent.click(saveButton());
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(saveButton().getAttribute("aria-busy")).toBeNull());
    setTime(1, "21:00");
    fireEvent.click(discardButton());
    expect(times()).toEqual(["15:00", "20:05"]);
  });

  // source: Excel GEN-16 (no double actions while saving): the edit on its way cannot be discarded
  test("the changes cannot be discarded while they are being saved", () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    renderEdit();
    setTime(0, "15:00");
    fireEvent.click(saveButton());
    expect(discardButton().disabled).toBe(true);
  });
});
