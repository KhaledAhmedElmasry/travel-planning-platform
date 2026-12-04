// P-16 Payment server page. The page is rendered directly (it is an async function); the session, the backend calls,
// the shell and the payment client are faked. The payment client is covered in payment-client.test.tsx.
import { cleanup, render, screen } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const getBooking = vi.hoisted(() => vi.fn());
const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/booking", () => ({ getBooking }));
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("./payment-client", () => ({ PaymentClient: () => null, NoLongerPayable: () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  },
}));

import Page from "./page";

afterEach(() => {
  cleanup();
  for (const fn of [getBooking, backendJson, requireUser, getUnreadCount]) fn.mockReset();
});

const USER = { id: "u1", name: "Mona", email: "m@x.io", role: "user", mustChangePassword: false };
// openapi BookingPolicies (contents opaque to the page)
const POLICIES = { acceptedAt: null, cancellation: [], baggage: null };
const HELD = { status: "pending_payment", totalAmount: 25000, currency: "EGP", holdExpiresAt: "2027-03-01T10:15:00.000Z" };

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
  backendJson.mockResolvedValue(POLICIES);
}

const page = (type = "flight") => Page({ params: Promise.resolve({ type, bookingId: "b1" }) });

// source: Excel GEN-16 (Mandatory row 104) "clear feedback for user actions, including loading ... states";
// Khaled decision 2026-12-04 Q-G26-1 (c): the provider policies load behind a skeleton; label not in source (Q0)
test("a loading placeholder is shown while the provider policies load", async () => {
  setup(HELD);

  render(<>{suspense(await page())?.props.fallback}</>);

  expect(screen.queryByRole("status")?.getAttribute("aria-label")).toBe("Loading payment");
});

// source: Khaled decision 2026-12-04 Q-G26-1 (c) + 1 Dec "real 404 on every detail page": the booking itself is read
// before the Suspense boundary; Excel ACC-11 (another user's booking), GEN-13 (malformed id -> getBooking null)
test("an unknown or malformed booking id makes the page itself call notFound()", async () => {
  setup(null);

  await expect(page("hotel")).rejects.toThrow("NEXT_NOT_FOUND");
  expect(getBooking.mock.calls).toEqual([["hotel", "b1"]]);
});

// source: page header (route /checkout/[type]/... is for flight or hotel bookings)
test("a booking type other than flight or hotel makes the page call notFound() without reading a booking", async () => {
  setup(HELD);

  await expect(page("car")).rejects.toThrow("NEXT_NOT_FOUND");
  expect(getBooking).not.toHaveBeenCalled();
});

// source: page header "GET /api/bookings/{type}/{id}/policies" (Excel PAY-02 policies accepted before payment)
test("once loaded, the payment step gets the booking's policies", async () => {
  setup(HELD);

  const child = suspense(await page())!.props.children;
  const client = (await (child.type as (p: unknown) => Promise<ReactElement<Record<string, unknown>>>)(child.props));

  expect(backendJson.mock.calls).toEqual([["/api/bookings/flight/b1/policies"]]);
  expect(client.props).toEqual({
    bookingType: "flight",
    bookingId: "b1",
    amount: 25000,
    currency: "EGP",
    holdExpiresAt: "2027-03-01T10:15:00.000Z",
    policies: POLICIES,
  });
});

// source: Excel GEN-11 final states; page header "a cancelled or completed one says it no longer waits for payment"
test("a cancelled booking reads no policies and has nothing to load", async () => {
  setup({ ...HELD, status: "cancelled" });

  const tree = await page();

  expect(suspense(tree)).toBe(null);
  expect(backendJson).not.toHaveBeenCalled();
});
