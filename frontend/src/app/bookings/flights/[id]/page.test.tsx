// P-21 Flight booking details server page. The page is rendered directly (it is an async function); the session,
// the backend calls and the shell are faked. The details component is covered in flight-booking-details.test.tsx.
import { cleanup, render, screen } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const getBooking = vi.hoisted(() => vi.fn());
const latestRefund = vi.hoisted(() => vi.fn());
const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/booking", () => ({ getBooking }));
vi.mock("@/lib/server/refund", () => ({ latestRefund }));
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import Page from "./page";

afterEach(() => {
  cleanup();
  for (const fn of [getBooking, latestRefund, backendJson, requireUser, getUnreadCount]) fn.mockReset();
});

const USER = { id: "u1", name: "Mona", email: "m@x.io", role: "user", mustChangePassword: false };
// the refund in the details reply and the newer one from GET /api/refunds/{id} (contents opaque to the page)
const REFUND = { id: "r1", status: "requested" };
const UPDATED_REFUND = { id: "r1", status: "succeeded" };
const SEATS = { cabinClass: "economy", seats: [] };

type Boundary = ReactElement<{ fallback: ReactNode; children: ReactElement }>;

function suspense(node: ReactNode): Boundary | null {
  if (!isValidElement(node)) return null;
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (el.type === Suspense) return el as Boundary;
  const kids = el.props.children;
  for (const kid of Array.isArray(kids) ? kids : [kids]) {
    const found = suspense(kid);
    if (found) return found;
  }
  return null;
}

function setup(booking: unknown) {
  requireUser.mockResolvedValue(USER);
  getUnreadCount.mockResolvedValue(0);
  getBooking.mockResolvedValue(booking);
  latestRefund.mockResolvedValue(UPDATED_REFUND);
  backendJson.mockResolvedValue(SEATS);
}

const page = () => Page({ params: Promise.resolve({ id: "b1" }) });

// source: Excel GEN-16 (Mandatory row 104) "clear feedback for user actions, including loading ... states";
// Khaled decision 2026-12-04 Q-G26-1 (c): the refund and seat map load behind a skeleton; label not in source (Q0)
test("a loading placeholder is shown while the refund and seat map load", async () => {
  setup({ id: "b1", status: "confirmed", refund: REFUND });

  render(<>{suspense(await page())?.props.fallback}</>);

  expect(screen.queryByRole("status")?.getAttribute("aria-label")).toBe("Loading flight booking");
});

// source: Khaled decision 2026-12-04 Q-G26-1 (c) + 1 Dec "real 404 on every detail page": the booking itself is read
// before the Suspense boundary; Excel ACC-11 (another user's booking), GEN-13 (malformed id -> getBooking null)
test("an unknown or malformed booking id makes the page itself call notFound()", async () => {
  setup(null);

  await expect(page()).rejects.toThrow("NEXT_NOT_FOUND");
  expect(getBooking.mock.calls).toEqual([["flight", "b1"]]);
});

// source: page header (GET /api/refunds/{id} via latestRefund, PAY-03; GET /api/flight-bookings/{id}/seats, FLT-28)
test("once loaded, the details get the latest refund and, for a confirmed booking, the seat map", async () => {
  setup({ id: "b1", status: "confirmed", refund: REFUND });

  const child = suspense(await page())!.props.children;
  const details = (await (child.type as (p: unknown) => Promise<ReactElement<{ booking: { refund: unknown }; seatMap: unknown }>>)(child.props));

  expect(latestRefund.mock.calls).toEqual([[REFUND]]);
  expect(backendJson.mock.calls).toEqual([["/api/flight-bookings/b1/seats"]]);
  expect(details.props.booking.refund).toEqual(UPDATED_REFUND);
  expect(details.props.seatMap).toEqual(SEATS);
});

// source: page code comment "FLT-28 seat map: a Confirmed booking can choose seats" (Excel FLT-28); statuses from
// Excel GEN-11 (Pending Payment, Confirmed, Cancelled, Completed, Expired)
test.each(["cancelled", "completed", "expired"])("a %s booking does not read the seat map", async (status) => {
  setup({ id: "b1", status, refund: null });

  const child = suspense(await page())!.props.children;
  const details = (await (child.type as (p: unknown) => Promise<ReactElement<{ seatMap: unknown }>>)(child.props));

  expect(backendJson.mock.calls).toEqual([]);
  expect(details.props.seatMap).toBe(null);
});
