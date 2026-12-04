// P-47 Reservations server page (HTL-22). The page is rendered directly (it is an async function);
// the session, the backend call and the shell are faked.
import { cleanup, render, screen, within } from "@testing-library/react";
import { cloneElement, isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { formatDay } from "@/lib/dates";

const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
const hotelIsActive = vi.hoisted(() => vi.fn<(hotelId: string) => Promise<boolean>>(async () => true));
vi.mock("@/lib/server/hotel-status", () => ({ hotelIsActive }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import Page from "./page";

afterEach(() => {
  cleanup();
  backendJson.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
  hotelIsActive.mockClear().mockResolvedValue(true);
});

const MODERATOR = { id: "m1", name: "Hotel Mod", email: "mod@x.io", role: "hotel_moderator", hotelId: "h1", mustChangePassword: false };

const reservation = (id: string, guest: string, checkIn: string, checkOut: string, status: string) => ({
  id,
  reference: `TP${id.toUpperCase()}`,
  guest: { id: `u-${id}`, name: guest, email: `${id}@guest.io`, phone: null },
  rooms: [{ roomId: "r1", roomNumber: "101", type: "Double" }],
  checkIn,
  checkOut,
  status,
});

// Vitest cannot render the async child inside <Suspense>: find it and await it directly. Other components
// are left to React (not called here), so client components with hooks (Export CSV, row actions) render
// normally; the same helper as the airline P-39 page test.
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

// Finds the fallback of the <Suspense> boundary without resolving its child
function findFallback(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(findFallback).find(Boolean) ?? null;
  if (!isValidElement(node)) return null;
  const el = node as ReactElement<{ children?: ReactNode; fallback?: ReactNode }>;
  if (el.type === Suspense) return el.props.fallback;
  return Object.values(el.props as Record<string, ReactNode>).map(findFallback).find(Boolean) ?? null;
}

function arrange(data: unknown) {
  requireUser.mockResolvedValue(MODERATOR);
  getUnreadCount.mockResolvedValue(0);
  backendJson.mockResolvedValue(data);
}

// source: Excel HTL-22 actor Hotel Moderator; ACC-11 "moderators may view bookings for their own hotel (HTL-22)";
// .md section 8 GET /api/hotels/:id/reservations (HTL-22); .md section 3 "Manages exactly one assigned hotel"
test("only hotel moderators load the page, and it asks for the reservations of their own hotel", async () => {
  arrange({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 });

  render(await resolve(await Page({ searchParams: Promise.resolve({}) })));

  expect(requireUser).toHaveBeenCalledWith(["hotel_moderator"]);
  expect(backendJson).toHaveBeenCalledTimes(1);
  const url = new URL(backendJson.mock.calls[0][0] as string, "http://x");
  expect(url.pathname).toBe("/api/hotels/h1/reservations");
});

// source: Excel HTL-22 "view reservations for their hotel (guest, dates, status)"
test("each reservation row shows the guest name", async () => {
  arrange({ items: [reservation("a1", "Mona Adel", "2027-03-15", "2027-03-18", "confirmed")], page: 1, pageSize: 10, total: 1, totalPages: 1 });

  render(await resolve(await Page({ searchParams: Promise.resolve({}) })));

  const rows = within(screen.getByRole("table")).getAllByRole("row");
  expect(rows).toHaveLength(2);
  expect(rows[1].textContent).toContain("Mona Adel");
});

// source: Excel HTL-22 "(guest, dates, status)": the stay dates are check-in and check-out (.md section 3 Hotel Bookings "stay dates")
test("each reservation row shows the check-in and check-out dates", async () => {
  arrange({ items: [reservation("a1", "Mona Adel", "2027-03-15", "2027-03-18", "confirmed")], page: 1, pageSize: 10, total: 1, totalPages: 1 });

  render(await resolve(await Page({ searchParams: Promise.resolve({}) })));

  const row = within(screen.getByRole("table")).getAllByRole("row")[1];
  expect(row.textContent).toContain(formatDay("2027-03-15"));
  expect(row.textContent).toContain(formatDay("2027-03-18"));
});

// source: Excel HTL-22 "(guest, dates, status)"; GEN-11 states Confirmed and Cancelled
test("each reservation row shows its own status", async () => {
  arrange({
    items: [
      reservation("a1", "Mona Adel", "2027-03-15", "2027-03-18", "confirmed"),
      reservation("b2", "Omar Ali", "2027-04-01", "2027-04-03", "cancelled"),
    ],
    page: 1, pageSize: 10, total: 2, totalPages: 1,
  });

  render(await resolve(await Page({ searchParams: Promise.resolve({}) })));

  const rows = within(screen.getByRole("table")).getAllByRole("row");
  expect(rows[1].textContent).toContain("Confirmed");
  expect(rows[1].textContent).not.toContain("Cancelled");
  expect(rows[2].textContent).toContain("Cancelled");
  expect(rows[2].textContent).not.toContain("Confirmed");
});

// source: Excel GEN-05 "paginate every list longer than 10 rows"; .md section "pagination"
test("the ?page in the URL is sent to the backend", async () => {
  arrange({ items: [reservation("a1", "Mona Adel", "2027-03-15", "2027-03-18", "confirmed")], page: 2, pageSize: 10, total: 11, totalPages: 2 });

  render(await resolve(await Page({ searchParams: Promise.resolve({ page: "2" }) })));

  const url = new URL(backendJson.mock.calls[0][0] as string, "http://x");
  expect(url.searchParams.get("page")).toBe("2");
});

// source: Excel GEN-05 "paginate every list longer than 10 rows (page size 10)"
test("a list of 11 reservations offers a way to reach page 2", async () => {
  const items = Array.from({ length: 10 }, (_, i) => reservation(`r${i}`, `Guest ${i}`, "2027-03-15", "2027-03-18", "confirmed"));
  arrange({ items, page: 1, pageSize: 10, total: 11, totalPages: 2 });

  render(await resolve(await Page({ searchParams: Promise.resolve({}) })));

  const nav = screen.getByRole("navigation", { name: "Pagination" });
  const hrefs = within(nav).getAllByRole("link").map((a) => new URL(a.getAttribute("href")!, "http://x"));
  expect(hrefs.some((u) => u.pathname === "/hotel/reservations" && u.searchParams.get("page") === "2")).toBe(true);
});

// source: Excel GEN-04 "friendly empty states when a list ... has no results"
test("a hotel without reservations shows an empty state instead of a table", async () => {
  arrange({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 });

  render(await resolve(await Page({ searchParams: Promise.resolve({}) })));

  expect(screen.queryByRole("table")).toBeNull();
  const headings = screen.getAllByRole("heading").map((h) => h.textContent);
  expect(headings.some((t) => t && t !== "Reservations")).toBe(true);
});

// source: Excel GEN-16 "clear feedback ... loading ... states"
test("a loading indicator is shown while the reservations load", async () => {
  arrange({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 });

  const fallback = findFallback(await Page({ searchParams: Promise.resolve({}) }));
  render(<>{fallback}</>);

  expect(screen.getByRole("status")).toBeTruthy();
});

// source: Excel GEN-16 "clear feedback ... error states"
test("a backend failure is not shown as an empty list", async () => {
  arrange(null);

  await expect(resolve(await Page({ searchParams: Promise.resolve({}) }))).rejects.toThrow();
});

// source: Q21 ANSWER "view + export passenger list" (the hotel moderator's own reservations)
test("the page offers the CSV export of the hotel's reservations", async () => {
  arrange({ items: [reservation("a1", "Mona Adel", "2027-03-15", "2027-03-18", "confirmed")], page: 1, pageSize: 10, total: 1, totalPages: 1 });

  render(await resolve(await Page({ searchParams: Promise.resolve({}) })));

  expect(screen.getByRole("button", { name: "Export reservations CSV" })).toBeTruthy();
});

// source: Q21 "cancel a booking; edit booking details" + Q24 "contact details"; GEN-11 only Confirmed is cancelled
test("each row shows the guest's email, and only a Confirmed row offers Edit guest and Cancel", async () => {
  arrange({
    items: [
      reservation("a1", "Mona Adel", "2027-03-15", "2027-03-18", "confirmed"),
      reservation("b2", "Omar Ali", "2027-04-01", "2027-04-03", "cancelled"),
    ],
    page: 1, pageSize: 10, total: 2, totalPages: 1,
  });

  render(await resolve(await Page({ searchParams: Promise.resolve({}) })));

  const rows = within(screen.getByRole("table")).getAllByRole("row");
  expect(rows[1].textContent).toContain("a1@guest.io");
  expect(within(rows[1]).getAllByRole("button").map((b) => b.textContent?.trim())).toEqual(["Edit guest", "Cancel"]);
  expect(within(rows[2]).queryAllByRole("button")).toHaveLength(0);
});

// source: Khaled decision 2026-12-04 (F-fe-hotel-dashboard-6) "Block all pages, but keep reservations": a deactivated
// hotel's moderator keeps the full P-47 list (export, edit guest, cancel) so existing travellers can still be handled;
// Excel ACC-15 "existing Confirmed bookings remain valid"
test("a deactivated hotel still shows its reservations and no deactivated message", async () => {
  arrange({ items: [reservation("a1", "Mona Adel", "2027-03-01", "2027-03-03", "confirmed")], page: 1, pageSize: 10, total: 1, totalPages: 1 });
  hotelIsActive.mockResolvedValue(false);

  render(await resolve(await Page({ searchParams: Promise.resolve({}) })));

  expect(screen.queryByText("Your hotel is deactivated")).toBeNull();
  expect(screen.queryByText("Mona Adel")).not.toBeNull();
  expect(backendJson.mock.calls.map(([url]) => new URL(url as string, "http://x").pathname)).toEqual(["/api/hotels/h1/reservations"]);
});

const NOTICE = "Your hotel is deactivated. You can still manage its existing reservations.";

// source: Khaled decision 2026-12-04 (F-fe-hotel-dashboard-6 follow-up): a deactivated hotel's P-47 shows one line
// with this exact text above the list, which stays
test("a deactivated hotel shows the notice above the still-present reservations list", async () => {
  arrange({ items: [reservation("a1", "Mona Adel", "2027-03-01", "2027-03-03", "confirmed")], page: 1, pageSize: 10, total: 1, totalPages: 1 });
  hotelIsActive.mockResolvedValue(false);

  render(await resolve(await Page({ searchParams: Promise.resolve({}) })));

  expect(hotelIsActive.mock.calls).toEqual([["h1"]]);
  const notice = screen.getByRole("status");
  expect(notice.textContent).toBe(NOTICE);
  const table = screen.getByRole("table");
  expect(within(table).queryByText("Mona Adel")).not.toBeNull();
  expect(notice.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

// source: Khaled decision 2026-12-04: an active hotel shows no such notice
test("an active hotel shows no deactivated notice", async () => {
  arrange({ items: [reservation("a1", "Mona Adel", "2027-03-01", "2027-03-03", "confirmed")], page: 1, pageSize: 10, total: 1, totalPages: 1 });

  render(await resolve(await Page({ searchParams: Promise.resolve({}) })));

  expect(hotelIsActive.mock.calls).toEqual([["h1"]]);
  expect(screen.queryByText(NOTICE)).toBeNull();
  expect(screen.queryByText("Mona Adel")).not.toBeNull();
});

// source: Khaled decision 2026-12-04: the notice also shows when the deactivated hotel has no reservations (empty state)
test("a deactivated hotel without reservations shows the notice together with the empty state", async () => {
  arrange({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 });
  hotelIsActive.mockResolvedValue(false);

  render(await resolve(await Page({ searchParams: Promise.resolve({}) })));

  expect(screen.getByRole("status").textContent).toBe(NOTICE);
  expect(screen.queryByRole("heading", { name: "No reservations yet" })).not.toBeNull();
});

// source: Khaled decision 2026-12-04: the notice also shows on a page past the end of a deactivated hotel's list
test("a deactivated hotel on a page past the end shows the notice together with the way back", async () => {
  arrange({ items: [], page: 9, pageSize: 10, total: 3, totalPages: 1 });
  hotelIsActive.mockResolvedValue(false);

  render(await resolve(await Page({ searchParams: Promise.resolve({ page: "9" }) })));

  expect(screen.getByRole("status").textContent).toBe(NOTICE);
  expect(screen.queryByRole("heading", { name: "That page doesn't exist" })).not.toBeNull();
});

// source: Khaled decision 2026-12-04: an active hotel without reservations shows the empty state and no notice
test("an active hotel without reservations shows the empty state and no notice", async () => {
  arrange({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 });

  render(await resolve(await Page({ searchParams: Promise.resolve({}) })));

  expect(screen.queryByText(NOTICE)).toBeNull();
  expect(screen.queryByRole("heading", { name: "No reservations yet" })).not.toBeNull();
});
