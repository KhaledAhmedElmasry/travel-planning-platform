// Booking and payment status on the booking details pages (P-21 flights, P-23 hotels).
// source: Requirements UPDATED.xlsx Mandatory GEN-11 "Pending Payment -> Confirmed -> Completed" (booking status) and
// PAY-01 "The booking is confirmed only after the backend verifies that the PaymentIntent succeeded" (payment status).
// While both are pending they say the same thing, so only the booking status is shown (team leader, 6 Dec 2026).
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { BookingStatusSection } from "./booking-status";

afterEach(cleanup);

test("a booking waiting for payment shows 'Pending payment' once, without a second 'Payment pending' badge", () => {
  render(<BookingStatusSection status="pending_payment" payment={{ status: "pending" }} refund={null} />);
  expect(screen.getByText("Pending payment")).toBeTruthy();
  expect(screen.queryByText("Payment pending")).toBeNull();
});

test("a paid booking shows both the booking status and the payment status", () => {
  render(<BookingStatusSection status="confirmed" payment={{ status: "succeeded" }} refund={null} />);
  expect(screen.getByText("Confirmed")).toBeTruthy();
  expect(screen.getByText("Paid")).toBeTruthy();
});

test("a failed payment is still shown while the booking waits for payment", () => {
  render(<BookingStatusSection status="pending_payment" payment={{ status: "failed" }} refund={null} />);
  expect(screen.getByText("Pending payment")).toBeTruthy();
  expect(screen.getByText("Payment failed")).toBeTruthy();
});
