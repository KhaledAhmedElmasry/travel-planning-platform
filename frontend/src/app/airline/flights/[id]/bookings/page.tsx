// P-39 Flight bookings: /airline/flights/[id]/bookings
// Part: T5 Airline dashboard
// Requirements: FLT-29; Q21/Q24 (moderator cancels a booking or edits its passenger names); ACC-15 (a deactivated airline keeps this page, with a notice)
// Endpoints: GET /api/flights/{id}/bookings; GET /api/airlines/{id} (active check); GET /api/flights/{id}/passengers/export;
//   POST /api/flights/{id}/bookings/{bookingId}/cancel; PATCH /api/flights/{id}/bookings/{bookingId}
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
import { FlightBookingActions } from "@/components/app/airline/flight-booking-actions";
import { PassengerCsvButton } from "@/components/app/airline/passenger-csv-button";
import { StatusBadge } from "@/components/app/status-badge";
import { CABIN_LABEL_FALLBACK as CABIN_LABEL } from "@/components/app/checkout/cabin-labels";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { airlineIsActive } from "@/lib/server/airline-status";
import { backendJson } from "@/lib/server/backend";
import { getUnreadCount, requireUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Flight bookings", robots: { index: false } };

type BookingStatus = "confirmed" | "completed" | "cancelled";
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

function bookingsHref(flightId: string, page = 1): string {
  return `/airline/flights/${encodeURIComponent(flightId)}/bookings${page > 1 ? `?page=${page}` : ""}`;
}

/** The manifest; null = missing flight, another airline's or a deactivated airline (404, 403); "failed" = anything else. */
async function loadManifest(flightId: string, page: number): Promise<FlightManifest | null | "failed"> {
  const query = new URLSearchParams({ page: String(page) });
  try {
    return await backendJson<FlightManifest>(
      `/api/flights/${encodeURIComponent(flightId)}/bookings?${query.toString()}`,
    );
  } catch {
    return "failed";
  }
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

function BookingsError({ href, message }: { href: string; message: string }) {
  return (
    <>
      <ErrorState message={message} />
      <div className="flex justify-center">
        <Button asChild variant="outline">
          <Link href={href}>Try again</Link>
        </Button>
      </div>
    </>
  );
}

type ManifestProps = { flightId: string; page: number; manifest: ReturnType<typeof loadManifest>; active: Promise<boolean> };

/** The export button, only for a flight that loaded: the export refuses the same flights as the manifest. */
async function ExportAction({ flightId, manifest }: Pick<ManifestProps, "flightId" | "manifest">) {
  const data = await manifest;
  return data && data !== "failed" ? <PassengerCsvButton flightId={flightId} /> : null;
}

async function Manifest({ flightId, page, manifest, active }: ManifestProps) {
  const [data, airlineActive] = await Promise.all([manifest, active]);
  if (data === "failed") {
    return (
      <BookingsError
        href={bookingsHref(flightId, page)}
        message="We couldn't load these bookings. The flight ID may be invalid, or the service may be temporarily unavailable."
      />
    );
  }

  if (!data) {
    return (
      <BookingsError
        href={bookingsHref(flightId, page)}
        message="This flight is unavailable or you don't have permission to view its bookings."
      />
    );
  }

  return (
    <>
      {/* A deactivated airline keeps this page (Khaled decisions 2026-12-04, F-fe-airline-2): its moderator can still
          export, edit and cancel the existing bookings. The notice is above the list, its empty state and a page past
          the end alike. */}
      {!airlineActive && (
        <p role="status" className="mb-4 rounded-lg border border-border bg-muted px-4 py-2 text-sm">
          Your airline is deactivated. You can still manage its existing bookings.
        </p>
      )}
      <section aria-labelledby="seats-remaining-heading" className="mb-6 rounded-xl border border-border bg-card p-4 sm:p-5">
        <h2 id="seats-remaining-heading" className="text-lg font-semibold">Seats remaining</h2>
        {data.seatsRemaining.length ? (
          <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {data.seatsRemaining.map((cabin) => (
              <div key={cabin.cabinClass} className="rounded-lg border border-border bg-muted p-3">
                <dt className="text-sm text-muted-foreground">{CABIN_LABEL[cabin.cabinClass]}</dt>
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
          data.total > 0 ? (
            // Past the last page (e.g. ?page=99).
            <EmptyState
              title="This page is empty"
              action={
                <Button asChild>
                  <Link href={bookingsHref(flightId)}>Go to page 1</Link>
                </Button>
              }
            />
          ) : (
            <EmptyState
              title="No bookings found"
              description="Confirmed, completed and cancelled bookings will appear here."
              compact
            />
          )
        }
        columns={[
          {
            header: "Reference",
            cell: (booking) => <span className="font-semibold">{booking.reference ?? "—"}</span>,
          },
          {
            header: "Passenger names",
            // Wraps: the names of a group on one line would push the other columns out of the table.
            cell: (booking) => (
              <div className="min-w-48 whitespace-normal">
                {booking.passengerNames.length ? booking.passengerNames.join(", ") : "—"}
              </div>
            ),
          },
          { header: "Cabin", cell: (booking) => CABIN_LABEL[booking.cabinClass] },
          { header: "Seats", cell: (booking) => booking.seats, align: "end" },
          {
            header: "Status",
            cell: (booking) => <StatusBadge kind="booking" status={booking.status} />,
          },
          {
            // Q21/Q24, GEN-11: only a Confirmed booking can be cancelled or edited.
            header: "Actions",
            cell: (booking) =>
              booking.status === "confirmed" ? <FlightBookingActions flightId={flightId} booking={booking} /> : "—",
            align: "end",
          },
        ]}
      />
      {data.items.length > 0 && (
        <PaginationBar
          page={data.page}
          pageSize={data.pageSize}
          total={data.total}
          totalPages={data.totalPages}
          hrefFor={(nextPage) => bookingsHref(flightId, nextPage)}
          className="mt-4"
        />
      )}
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
  const airlineId = pageError ? undefined : user.airlineId;
  const manifest = airlineId ? loadManifest(route.id, page) : undefined;
  const active = airlineId ? airlineIsActive(airlineId) : undefined;

  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      <PageHeader
        title="Flight bookings"
        description="Review the passengers, booking status, and remaining seats for this flight."
        back={{ href: "/airline/flights", label: "All flights" }}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={`/airline/flights/${encodeURIComponent(route.id)}`}>Manage flight</Link>
            </Button>
            {manifest && (
              // The same key as the list: without it this boundary holds the page change until the bookings came.
              <Suspense key={page} fallback={<Skeleton className="h-11 w-54" />}>
                <ExportAction flightId={route.id} manifest={manifest} />
              </Suspense>
            )}
          </>
        }
      />
      {!user.airlineId ? (
        <ErrorState message="This airline moderator account is not linked to an airline. Contact your administrator to correct the account." />
      ) : !manifest || !active ? (
        <BookingsError
          href={bookingsHref(route.id)}
          message="Page must be a whole number greater than or equal to 1. Return to the first page and try again."
        />
      ) : (
        <Suspense key={page} fallback={<BookingsLoading />}>
          <Manifest flightId={route.id} page={page} manifest={manifest} active={active} />
        </Suspense>
      )}
    </DashboardShell>
  );
}
