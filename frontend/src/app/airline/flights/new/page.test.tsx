// P-37 Create flight server page (FLT-03, FLT-02). The page is rendered directly (it is an async function);
// the session, the backend call, the router and the shell are faked.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const backendFetch = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendFetch }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
const airlineIsActive = vi.hoisted(() => vi.fn<(airlineId: string) => Promise<boolean>>(async () => true));
vi.mock("@/lib/server/airline-status", () => ({ airlineIsActive }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import Page, { metadata } from "./page";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  backendFetch.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
  airlineIsActive.mockClear();
});

const MODERATOR = { id: "m1", name: "Airline Mod", email: "mod@x.io", role: "airline_moderator", airlineId: "a1", mustChangePassword: false };
const airport = (iataCode: string) => ({ iataCode, name: `${iataCode} Airport`, cityId: "c", cityName: "City", countryCode: "EG", timeZone: "Africa/Cairo" });

/** The <Suspense> element of the page (its child is the async form). */
function suspenseOf(node: ReactNode): ReactElement<{ children: ReactElement; fallback: ReactNode }> | null {
  if (!isValidElement(node)) return null;
  const el = node as ReactElement<{ children?: ReactNode; fallback?: ReactNode }>;
  if (el.type === Suspense) return el as ReactElement<{ children: ReactElement; fallback: ReactNode }>;
  for (const kid of [el.props.children].flat()) {
    const found = suspenseOf(kid);
    if (found) return found;
  }
  return null;
}
async function page(user: object = MODERATOR) {
  requireUser.mockResolvedValue(user);
  getUnreadCount.mockResolvedValue(0);
  return Page();
}
/** Renders what the page streams in after loading. */
async function showLoaded() {
  const child = suspenseOf(await page())!.props.children;
  render(await (child.type as (p: unknown) => Promise<ReactNode>)(child.props));
}
function answerPages(pages: string[][]) {
  backendFetch.mockImplementation((path: string) => {
    const number = Number(new URLSearchParams(path.split("?")[1]).get("page"));
    return Promise.resolve(Response.json({ items: pages[number - 1].map(airport), page: number, totalPages: pages.length }));
  });
}
async function offeredAirports() {
  fireEvent.keyDown(screen.getByRole("combobox", { name: /^departure airport/i }), { key: "Enter" });
  return (await screen.findAllByRole("option")).map((option) => option.textContent!.slice(0, 3));
}

// source: PDF .md roles table "Airline Moderator"; Excel FLT-03 actor
test("only airline moderators open the page", async () => {
  await page();
  expect(requireUser.mock.calls).toEqual([[["airline_moderator"]]]);
});

// source: Excel FLT-02 (only airports from the list), GEN-05 (10 per page): every page is offered
test("the airports of every page of the list are offered", async () => {
  answerPages([["CAI", "DXB"], ["JFK"]]);
  await showLoaded();
  expect(backendFetch.mock.calls).toEqual([["/api/airports?page=1"], ["/api/airports?page=2"]]);
  expect(await offeredAirports()).toEqual(["CAI", "DXB", "JFK"]);
});

// source: Excel FLT-03 (create a flight)
test("the form creates a flight", async () => {
  answerPages([["CAI", "DXB"]]);
  await showLoaded();
  expect(screen.queryByRole("button", { name: "Create flight" })).not.toBeNull();
});

// source: Excel GEN-16 error feedback with recovery
test.each([
  ["the backend cannot be reached", () => backendFetch.mockRejectedValue(new Error("not reachable"))],
  ["the backend answers 500", () => backendFetch.mockResolvedValue(Response.json({ items: [airport("CAI")], totalPages: 1 }, { status: 500 }))],
  [
    "a later page fails",
    () => backendFetch
      .mockResolvedValueOnce(Response.json({ items: [airport("CAI")], totalPages: 2 }))
      .mockResolvedValueOnce(new Response("", { status: 500 })),
  ],
])("when %s, an error and a reload link are shown and no form", async (_case, arrange) => {
  arrange();
  await showLoaded();
  expect(screen.queryByText("We couldn't load the airport list. Check your connection and try again.")).not.toBeNull();
  expect(screen.getByRole("link", { name: "Reload airport list" }).getAttribute("href")).toBe("/airline/flights/new");
  expect(screen.queryByRole("button", { name: "Create flight" })).toBeNull();
});

// source: Excel GEN-04 empty state
test("without airports an empty state with a reload link is shown and no form", async () => {
  answerPages([[]]);
  await showLoaded();
  expect(screen.queryByRole("heading", { name: "No airports available" })).not.toBeNull();
  expect(screen.getByRole("link", { name: "Reload airport list" }).getAttribute("href")).toBe("/airline/flights/new");
  expect(screen.queryByRole("button", { name: "Create flight" })).toBeNull();
});

// source: Excel ACC-13 (a moderator manages exactly one airline); an account without one gets a message
test("an account without an airline sees a message and nothing is loaded", async () => {
  render(await page({ ...MODERATOR, airlineId: null }));
  expect(
    screen.queryByText("This airline moderator account is not linked to an airline. Contact your administrator to correct the account."),
  ).not.toBeNull();
  expect(backendFetch).not.toHaveBeenCalled();
});

// source: Excel GEN-16 loading feedback
test("a loading state is shown while the airports load", async () => {
  render(suspenseOf(await page())!.props.fallback);
  expect(screen.queryByRole("status", { name: "Loading airports" })).not.toBeNull();
});

// source: Excel GEN-14 "return to previous pages or cancel actions"
test("the page is titled Create flight and leads back to all flights", async () => {
  render(await page({ ...MODERATOR, airlineId: null }));
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Create flight");
  expect(screen.getByRole("link", { name: "All flights" }).getAttribute("href")).toBe("/airline/flights");
});

// source: spec section 1 (dashboards are not indexed)
test("search engines do not index the page", () => {
  expect(metadata).toEqual({ title: "Create flight", robots: { index: false } });
});

// source: Excel ACC-15 "deactivate ... an airline"; Q0 (one behavior on every airline page, F-fe-airline-2); Khaled
// decision 2026-12-04 "Block all pages, but keep reservations" (only the bookings page P-39 stays open)
test("a deactivated airline sees the deactivated message instead of the form", async () => {
  airlineIsActive.mockResolvedValueOnce(false);
  answerPages([["CAI", "DXB"]]);
  await showLoaded();
  expect(airlineIsActive.mock.calls).toEqual([["a1"]]);
  expect(screen.queryByRole("heading", { level: 2, name: "Your airline is deactivated" })).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Create flight" })).toBeNull();
});
