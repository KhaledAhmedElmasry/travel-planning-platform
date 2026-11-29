// P-39 Flight bookings: /airline/flights/[id]/bookings
// Part: T5 Airline dashboard
// Requirements: FLT-29
// Endpoints: GET /api/flights/{id}/bookings; GET /api/flights/{id}/passengers/export
// Rendering: Dynamic SSR. Source: .md section 9 "Admin / Moderator Dashboards".
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-39). Use a shell and kit components (frontend/README.md).
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DataTable } from "@/components/app/data-table";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { PageHeader } from "@/components/app/page-header";
import { PaginationBar } from "@/components/app/pagination-bar";
import { PassengerCsvButton } from "@/components/app/airline/passenger-csv-button";
import { StatusBadge } from "@/components/app/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { backendJson } from "@/lib/server/backend";
import { getUnreadCount, requireUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Flight bookings", robots: { index: false } };

type BookingStatus = "confirmed" | "cancelled";
type CabinClass = "economy" | "premium_economy" | "business" | "first";

type FlightManifestItem = {
  id: string;
  reference: string | null;
  passengerNames: string[];
  cabinClass: CabinClass;
  seats: number;
  status: BookingStatus;
};

type FlightManifest = {
  items: FlightManifestItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  seatsRemaining: { cabinClass: CabinClass; seatsRemaining: number }[];
};

type SearchParams = Record<string, string | string[] | undefined>;

function singleValue(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function cabinLabel(cabinClass: CabinClass): string {
  return cabinClass.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function BookingsLoading() {
  return (
    <div className="grid gap-3" aria-label="Loading flight bookings" role="status">
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
    </div>
  );
}

function BookingsError({ flightId, message }: { flightId: string; message: string }) {
  return (
    <>
      <ErrorState message={message} />
      <div className="flex justify-center">
        <Button asChild variant="outline">
          <Link href={`/airline/flights/${encodeURIComponent(flightId)}/bookings`}>Try again</Link>
        </Button>
      </div>
    </>
  );
}

async function Manifest({ flightId, page }: { flightId: string; page: number }) {
  const query = new URLSearchParams({ page: String(page) });
  let data: FlightManifest | null;
  try {
    data = await backendJson<FlightManifest>(
      `/api/flights/${encodeURIComponent(flightId)}/bookings?${query.toString()}`,
    );
  } catch {
    return (
      <BookingsError
        flightId={flightId}
        message="We couldn't load these bookings. The flight ID may be invalid, or the service may be temporarily unavailable."
      />
    );
  }

  if (!data) {
    return (
      <BookingsError
        flightId={flightId}
        message="This flight is unavailable or you don't have permission to view its bookings."
      />
    );
  }

  return (
    <>
      <section aria-labelledby="seats-remaining-heading" className="mb-6 rounded-xl border border-border bg-card p-4 sm:p-5">
        <h2 id="seats-remaining-heading" className="text-lg font-semibold">Seats remaining</h2>
        {data.seatsRemaining.length ? (
          <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {data.seatsRemaining.map((cabin) => (
              <div key={cabin.cabinClass} className="rounded-lg border border-border bg-muted p-3">
                <dt className="text-sm text-muted-foreground">{cabinLabel(cabin.cabinClass)}</dt>
                <dd className="mt-1 text-xl font-semibold tabular">{cabin.seatsRemaining}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">No cabin inventory is configured for this flight.</p>
        )}
      </section>

      <DataTable
        caption="Flight bookings and passengers"
        rows={data.items}
        rowKey={(booking) => booking.id}
        empty={
          <EmptyState
            title="No bookings found"
            line="This flight has no bookings on this page."
            description="Confirmed and cancelled bookings will appear here."
            compact
          />
        }
        columns={[
          {
            header: "Reference",
            cell: (booking) => <span className="font-semibold">{booking.reference ?? "—"}</span>,
          },
          {
            header: "Passenger names",
            cell: (booking) => booking.passengerNames.length ? booking.passengerNames.join(", ") : "—",
          },
          { header: "Cabin", cell: (booking) => cabinLabel(booking.cabinClass) },
          { header: "Seats", cell: (booking) => booking.seats, align: "end" },
          {
            header: "Status",
            cell: (booking) => <StatusBadge kind="booking" status={booking.status} />,
          },
        ]}
      />
      <PaginationBar
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        totalPages={data.totalPages}
        hrefFor={(nextPage) => `/airline/flights/${encodeURIComponent(flightId)}/bookings?page=${nextPage}`}
        className="mt-4"
      />
    </>
  );
}

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const user = await requireUser(["airline_moderator"]);
  const [unread, route, query] = await Promise.all([getUnreadCount(), params, searchParams]);
  const rawPage = singleValue(query.page);
  const page = rawPage === undefined ? 1 : Number(rawPage);
  const pageError = query.page !== undefined && (
    rawPage === undefined || !/^\d+$/.test(rawPage) || !Number.isSafeInteger(page) || page < 1
  );

  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      <PageHeader
        title="Flight bookings"
        description="Review the passengers, booking status, and remaining seats for this flight."
        back={{ href: "/airline/flights", label: "All flights" }}
        actions={user.airlineId ? <PassengerCsvButton flightId={route.id} /> : undefined}
      />
      {!user.airlineId ? (
        <ErrorState message="This airline moderator account is not linked to an airline. Contact your administrator to correct the account." />
      ) : pageError ? (
        <ErrorState message="Page must be a whole number greater than or equal to 1. Return to the first page and try again." />
      ) : (
        <Suspense fallback={<BookingsLoading />}>
          <Manifest flightId={route.id} page={page} />
        </Suspense>
      )}
    </DashboardShell>
  );
}
