// P-44 bookable and blocked ranges of a room (HTL-04, HTL-05, HTL-06). Only fetch, the router and the toast are faked.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const refresh = vi.hoisted(() => vi.fn());
const nav = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => nav.params,
}));

import { AvailabilityRangesEditor, type RoomWithRanges } from "./availability-ranges-editor";

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn(); // Radix Select; jsdom has none
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2027, 2, 1, 12) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  toast.success.mockReset();
  toast.error.mockReset();
  refresh.mockReset();
  nav.params = new URLSearchParams();
});

const ROOM: RoomWithRanges = {
  id: "r1",
  roomNumber: "101",
  type: "Deluxe double",
  active: true,
  availableRanges: [{ from: "2027-03-01", to: "2027-03-10" }],
  blockedRanges: [{ from: "2027-03-12", to: "2027-03-12" }],
};
const EMPTY = { ...ROOM, availableRanges: [], blockedRanges: [] };
const URL_ = "/api/hotels/h1/rooms/r1/availability";

function setup(room: RoomWithRanges, status = 200, body: unknown = {}) {
  const fetchMock = vi.fn(async (...args: [string, RequestInit]) => {
    void args;
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<AvailabilityRangesEditor hotelId="h1" room={room} />);
  return fetchMock;
}
const sent = (fetchMock: ReturnType<typeof setup>) =>
  fetchMock.mock.calls.map(([url, init]) => [init.method, url, JSON.parse(String(init.body))]);
const section = (title: string) => {
  const el = screen.getByRole("heading", { name: title }).closest("section");
  if (!el) throw new Error(`${title} not found`);
  return within(el);
};

async function chooseAction(option: string) {
  const trigger = screen.getByRole("combobox", { name: /what do you want to do/i });
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
  // The closing list gives the focus back; opening the calendar before that would close it again.
  await waitFor(() => expect(document.activeElement).toBe(trigger));
}
async function pickNights(first: RegExp, last: RegExp) {
  fireEvent.click(screen.getByRole("button", { name: /^nights/i }));
  fireEvent.click(await screen.findByRole("button", { name: first }));
  fireEvent.click(await screen.findByRole("button", { name: last }));
  await waitFor(() => expect(screen.queryByRole("grid")).toBeNull());
}

// source: Excel HTL-04 "date ranges when a room is bookable"; user decision 29 Nov: a real en dash and middle dot
test("a bookable range shows its dates and number of nights, both days included", () => {
  setup(ROOM);
  expect(section("Bookable dates").getByRole("listitem").textContent).toContain(
    "Mon, 1 Mar 2027 – Wed, 10 Mar 2027 · 10 nights",
  );
});

// source: Excel HTL-06 "block date ranges for a room"
test("a one-night blocked range shows one date and 1 night", () => {
  setup(ROOM);
  expect(section("Blocked dates").getByRole("listitem").textContent).toContain("Fri, 12 Mar 2027 · 1 night");
});

// source: Excel HTL-04; PDF endpoint table POST /api/hotels/:id/rooms/:roomId/availability
test("adding bookable dates sends the first and the last night with POST", async () => {
  const fetchMock = setup(EMPTY, 201);
  await pickNights(/March 5th, 2027/, /March 8th, 2027/);
  fireEvent.click(screen.getByRole("button", { name: "Add dates" }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Bookable dates added"));
  expect(sent(fetchMock)).toEqual([["POST", URL_, { from: "2027-03-05", to: "2027-03-08" }]]);
  expect(refresh).toHaveBeenCalledTimes(1);
});

// source: Excel HTL-05 "edit a room's ... availability", HTL-06 "block date ranges"; PDF endpoint table PATCH .../availability
test.each([
  ["Block dates", "Block dates", "block"],
  ["Unblock dates", "Unblock dates", "unblock"],
])("%s sends PATCH with the action", async (option, button, action) => {
  const fetchMock = setup(EMPTY);
  await chooseAction(option);
  await pickNights(/March 5th, 2027/, /March 5th, 2027/);
  fireEvent.click(screen.getByRole("button", { name: button }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  expect(sent(fetchMock)).toEqual([["PATCH", URL_, { action, from: "2027-03-05", to: "2027-03-05" }]]);
});

// source: Excel GEN-03 "ask for confirmation before destructive actions (delete, cancel)"; HTL-05 "availability";
// PDF endpoint table PATCH .../availability. Replaces the "Remove bookable dates" row of the test above, which sent
// the removal without asking (F-fe-hotel-dashboard-4). Dialog texts: same as the list's Remove (not in source, Q0).
test("Remove bookable dates from the form asks first and sends remove only after confirming", async () => {
  const fetchMock = setup(EMPTY);
  await chooseAction("Remove bookable dates");
  await pickNights(/March 5th, 2027/, /March 6th, 2027/);
  fireEvent.click(screen.getByRole("button", { name: "Remove dates" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  expect(dialog.getByRole("heading").textContent).toBe("Remove these bookable dates?");
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Remove dates" }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Bookable dates removed"));
  expect(sent(fetchMock)).toEqual([["PATCH", URL_, { action: "remove", from: "2027-03-05", to: "2027-03-06" }]]);
});

// source: Excel GEN-03 (cancelling the confirmation changes nothing)
test("cancelling the form's removal dialog sends nothing and keeps the chosen dates", async () => {
  const fetchMock = setup(EMPTY);
  await chooseAction("Remove bookable dates");
  await pickNights(/March 5th, 2027/, /March 6th, 2027/);
  fireEvent.click(screen.getByRole("button", { name: "Remove dates" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Keep dates" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: /^nights/i }).textContent).toContain("Fri, 5 Mar 2027 – Sat, 6 Mar 2027");
});

// source: Excel GEN-16 "prevent common input errors"; GEN-02 errors at the field (no dialog without dates)
test("Remove dates without dates shows the field error and opens no dialog", () => {
  const fetchMock = setup(EMPTY);
  return chooseAction("Remove bookable dates").then(() => {
    fireEvent.click(screen.getByRole("button", { name: "Remove dates" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^nights/i }).getAttribute("aria-invalid")).toBe("true");
  });
});

// source: Excel GEN-16 "prevent common input errors"; GEN-02 errors at the field
test("nothing is sent without dates and the field shows an error", () => {
  const fetchMock = setup(EMPTY);
  fireEvent.click(screen.getByRole("button", { name: "Add dates" }));
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: /^nights/i }).getAttribute("aria-invalid")).toBe("true");
});

// source: Excel HTL-06 "Blocking ... is rejected if it overlaps any Confirmed or Pending Payment reservation"; GEN-02
test("a refused block shows the backend message at the field and keeps the dates", async () => {
  setup(EMPTY, 409, { statusCode: 409, message: "The room has reservations on 2027-03-06." });
  await chooseAction("Block dates");
  await pickNights(/March 5th, 2027/, /March 8th, 2027/);
  fireEvent.click(screen.getByRole("button", { name: "Block dates" }));
  await screen.findByText("The room has reservations on 2027-03-06.");
  const field = screen.getByRole("button", { name: /^nights/i });
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(field.textContent).toContain("Fri, 5 Mar 2027 – Mon, 8 Mar 2027");
  expect(toast.success).not.toHaveBeenCalled();
});

// source: Excel GEN-03 (confirmation dialogs for destructive actions); HTL-05 "availability"
test("removing a bookable range asks first and then sends remove", async () => {
  const fetchMock = setup(ROOM);
  fireEvent.click(section("Bookable dates").getByRole("button", { name: "Remove" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Remove dates" }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Bookable dates removed"));
  expect(sent(fetchMock)).toEqual([["PATCH", URL_, { action: "remove", from: "2027-03-01", to: "2027-03-10" }]]);
});

// source: Excel HTL-05 "availability cannot be removed for dates with confirmed reservations"; GEN-16 understandable errors
test("a refused removal shows the backend message", async () => {
  setup(ROOM, 409, { statusCode: 409, message: "The room has reservations on 2027-03-06." });
  fireEvent.click(section("Bookable dates").getByRole("button", { name: "Remove" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove dates" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("The room has reservations on 2027-03-06."));
  expect(toast.success).not.toHaveBeenCalled();
});

// source: Excel HTL-06 "block date ranges"; PDF endpoint table PATCH .../availability (HTL-06)
test("unblocking a blocked range sends unblock with its dates", async () => {
  const fetchMock = setup(ROOM);
  fireEvent.click(section("Blocked dates").getByRole("button", { name: "Unblock" }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Dates unblocked"));
  expect(sent(fetchMock)).toEqual([["PATCH", URL_, { action: "unblock", from: "2027-03-12", to: "2027-03-12" }]]);
});

// source: Excel GEN-16 error states and recovery options (network failure); team leader 29 Nov (the message shape)
test("a network failure shows an error, keeps the chosen dates and lets the moderator try again", async () => {
  setup(EMPTY).mockRejectedValue(new TypeError("Failed to fetch"));
  await pickNights(/March 5th, 2027/, /March 8th, 2027/);
  const button = screen.getByRole("button", { name: "Add dates" }) as HTMLButtonElement;
  fireEvent.click(button);

  await waitFor(() =>
    expect(toast.error.mock.calls).toEqual([["We couldn't save the change. Check your connection and try again."]]),
  );
  expect(screen.getByRole("button", { name: /^nights/i }).textContent).toContain("Fri, 5 Mar 2027 – Mon, 8 Mar 2027");
  expect(refresh).not.toHaveBeenCalled();
  await waitFor(() => expect(button.disabled).toBe(false));
});

// 11 one-night ranges: 1 Apr .. 11 Apr 2027
const ELEVEN = Array.from({ length: 11 }, (_, i) => {
  const day = `2027-04-${String(i + 1).padStart(2, "0")}`;
  return { from: day, to: day };
});
/** The range rows of a list (the page links below it are list items too). */
const rows = (title: string) => within(section(title).getByRole("list", { name: title })).getAllByRole("listitem");

// source: Excel GEN-05 "paginate every list longer than 10 rows (page size 10)" (F-fe-hotel-dashboard-5);
// the ?bookablePage= query name and the nav label are not in source (Q0, like ?roomsPage= on P-18)
test("GEN-05: 11 bookable ranges show 10 and a page link; ?bookablePage=2 shows the 11th", () => {
  setup({ ...ROOM, availableRanges: ELEVEN, blockedRanges: [] });
  const list = section("Bookable dates");
  const first = rows("Bookable dates");
  expect(first).toHaveLength(10);
  expect(first[0].textContent).toContain("Thu, 1 Apr 2027 · 1 night");
  expect(first[9].textContent).toContain("Sat, 10 Apr 2027 · 1 night");
  expect(list.getByRole("navigation").textContent).toContain("Showing 1–10 of 11");
  expect(list.getByRole("link", { name: "2" }).getAttribute("href")).toBe("?bookablePage=2");
  cleanup();

  nav.params = new URLSearchParams("bookablePage=2");
  setup({ ...ROOM, availableRanges: ELEVEN, blockedRanges: [] });
  const second = rows("Bookable dates");
  expect(second).toHaveLength(1);
  expect(second[0].textContent).toContain("Sun, 11 Apr 2027 · 1 night");
});

// source: Excel GEN-05 (page size 10); query name ?blockedPage= not in source (Q0)
test("GEN-05: 11 blocked ranges show 10; ?blockedPage=2 shows the 11th and keeps the other list's page", () => {
  nav.params = new URLSearchParams("bookablePage=1&blockedPage=2");
  setup({ ...ROOM, availableRanges: [], blockedRanges: ELEVEN });
  const list = section("Blocked dates");
  const items = rows("Blocked dates");
  expect(items).toHaveLength(1);
  expect(items[0].textContent).toContain("Sun, 11 Apr 2027 · 1 night");
  expect(list.getByRole("link", { name: "1" }).getAttribute("href")).toBe("?bookablePage=1&blockedPage=1");
});

// source: Excel GEN-05 "longer than 10 rows": exactly 10 rows need no page control (boundary)
test("GEN-05: 10 bookable ranges show all 10 and no page control", () => {
  setup({ ...ROOM, availableRanges: ELEVEN.slice(0, 10), blockedRanges: [] });
  const list = section("Bookable dates");
  expect(rows("Bookable dates")).toHaveLength(10);
  expect(list.queryByRole("navigation")).toBeNull();
});
