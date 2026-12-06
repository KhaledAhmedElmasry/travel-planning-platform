// P-16 client part (PAY-01, PAY-02). A booking whose policies are not accepted yet (the user left the
// booking wizard before the policy step, then came back with "Continue payment") shows the policy step
// first; the card form appears only after acceptance, because the backend refuses payment until then.
// A cancelled or completed booking opened by URL says it no longer waits for payment.
// Faked: fetch (backend), Stripe's React library (external service), the Next.js router.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { BookingPolicies } from "@/components/app/checkout/policy-acceptance";

vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: ReactNode }) => children,
  CardElement: () => <div data-testid="card-element" />,
  useStripe: () => ({ confirmCardPayment: vi.fn() }),
  useElements: () => ({ getElement: () => null }),
}));
vi.mock("@stripe/stripe-js", () => ({ loadStripe: () => Promise.resolve(null) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { NoLongerPayable, PaymentClient } from "./payment-client";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// source: openapi BookingPoliciesResponse (GET /api/bookings/{type}/{id}/policies)
const policies = (acceptedAt: string | null): BookingPolicies => ({
  bookingType: "hotel",
  bookingId: "h1",
  currency: "USD",
  acceptedAt,
  policies: {
    bookingType: "hotel",
    hotel: { id: "x", name: "Nile View Hotel" },
    cancellationTiers: [{ daysBefore: 3, refundPercentage: 100 }],
    checkInTime: "14:00",
    checkOutTime: "12:00",
  },
});

const base = {
  bookingType: "hotel" as const,
  bookingId: "h1",
  amount: 30000,
  currency: "USD",
  holdExpiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
};

// source: Excel PAY-02 - "Payment is blocked until the user accepts the policies"
test("policies not accepted yet: the policy step shows and the card form waits for the acceptance", async () => {
  const fetchMock = vi.fn().mockResolvedValue(json(200, { acceptedAt: "2026-11-26T10:00:00.000Z" }));
  vi.stubGlobal("fetch", fetchMock);
  render(<PaymentClient {...base} policies={policies(null)} />);

  expect(screen.getByRole("region", { name: /Nile View Hotel policies/ })).toBeTruthy();
  expect(screen.queryByTestId("card-element")).toBeNull();

  fireEvent.click(screen.getByRole("checkbox", { name: "I have read and accept these policies" }));

  expect(await screen.findByTestId("card-element")).toBeTruthy();
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("/api/bookings/hotel/h1/accept-policies");
  expect(init.method).toBe("POST");
  expect(JSON.parse(init.body as string)).toEqual({ accepted: true });
});

test("policies already accepted: the card form shows straight away, no policy step", () => {
  render(<PaymentClient {...base} policies={policies("2026-11-26T09:55:00.000Z")} />);

  expect(screen.getByTestId("card-element")).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
});

// source: Excel PAY-02 - the acceptance checkbox only unblocks payment; Excel FLT-22/HTL-18 - an expired hold
// cannot be paid any more; Excel GEN-15 - efficient workflows without unnecessary steps.
// An Expired booking reaches P-16 with no hold left (page.tsx passes the epoch as holdExpiresAt).
test("an expired booking whose policies were never accepted shows the expired hold, no policy step", () => {
  render(<PaymentClient {...base} holdExpiresAt={new Date(0).toISOString()} policies={policies(null)} />);

  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("region", { name: /Nile View Hotel policies/ })).toBeNull();
  expect(screen.getByText("Your hold has expired, so this booking can no longer be paid.")).toBeTruthy();
});

// source: Excel FLT-22/HTL-18 - the hold lasts 10 minutes, then the booking can no longer be paid (boundary: just ran out)
test("a Pending Payment booking whose hold ran out a second ago skips the policy step too", () => {
  render(<PaymentClient {...base} holdExpiresAt={new Date(Date.now() - 1000).toISOString()} policies={policies(null)} />);

  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.getByText("Your hold has expired, so this booking can no longer be paid.")).toBeTruthy();
});

// source: Excel FLT-22 (Mandatory row 31) / HTL-18 (row 50) - "If payment does not succeed within the hold, the
// booking becomes Expired"; PAY-01 (row 56) - pay "within its hold period". Shown the same way as an expired hold at
// page open (tests above, G20 decision). Faked: the clock (vitest fake timers).
test("the hold runs out while the policy step is open: the policy step goes away and the expired hold shows", () => {
  vi.useFakeTimers();
  try {
    render(<PaymentClient {...base} holdExpiresAt={new Date(Date.now() + 5000).toISOString()} policies={policies(null)} />);
    expect(screen.getByRole("checkbox", { name: "I have read and accept these policies" })).toBeTruthy();

    act(() => vi.advanceTimersByTime(4999));
    expect(screen.getByRole("checkbox", { name: "I have read and accept these policies" })).toBeTruthy();
    expect(screen.queryByText("Your hold has expired, so this booking can no longer be paid.")).toBeNull();

    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("region", { name: /Nile View Hotel policies/ })).toBeNull();
    expect(screen.getByText("Your hold has expired, so this booking can no longer be paid.")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

// source: Excel GEN-11 - Cancelled and Completed are final states, not payable
test("a cancelled booking opened by URL says it no longer waits for payment and links to its details", () => {
  render(<NoLongerPayable bookingType="flight" bookingId="b1" status="cancelled" />);

  expect(screen.getByText("This booking is no longer waiting for payment.")).toBeTruthy();
  expect(screen.getByText(/cancelled/i)).toBeTruthy();
  expect(screen.getByRole("link", { name: "View booking details" }).getAttribute("href")).toBe("/bookings/flights/b1");
  expect(screen.queryByText(/hold expired/i)).toBeNull();
});
