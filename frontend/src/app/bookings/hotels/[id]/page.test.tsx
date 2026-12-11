// P-23 Hotel reservation details server page. The page is rendered directly (it is an async function); the session,
// the backend calls and the shell are faked. The details component is covered in hotel-booking-details.test.tsx.
import { cleanup, render, screen } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const getBooking = vi.hoisted(() => vi.fn());
const latestRefund = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/booking", () => ({ getBooking }));
vi.mock("@/lib/server/refund", () => ({ latestRefund }));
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
  for (const fn of [getBooking, latestRefund, requireUser, getUnreadCount]) fn.mockReset();
});

const USER = { id: "u1", name: "Mona", email: "m@x.io", role: "user", mustChangePassword: false };
// the refund in the details reply and the newer one from GET /api/refunds/{id} (contents opaque to the page)
const REFUND = { id: "r1", status: "requested" };
const UPDATED_REFUND = { id: "r1", status: "succeeded" };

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
}

const page = () => Page({ params: Promise.resolve({ id: "b1" }) });

// source: Excel GEN-16 (Mandatory row 104) "clear feedback for user actions, including loading ... states";
// Khaled decision 2026-12-04 Q-G26-1 (c): the refund loads behind a skeleton; label not in source (Q0)
test("a loading placeholder is shown while the refund loads", async () => {
  setup({ id: "b1", status: "cancelled", refund: REFUND });

  render(<>{suspense(await page())?.props.fallback}</>);

  expect(screen.queryByRole("status")?.getAttribute("aria-label")).toBe("Loading hotel reservation");
});

// source: Khaled decision 2026-12-04 Q-G26-1 (c) + 1 Dec "real 404 on every detail page": the reservation itself is read
// before the Suspense boundary; Excel ACC-11 (another user's reservation), GEN-13 (malformed id -> getBooking null)
test("an unknown or malformed reservation id makes the page itself call notFound()", async () => {
  setup(null);

  await expect(page()).rejects.toThrow("NEXT_NOT_FOUND");
  expect(getBooking.mock.calls).toEqual([["hotel", "b1"]]);
});

// source: page header (GET /api/refunds/{id} via latestRefund, PAY-03)
test("once loaded, the details show the latest refund", async () => {
  setup({ id: "b1", status: "cancelled", refund: REFUND });

  const child = suspense(await page())!.props.children;
  const details = (await (child.type as (p: unknown) => Promise<ReactElement<{ booking: { refund: unknown } }>>)(child.props));

  expect(latestRefund.mock.calls).toEqual([[REFUND]]);
  expect(details.props.booking.refund).toEqual(UPDATED_REFUND);
});
