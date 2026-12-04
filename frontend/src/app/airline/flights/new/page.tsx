// P-37 Create flight: /airline/flights/new
// Part: T5 Airline dashboard
// Requirements: FLT-03, GEN-06, FLT-02, GEN-12, ACC-15 (deactivated airline)
// Endpoints: GET /api/airports; POST /api/flights; GET /api/airlines/{id} (active check)
// Rendering: Dynamic SSR + Client Components. Source: .md section 9 "Admin / Moderator Dashboards"; Client Components for the interactive form, as section 9 says "where browser-side interactivity is required".
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-37). Use a shell and kit components (frontend/README.md).
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { PageHeader } from "@/components/app/page-header";
import { AirlineDeactivated } from "@/components/app/airline/airline-deactivated";
import { FlightForm, type FlightFormAirport } from "@/components/app/airline/flight-form";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { allPages } from "@/lib/all-pages";
import { airlineIsActive } from "@/lib/server/airline-status";
import { backendFetch } from "@/lib/server/backend";
import { getUnreadCount, requireUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Create flight", robots: { index: false } };

type AirportList = { items: FlightFormAirport[]; totalPages: number };

function AirportsLoading() {
  return (
    <div className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:p-6" aria-label="Loading airports" role="status">
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-11 w-full" />
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
      <Skeleton className="h-11 w-36 justify-self-end" />
    </div>
  );
}

function AirportLoadError() {
  return (
    <>
      <ErrorState message="We couldn't load the airport list. Check your connection and try again." />
      <div className="flex justify-center">
        <Button asChild variant="outline">
          <Link href="/airline/flights/new">Reload airport list</Link>
        </Button>
      </div>
    </>
  );
}

async function AirportForm({ airlineId }: { airlineId: string }) {
  // A deactivated airline: blocked like every airline page except the bookings (F-fe-airline-2).
  if (!(await airlineIsActive(airlineId))) return <AirlineDeactivated />;

  let airports: FlightFormAirport[];
  try {
    airports = await allPages(async (page) => {
      const response = await backendFetch(`/api/airports?page=${page}`);
      if (!response.ok) throw new Error(`GET /api/airports failed with ${response.status}`);
      return (await response.json()) as AirportList;
    });
  } catch {
    return <AirportLoadError />;
  }

  if (airports.length === 0) {
    return (
      <EmptyState
        title="No airports available"
        line="There are no airports to choose from right now."
        description="The official airport list is required to create a flight. Try again later or contact your administrator."
        action={
          <Button asChild variant="outline">
            <Link href="/airline/flights/new">Reload airport list</Link>
          </Button>
        }
      />
    );
  }

  return <FlightForm mode="create" airports={airports} />;
}

export default async function Page() {
  const user = await requireUser(["airline_moderator"]);
  const unread = await getUnreadCount();

  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      <PageHeader
        title="Create flight"
        description="Choose airports from the official list and enter each date and time in that airport's local time zone."
        back={{ href: "/airline/flights", label: "All flights" }}
      />
      {!user.airlineId ? (
        <ErrorState message="This airline moderator account is not linked to an airline. Contact your administrator to correct the account." />
      ) : (
        <Suspense fallback={<AirportsLoading />}>
          <AirportForm airlineId={user.airlineId} />
        </Suspense>
      )}
    </DashboardShell>
  );
}
