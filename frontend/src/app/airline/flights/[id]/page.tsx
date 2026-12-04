// P-38 Manage flight: /airline/flights/[id]
// Part: T5 Airline dashboard
// Requirements: FLT-04, FLT-05, FLT-06, FLT-30, ACC-15 (deactivated airline)
// Endpoints: GET /api/flights/{id}; GET /api/airlines/{id}/flights; GET /api/airports; PATCH /api/flights/{id}; POST /api/flights/{id}/cancel; POST /api/flights/{id}/cabins; PATCH /api/flights/{id}/cabins/{cabinId}; GET /api/airlines/{id} (active check)
// Rendering: Dynamic SSR + Client Components. Source: .md section 9 "Admin / Moderator Dashboards"; Client Components for interactive forms and actions.
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-38). Use a shell and kit components (frontend/README.md).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AirlineDeactivated } from "@/components/app/airline/airline-deactivated";
import { CabinsEditor, CancelFlightControl, type FlightCabin } from "@/components/app/airline/cabins-editor";
import { FlightForm, type FlightFormAirport } from "@/components/app/airline/flight-form";
import { LocalTime } from "@/components/app/local-time";
import { PageHeader } from "@/components/app/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/app/status-badge";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { allPages } from "@/lib/all-pages";
import { airlineIsActive } from "@/lib/server/airline-status";
import { backendFetch } from "@/lib/server/backend";
import { getUnreadCount, requireUser } from "@/lib/server/session";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/app/error-state";

export const metadata: Metadata = { title: "Manage flight", robots: { index: false } };

type FlightStatus = "scheduled" | "cancelled" | "departed";
type FlightDetailsAirport = Pick<FlightFormAirport, "iataCode" | "name" | "cityId" | "countryCode" | "timeZone">;
type FlightDetails = {
  id: string;
  flightNumber: string;
  status: FlightStatus;
  departureAirport: FlightDetailsAirport;
  arrivalAirport: FlightDetailsAirport;
  departureLocal: string;
  arrivalLocal: string;
  departureAt: string;
  arrivalAt: string;
};

type ManagedFlight = {
  id: string;
  flightNumber: string;
  departureAirport: string;
  arrivalAirport: string;
  departureTimeZone: string;
  arrivalTimeZone: string;
  departureLocal: string;
  arrivalLocal: string;
  departureAt: string;
  arrivalAt: string;
  durationMinutes: number;
  status: FlightStatus;
  cabins: FlightCabin[];
  hasBookings: boolean;
  currency: string;
};

type PageResponse<T> = { items: T[]; totalPages: number };

async function getAllPages<T>(urlForPage: (page: number) => string): Promise<T[]> {
  return allPages(async (page) => {
    const response = await backendFetch(urlForPage(page));
    if (!response.ok) throw new Error(`The service returned ${response.status}.`);
    return (await response.json()) as PageResponse<T>;
  });
}

function PageSkeleton() {
  return (
    <div className="grid gap-6" role="status" aria-label="Loading flight details">
      <Skeleton className="h-20 w-full" />
      <div className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 sm:p-6">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

function FlightLoadError({ message }: { message: string }) {
  return (
    <div className="grid gap-4">
      <ErrorState message={message} />
      <div className="flex justify-center">
        <Button asChild variant="outline"><Link href="/airline/flights">Back to all flights</Link></Button>
      </div>
    </div>
  );
}

/**
 * The flight and its entry in the airline's list, or an error message. Calls notFound() for an unknown flight (404),
 * a malformed id (400: this call has no query, so only the id can be wrong) and another airline's flight. The page
 * awaits this before its Suspense boundary, so these answer a real HTTP 404 (Khaled decision 1 Dec 2026; Next.js 16
 * docs, streaming guide "The HTTP contract").
 */
async function loadFlight(flightId: string, airlineId: string): Promise<{ details: FlightDetails; flight: ManagedFlight } | { error: string }> {
  let detailResponse: Response;
  try {
    detailResponse = await backendFetch(`/api/flights/${encodeURIComponent(flightId)}`);
  } catch {
    return { error: "We couldn't reach the flight service. Check your connection and try again." };
  }
  if (detailResponse.status === 404 || detailResponse.status === 400) notFound();
  if (!detailResponse.ok) return { error: "We couldn't load this flight. Check your connection and try again." };
  const details = (await detailResponse.json()) as FlightDetails;

  const date = /^\d{4}-\d{2}-\d{2}T/.test(details.departureLocal)
    ? details.departureLocal.slice(0, 10)
    : undefined;
  if (!date) return { error: "The flight response did not contain a valid local departure date." };

  let flights: ManagedFlight[];
  try {
    flights = await getAllPages<ManagedFlight>((page) =>
      `/api/airlines/${encodeURIComponent(airlineId)}/flights?from=${encodeURIComponent(date)}&to=${encodeURIComponent(date)}&page=${page}`,
    );
  } catch {
    return { error: "We couldn't load the airline's flight list. Check your connection and try again." };
  }

  const flight = flights.find((item) => item.id.toLowerCase() === flightId.toLowerCase());
  if (!flight) notFound();
  return { details, flight };
}

async function FlightContent({ details, flight }: { details: FlightDetails; flight: ManagedFlight }) {
  const scheduled = flight.status === "scheduled";
  let airports: FlightFormAirport[] = [];
  if (scheduled) {
    try {
      airports = await getAllPages<FlightFormAirport>((page) => `/api/airports?page=${page}`);
    } catch {
      return <FlightLoadError message="We couldn't load the airport list needed to edit this flight. Check your connection and try again." />;
    }
    if (airports.length === 0) return <FlightLoadError message="The airport list is empty, so flight route editing is unavailable." />;
  }
  return (
    <div className="grid gap-6">
      <PageHeader
        title={`Flight ${flight.flightNumber}`}
        description={`${details.departureAirport.name} (${details.departureAirport.iataCode}) to ${details.arrivalAirport.name} (${details.arrivalAirport.iataCode})`}
        back={{ href: "/airline/flights", label: "All flights" }}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={`/airline/flights/${encodeURIComponent(flight.id)}/bookings`}>View bookings</Link>
            </Button>
            {scheduled && <CancelFlightControl flightId={flight.id} />}
          </>
        }
      />

      <section className="grid gap-5 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 sm:p-6" aria-label="Flight details">
        <div className="grid gap-2">
          <p className="text-sm text-muted-foreground">Departure</p>
          <LocalTime iso={flight.departureAt} timeZone={details.departureAirport.timeZone} airport={details.departureAirport.iataCode} showDate />
          <p className="text-sm text-muted-foreground">{details.departureAirport.name}</p>
        </div>
        <div className="grid gap-2">
          <p className="text-sm text-muted-foreground">Arrival</p>
          <LocalTime iso={flight.arrivalAt} timeZone={details.arrivalAirport.timeZone} airport={details.arrivalAirport.iataCode} showDate />
          <p className="text-sm text-muted-foreground">{details.arrivalAirport.name}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <span className="font-semibold">Flight status</span>
          <StatusBadge kind="flight" status={flight.status} />
        </div>
      </section>

      {scheduled ? (
        <section className="grid gap-3" aria-labelledby="flight-schedule-heading">
          <div>
            <h2 id="flight-schedule-heading" className="text-xl font-semibold">Flight schedule</h2>
            <p className="mt-1 text-sm text-muted-foreground">Schedule changes notify passengers with Confirmed bookings.</p>
          </div>
          <FlightForm
            key={`${flight.id}-${flight.departureLocal}-${flight.arrivalLocal}`}
            mode="edit"
            flightId={flight.id}
            airports={airports}
            initial={{
              departureAirport: flight.departureAirport,
              arrivalAirport: flight.arrivalAirport,
              departureLocal: flight.departureLocal,
              arrivalLocal: flight.arrivalLocal,
            }}
            airportsLocked={flight.hasBookings}
          />
        </section>
      ) : (
        <p className="rounded-lg border border-border bg-muted p-4 text-sm text-muted-foreground">
          This {flight.status} flight is read-only. Only Scheduled flights can be edited or cancelled.
        </p>
      )}

      <CabinsEditor
        key={JSON.stringify(flight.cabins)}
        flightId={flight.id}
        cabins={flight.cabins}
        currency={flight.currency}
        editable={scheduled}
      />
    </div>
  );
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser(["airline_moderator"]);
  const unread = await getUnreadCount();
  const { id } = await params;
  // A deactivated airline: blocked like every airline page except the bookings (F-fe-airline-2). Asked first,
  // because the flight's GET answers 404 for a deactivated airline.
  if (user.airlineId && !(await airlineIsActive(user.airlineId))) {
    return (
      <DashboardShell user={user} unreadNotifications={unread}>
        <PageHeader title="Manage flight" back={{ href: "/airline/flights", label: "All flights" }} />
        <AirlineDeactivated />
      </DashboardShell>
    );
  }
  // Before the Suspense boundary, so notFound() answers HTTP 404; the airports still load behind the skeleton.
  const loaded = user.airlineId ? await loadFlight(id, user.airlineId) : null;

  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      {!loaded ? (
        <FlightLoadError message="This airline moderator account is not linked to an airline." />
      ) : "error" in loaded ? (
        <FlightLoadError message={loaded.error} />
      ) : (
        <Suspense fallback={<PageSkeleton />}>
          <FlightContent details={loaded.details} flight={loaded.flight} />
        </Suspense>
      )}
    </DashboardShell>
  );
}
