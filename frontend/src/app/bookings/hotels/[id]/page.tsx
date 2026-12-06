// P-23 Hotel reservation details: /bookings/hotels/[id]
// Part: Lead (foundation)
// Requirements: HTL-20, HTL-21, HTL-23, PAY-03
// Endpoints: GET /api/hotel-bookings/{id} (includes the user's review, HTL-23); POST /api/hotel-bookings/{id}/cancel; POST /api/hotel-bookings/{id}/review; PATCH, DELETE /api/reviews/{id}; GET /api/refunds/{id}
// Rendering: Dynamic SSR. Source: .md section 9 "User Booking Pages"; the cancel dialog and the review section are Client Components.
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-23). Use a shell and kit components (frontend/README.md).
// The reservation is read with the visitor's session: another user's reservation answers 404 (ACC-11).
// The refund status (PAY-03) is read with GET /api/refunds/{id} (latestRefund(), team leader 25 Nov);
// after a cancel the page is re-rendered (router.refresh()).
// GEN-16 (Khaled decision 2026-12-04 Q-G26-1 (c)): the reservation is read before the Suspense boundary, so an unknown
// or malformed id answers a real HTTP 404; the refund loads behind the skeleton.
import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/app/page-header";
import { AppShell } from "@/components/layout/app-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { getBooking } from "@/lib/server/booking";
import { latestRefund } from "@/lib/server/refund";
import { getUnreadCount, requireUser } from "@/lib/server/session";
import { HotelBookingDetails, type HotelBookingDetailsData } from "@/components/app/bookings/hotel-booking-details";

export const metadata: Metadata = { title: "Hotel reservation", robots: { index: false } };

async function ReservationDetails({ booking }: { booking: HotelBookingDetailsData }) {
  const refund = await latestRefund(booking.refund);
  return <HotelBookingDetails booking={{ ...booking, refund }} />;
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser(["user"]);
  const [booking, unread] = await Promise.all([
    getBooking<HotelBookingDetailsData>("hotel", id),
    getUnreadCount(),
  ]);
  if (!booking) notFound();

  return (
    <AppShell user={user} unreadNotifications={unread}>
      <div className="max-w-3xl">
        <PageHeader title="Hotel reservation" back={{ href: "/bookings?type=hotels&tab=upcoming", label: "My bookings" }} />
        <Suspense fallback={<Skeleton className="h-64 w-full" role="status" aria-label="Loading hotel reservation" />}>
          <ReservationDetails booking={booking} />
        </Suspense>
      </div>
    </AppShell>
  );
}
