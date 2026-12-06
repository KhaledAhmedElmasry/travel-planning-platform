// P-16 Payment: /checkout/[type]/[bookingId]
// Part: Lead (foundation)
// Requirements: PAY-01, PAY-02
// Endpoints: GET /api/flight-bookings/{id}; GET /api/hotel-bookings/{id}; GET /api/bookings/{type}/{id}/policies; POST /api/bookings/{type}/{id}/accept-policies; POST /api/payments; POST /api/payments/{id}/retry; GET /api/payments/{id}
// Rendering: Dynamic SSR + Client Components. Not in .md section 9, decided by the team leader (23 Nov): per-user data read with the session cookie on every request, so it can't be cached for everyone; Stripe Elements must run in the browser so card data never reaches the backend (PAY-01).
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-16). Use a shell and kit components (frontend/README.md).
// The booking is read with the visitor's session (GET /api/{flight|hotel}-bookings/{id}): another
// user's booking answers 404 (ACC-11). A confirmed booking goes straight to P-17; a cancelled or completed
// one says it no longer waits for payment. Policies not accepted yet are accepted here first (PAY-02).
// GEN-16 (Khaled decision 2026-12-04 Q-G26-1 (c)): the booking is read before the Suspense boundary, so an unknown or
// malformed id answers a real HTTP 404; the policies load behind the skeleton.
import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/app/page-header";
import { AppShell } from "@/components/layout/app-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { backendJson } from "@/lib/server/backend";
import { getBooking } from "@/lib/server/booking";
import { getUnreadCount, requireUser } from "@/lib/server/session";
import type { BookingPolicies } from "@/components/app/checkout/policy-acceptance";
import { NoLongerPayable, PaymentClient } from "./payment-client";

export const metadata: Metadata = { title: "Payment", robots: { index: false } };

type Booking = { status: string; totalAmount: number; currency: string; holdExpiresAt: string | null };

async function PaymentStep({ type, bookingId, booking }: { type: "flight" | "hotel"; bookingId: string; booking: Booking }) {
  const policies = await backendJson<BookingPolicies>(`/api/bookings/${type}/${encodeURIComponent(bookingId)}/policies`);
  return (
    <PaymentClient
      bookingType={type}
      bookingId={bookingId}
      amount={booking.totalAmount}
      currency={booking.currency}
      // expired bookings have no hold left: the panel shows "Search again"
      holdExpiresAt={booking.holdExpiresAt ?? new Date(0).toISOString()}
      policies={policies}
    />
  );
}

export default async function Page({ params }: { params: Promise<{ type: string; bookingId: string }> }) {
  const { type, bookingId } = await params;
  if (type !== "flight" && type !== "hotel") notFound();
  const user = await requireUser(["user"]);
  const booking = await getBooking<Booking>(type, bookingId);
  if (!booking) notFound();
  if (booking.status === "confirmed") redirect(`/checkout/${type}/${bookingId}/done`);
  const final = booking.status === "cancelled" || booking.status === "completed" ? booking.status : null;
  const payable = final === null;

  return (
    <AppShell user={user} unreadNotifications={await getUnreadCount()}>
      <div className="grid max-w-xl gap-6">
        <PageHeader title="Payment" />
        {payable ? (
          <Suspense fallback={<Skeleton className="h-64 w-full" role="status" aria-label="Loading payment" />}>
            <PaymentStep type={type} bookingId={bookingId} booking={booking} />
          </Suspense>
        ) : (
          <NoLongerPayable bookingType={type} bookingId={bookingId} status={final!} />
        )}
      </div>
    </AppShell>
  );
}
