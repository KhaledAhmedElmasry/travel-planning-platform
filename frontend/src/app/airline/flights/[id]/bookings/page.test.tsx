// P-39 Flight bookings server page (FLT-29, GEN-04, GEN-05). The page is rendered directly (it is an async
// function) and its async Suspense children are awaited; the session, the backend call and the shell are faked.
import { cleanup, render, screen, within } from "@testing-library/react";
import { cloneElement, isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
const airlineIsActive = vi.hoisted(() => vi.fn<(airlineId: string) => Promise<boolean>>(async () => true));
vi.mock("@/lib/server/airline-status", () => ({ airlineIsActive }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

import Page from "./page";

const FLIGHT = "665f1c2a9b1e8a00123400a1";
const HERE = `/airline/flights/${FLIGHT}/bookings`;
const MODERATOR = { id: "m1", name: "Air Mod", email: "mod@x.io", role: "airline_moderator", airlineId: "a1", mustChangePassword: false };
const EXPORT = { name: "Export passenger CSV" };

beforeEach(() => {
  requireUser.mockResolvedValue(MODERATOR);
  getUnreadCount.mockResolvedValue(0);
});
afterEach(() => {
  cleanup();
  backendJson.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
  airlineIsActive.mockClear();
});

const booking = (over: object = {}) => ({
  id: "b1",
  reference: "TP7K2Q",
  passengerNames: ["Mona Adel"],
  cabinClass: "economy",
  seats: 1,
  status: "confirmed",
  ...over,
});
const manifest = (over: object = {}) => ({
  items: [booking()],
  page: 1,
  pageSize: 10,
  total: 1,
  totalPages: 1,
  seatsRemaining: [{ cabinClass: "economy", seatsRemaining: 7 }],
  ...over,
});

const pageTree = (searchParams: Record<string, string | string[]>, id = FLIGHT) =>
  Page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(searchParams) });

type Boundary = ReactElement<{ children: ReactElement; fallback: ReactNode }>;

/** Every <Suspense> boundary in the tree (also the ones passed as a prop, like PageHeader's actions). */
function boundaries(node: ReactNode): Boundary[] {
  if (Array.isArray(node)) return node.flatMap(boundaries);
  if (!isValidElement(node)) return [];
  if (node.type === Suspense) return [node as Boundary];
  return Object.values(node.props as Record<string, ReactNode>).flatMap(boundaries);
}

/** Replaces every async Suspense child with what it renders (Vitest cannot render async Server Components). */
async function resolve(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolve));
  if (!isValidElement(node)) return node;
  const el = node as ReactElement<Record<string, ReactNode>>;
  if (el.type === Suspense) {
    const child = el.props.children as ReactElement;
    return (child.type as (p: unknown) => Promise<ReactNode>)(child.props);
  }
  const props: Record<string, ReactNode> = {};
  for (const [name, value] of Object.entries(el.props)) {
    props[name] = isValidElement(value) || Array.isArray(value) ? await resolve(value) : value;
  }
  return cloneElement(el, props);
}

async function renderPage(searchParams: Record<string, string | string[]> = {}, id = FLIGHT) {
  render(<>{await resolve(await pageTree(searchParams, id))}</>);
}

const rows = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));

// --- FLT-29: access ---

// source: Excel FLT-29 actor "Airline Moderator"
test("only airline moderators load the page", async () => {
  backendJson.mockResolvedValue(manifest());
  await renderPage();
  expect(requireUser).toHaveBeenCalledTimes(1);
  expect(requireUser).toHaveBeenCalledWith(["airline_moderator"]);
});

// source: openapi GET /api/flights/{id}/bookings (Id, Page parameters)
test("asks the backend once, for page 1 of this flight's bookings", async () => {
  backendJson.mockResolvedValue(manifest());
  await renderPage();
  expect(backendJson.mock.calls).toEqual([[`/api/flights/${FLIGHT}/bookings?page=1`]]);
});

// source: PDF .md roles table "Airline Moderator: manages exactly one assigned airline"
test("a moderator account without an airline gets a message, no request and no export button", async () => {
  requireUser.mockResolvedValue({ ...MODERATOR, airlineId: undefined });
  await renderPage();
  expect(screen.getByRole("alert").textContent).toContain(
    "This airline moderator account is not linked to an airline. Contact your administrator to correct the account.",
  );
  expect(backendJson).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", EXPORT)).toBeNull();
});

// --- FLT-29: bookings and seats ---

// source: Excel FLT-29 "its bookings (reference, passenger names, cabin, seats and status: Confirmed or Cancelled)"
test("shows reference, passenger names, cabin, seats and status of each booking", async () => {
  backendJson.mockResolvedValue(
    manifest({
      total: 2,
      items: [
        booking({ passengerNames: ["Mona Adel", "Omar Adel", "Baby Adel"], seats: 2 }),
        booking({ id: "b2", reference: "AB3D5F", passengerNames: ["John Smith"], cabinClass: "first", status: "cancelled" }),
      ],
    }),
  );
  await renderPage();
  // The "Actions" column was added for Q21/Q24 (moderator cancels a booking / edits its names).
  expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Reference", "Passenger names", "Cabin", "Seats", "Status", "Actions"]);
  expect(rows()).toEqual([
    ["TP7K2Q", "Mona Adel, Omar Adel, Baby Adel", "Economy", "2", "Confirmed", "Edit namesCancel booking"],
    ["AB3D5F", "John Smith", "First", "1", "Cancelled", "—"],
  ]);
});

// source: 01-questions.md Q21 ANSWER (moderator can cancel a booking; edit booking details), Q24 ANSWER (names only);
// Excel GEN-11 (Mandatory row 95) "Confirmed -> Cancelled" -> the actions are offered only on Confirmed bookings.
// not in source (Q0): an "Actions" column with "Edit names" and "Cancel booking" per Confirmed booking.
test("each Confirmed booking has Edit names and Cancel booking; Completed and Cancelled bookings have none", async () => {
  backendJson.mockResolvedValue(
    manifest({
      total: 3,
      items: [
        booking(),
        booking({ id: "b2", reference: "AB3D5F", status: "cancelled" }),
        booking({ id: "b3", reference: "CD4E6G", status: "completed" }),
      ],
    }),
  );
  await renderPage();
  expect(screen.getAllByRole("columnheader").at(-1)?.textContent).toBe("Actions");
  expect(screen.getAllByRole("button", { name: /^(Edit names of|Cancel) booking / }).map((b) => b.getAttribute("aria-label"))).toEqual([
    "Edit names of booking TP7K2Q",
    "Cancel booking TP7K2Q",
  ]);
  expect(rows().map((cells) => cells.at(-1))).toEqual(["Edit namesCancel booking", "—", "—"]);
});

// source: team leader decision 29 Nov: after departure bookings are Completed (GEN-11) and listed with that status
test("a completed booking of a departed flight is listed as Completed", async () => {
  backendJson.mockResolvedValue(manifest({ items: [booking({ status: "completed" })] }));
  await renderPage();
  expect(rows()).toEqual([["TP7K2Q", "Mona Adel", "Economy", "1", "Completed", "—"]]);
});

// source: GEN-16 responsive; a 9-passenger row made the table 2212 px wide in a 974 px box (browser, 29 Nov).
// jsdom has no layout, so this only checks that the names may wrap (table cells are nowrap).
test("the names of a large group can wrap", async () => {
  const passengerNames = Array.from({ length: 9 }, (_, i) => `Family Member ${i + 1}`);
  backendJson.mockResolvedValue(manifest({ items: [booking({ passengerNames, seats: 9 })] }));
  await renderPage();
  expect(screen.getByText(passengerNames.join(", ")).classList.contains("whitespace-normal")).toBe(true);
});

// source: openapi FlightManifestItem "reference: nullable"
test("a booking without a reference shows a dash", async () => {
  backendJson.mockResolvedValue(manifest({ items: [booking({ reference: null })] }));
  await renderPage();
  expect(rows()[0][0]).toBe("—");
});

// source: Excel FLT-04 categories {Economy, Premium Economy, Business, First}; openapi CabinClass
test.each([
  ["economy", "Economy"],
  ["premium_economy", "Premium Economy"],
  ["business", "Business"],
  ["first", "First"],
])("cabin %s is shown as %s", async (cabinClass, label) => {
  backendJson.mockResolvedValue(manifest({ items: [booking({ cabinClass })], seatsRemaining: [{ cabinClass, seatsRemaining: 4 }] }));
  await renderPage();
  expect(rows()[0][2]).toBe(label);
  expect(screen.getByRole("term").textContent).toBe(label);
});

// source: Excel FLT-29 "see seats remaining per category"
test("shows the seats remaining of each cabin, 0 included", async () => {
  backendJson.mockResolvedValue(
    manifest({
      seatsRemaining: [
        { cabinClass: "economy", seatsRemaining: 0 },
        { cabinClass: "business", seatsRemaining: 12 },
      ],
    }),
  );
  await renderPage();
  const section = screen.getByRole("region", { name: "Seats remaining" });
  expect(within(section).getAllByRole("term").map((t) => t.textContent)).toEqual(["Economy", "Business"]);
  expect(within(section).getAllByRole("definition").map((d) => d.textContent)).toEqual(["0", "12"]);
});

// source: Excel FLT-04 (a new flight has no cabins until they are added); GEN-04 friendly empty states
test("a flight without cabins says so instead of an empty seats list", async () => {
  backendJson.mockResolvedValue(manifest({ seatsRemaining: [] }));
  await renderPage();
  expect(screen.getByRole("region", { name: "Seats remaining" }).textContent).toBe(
    "Seats remainingNo cabin inventory is configured for this flight.",
  );
});

// source: Excel FLT-29 "view or export the passenger list as CSV"
test("offers the CSV export when the flight loaded", async () => {
  backendJson.mockResolvedValue(manifest());
  await renderPage();
  expect(screen.getAllByRole("button", EXPORT)).toHaveLength(1);
});

// --- GEN-04 / GEN-05 ---

// source: Excel GEN-04; team leader decision 29 Nov: "No bookings found" only when total is 0, not "on this page"
test("a flight without bookings shows the empty state, still with its seats", async () => {
  backendJson.mockResolvedValue(manifest({ items: [], total: 0, totalPages: 0 }));
  await renderPage();
  expect(screen.getByRole("heading", { level: 2, name: "No bookings found" })).toBeTruthy();
  expect(document.body.textContent).toContain("Confirmed, completed and cancelled bookings will appear here.");
  expect(document.body.textContent).not.toContain("on this page");
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(screen.getByRole("definition").textContent).toBe("7");
});

// source: team leader decision 29 Nov: ?page past the end (total > 0, no items), like /blog
test("a page past the end says the page is empty and links to page 1, without a pagination bar", async () => {
  backendJson.mockResolvedValue(manifest({ items: [], page: 99, total: 12, totalPages: 2 }));
  await renderPage({ page: "99" });
  expect(screen.getByRole("heading", { level: 2, name: "This page is empty" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Go to page 1" }).getAttribute("href")).toBe(HERE);
  expect(screen.queryByText("No bookings found")).toBeNull();
  expect(screen.queryByRole("navigation")).toBeNull();
});

// source: Excel GEN-05 "paginate every list longer than 10 rows (page size 10)"
test("11 bookings are paginated and the links stay on this flight", async () => {
  backendJson.mockResolvedValue(manifest({ total: 11, totalPages: 2 }));
  await renderPage();
  expect(screen.getByRole("navigation", { name: "Pagination" }).textContent).toContain("Showing 1–10 of 11");
  expect(screen.getByRole("link", { name: "Next page" }).getAttribute("href")).toBe(`${HERE}?page=2`);
});

// source: Excel GEN-05 (10 rows are not longer than 10)
test("10 bookings have no pagination bar", async () => {
  backendJson.mockResolvedValue(manifest({ total: 10, totalPages: 1 }));
  await renderPage();
  expect(screen.queryByRole("navigation")).toBeNull();
});

// source: openapi Page parameter
test("?page=2 asks the backend for page 2", async () => {
  backendJson.mockResolvedValue(manifest({ page: 2, total: 11, totalPages: 2 }));
  await renderPage({ page: "2" });
  expect(backendJson.mock.calls).toEqual([[`/api/flights/${FLIGHT}/bookings?page=2`]]);
});

// source: backend PaginationQueryDto @IsInt @Min(1)
test.each([["0"], ["-1"], ["1.5"], ["abc"], [""], ["9007199254740992"]])("?page=%s is refused before any request", async (page) => {
  await renderPage({ page });
  expect(screen.getByRole("alert").textContent).toContain("Page must be a whole number greater than or equal to 1.");
  expect(backendJson).not.toHaveBeenCalled();
});

// source: backend PaginationQueryDto (a single number)
test("a repeated ?page is refused before any request", async () => {
  await renderPage({ page: ["1", "2"] });
  expect(screen.getByRole("alert").textContent).toContain("Page must be a whole number greater than or equal to 1.");
  expect(backendJson).not.toHaveBeenCalled();
});

// source: GEN-16 clear feedback with a way out (the text says "Return to the first page and try again.")
test("an invalid page number has a link to the first page", async () => {
  await renderPage({ page: "abc" });
  expect(screen.getByRole("link", { name: "Try again" }).getAttribute("href")).toBe(HERE);
});

// --- errors, loading ---

// source: backend findManagedFlight: 404 no such flight, 403 other airline or deactivated airline (backendJson -> null)
test("a flight that is missing or not theirs shows an error and no export button", async () => {
  backendJson.mockResolvedValue(null);
  await renderPage();
  expect(screen.getByRole("alert").textContent).toContain(
    "This flight is unavailable or you don't have permission to view its bookings.",
  );
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByRole("button", EXPORT)).toBeNull();
});

// source: backend ParseObjectIdPipe 400, 500 or network failure (backendJson throws); GEN-16
test("a failed load shows an error with no export button, and Try again keeps the page", async () => {
  backendJson.mockRejectedValue(new Error("GET failed with 500"));
  await renderPage({ page: "2" });
  expect(screen.getByRole("alert").textContent).toContain(
    "We couldn't load these bookings. The flight ID may be invalid, or the service may be temporarily unavailable.",
  );
  expect(screen.getByRole("link", { name: "Try again" }).getAttribute("href")).toBe(`${HERE}?page=2`);
  expect(screen.queryByRole("button", EXPORT)).toBeNull();
});

// source: AGENTS.md section 5 (an id from the URL must not change the backend path)
test("the flight id is encoded in the backend path", async () => {
  backendJson.mockResolvedValue(null);
  await renderPage({}, "a/b?c");
  expect(backendJson.mock.calls).toEqual([["/api/flights/a%2Fb%3Fc/bookings?page=1"]]);
});

// source: GEN-16 loading feedback
test("shows a loading placeholder while the bookings load", async () => {
  backendJson.mockResolvedValue(manifest());
  const list = boundaries(await pageTree({})).at(-1)!;
  render(<>{list.props.fallback}</>);
  expect(screen.getByRole("status", { name: "Loading flight bookings" })).toBeTruthy();
});

// source: GEN-16; React Suspense: a new key shows the loading placeholder again when the page changes. One boundary
// that keeps its key holds the whole navigation back, so every boundary needs the page in its key.
test("another page of the list shows every loading placeholder again", async () => {
  backendJson.mockResolvedValue(manifest());
  const keys = async (page: string) => boundaries(await pageTree({ page })).map((boundary) => boundary.key);
  expect(await keys("1")).toEqual(["1", "1"]);
  expect(await keys("2")).toEqual(["2", "2"]);
});

// source: GEN-14 users can always go back
test("links back to the flights", async () => {
  backendJson.mockResolvedValue(manifest());
  await renderPage();
  expect(screen.getByRole("heading", { level: 1, name: "Flight bookings" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "All flights" }).getAttribute("href")).toBe("/airline/flights");
});

// source: Excel GEN-15 "clearly visible actions ... efficient workflows that minimize unnecessary steps"
// (F-fe-airline-7: the bookings page had no link to manage its flight); link text "Manage flight" = the flights
// list's row link (not in source, Q0)
test("links to the page that manages this flight", async () => {
  backendJson.mockResolvedValue(manifest());
  await renderPage();
  expect(screen.getByRole("link", { name: "Manage flight" }).getAttribute("href")).toBe(`/airline/flights/${FLIGHT}`);
});

// --- ACC-15: a deactivated airline keeps its bookings (F-fe-airline-2) ---

// source: Khaled decisions 2026-12-04 (STATE.md Decisions): "Block all pages, but keep reservations" (the moderator of a
// deactivated provider still views, exports, edits and cancels the existing bookings) and the notice above the list
// (hotel text "Your hotel is deactivated. You can still manage its existing reservations.", same idea for airlines;
// airline wording = the hotel text with airline/bookings, to confirm)
const NOTICE = "Your airline is deactivated. You can still manage its existing bookings.";

test("a deactivated airline still sees its bookings, with the notice above the list", async () => {
  airlineIsActive.mockResolvedValueOnce(false);
  backendJson.mockResolvedValue(manifest());
  await renderPage();
  expect(airlineIsActive.mock.calls).toEqual([["a1"]]);
  expect(screen.getByRole("status").textContent).toBe(NOTICE);
  expect(rows()).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Cancel booking TP7K2Q" })).not.toBeNull();
  expect(screen.queryByRole("button", EXPORT)).not.toBeNull();
  expect(screen.queryByText("Your airline is deactivated")).toBeNull();
});

// source: Khaled decision 2026-12-04 (the notice also shows with the empty state)
test("a deactivated airline without bookings sees the notice and the empty state", async () => {
  airlineIsActive.mockResolvedValueOnce(false);
  backendJson.mockResolvedValue(manifest({ items: [], total: 0, totalPages: 0 }));
  await renderPage();
  expect(screen.getByRole("status").textContent).toBe(NOTICE);
  expect(screen.queryByText("No bookings found")).not.toBeNull();
});

// source: Khaled decision 2026-12-04 (the notice also shows on a page past the end)
test("a deactivated airline on a page past the end sees the notice and the way back", async () => {
  airlineIsActive.mockResolvedValueOnce(false);
  backendJson.mockResolvedValue(manifest({ items: [], page: 5, total: 3, totalPages: 1 }));
  await renderPage({ page: "5" });
  expect(screen.getByRole("status").textContent).toBe(NOTICE);
  expect(screen.queryByText("This page is empty")).not.toBeNull();
});

// source: Khaled decision 2026-12-04 (the notice is for a deactivated airline only)
test("an active airline sees no deactivated notice", async () => {
  backendJson.mockResolvedValue(manifest());
  await renderPage();
  expect(airlineIsActive.mock.calls).toEqual([["a1"]]);
  expect(screen.queryByRole("status")).toBeNull();
});
