// - Airline overview: /airline
// Part: Lead (foundation)
// Requirements: ACC-04 (role home), ACC-15 (deactivated airline)
// Endpoints: GET /api/airlines/{id}/flights; GET /api/airlines/{id} (active check)
// Rendering: Dynamic SSR. Source: .md section 9 "Admin / Moderator Dashboards".
// Spec: MILESTONE2_FRONTEND_SPEC.md section 2, Airline Moderator row. The moderator's airline is
// `airlineId` from GET /api/auth/me (ACC-13).
// GEN-16: the flights load inside <Suspense> with a skeleton, as on the other airline pages.
import { Suspense } from "react";
import type { Metadata } from "next";
import { AirlineDeactivated } from "@/components/app/airline/airline-deactivated";
import { PageHeader } from "@/components/app/page-header";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { allPages } from "@/lib/all-pages";
import { airlineIsActive } from "@/lib/server/airline-status";
import { backendJson } from "@/lib/server/backend";
import { getUnreadCount, requireUser } from "@/lib/server/session";
import { AirlineOverview, type AirlineFlight } from "./airline-overview";

export const metadata: Metadata = { title: "Airline overview", robots: { index: false } };

async function OverviewData({ airlineId }: { airlineId: string }) {
  // A deactivated airline: blocked like every airline page except the bookings (F-fe-airline-2). Its flight list
  // answers 403, so it is asked for only when the airline is active.
  if (!(await airlineIsActive(airlineId))) return <AirlineDeactivated />;
  const flights = await allPages((page) =>
    backendJson<{ items: AirlineFlight[]; totalPages: number }>(
      `/api/airlines/${encodeURIComponent(airlineId)}/flights?status=scheduled&page=${page}`,
    ),
  );
  return <AirlineOverview flights={flights} />;
}

function OverviewSkeleton() {
  return (
    <div className="grid gap-6" role="status" aria-label="Loading airline overview">
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

export default async function Page() {
  const user = await requireUser(["airline_moderator"]);
  if (!user.airlineId) throw new Error("This moderator account has no airline");
  const unread = await getUnreadCount();

  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      <PageHeader title="Airline overview" />
      <Suspense fallback={<OverviewSkeleton />}>
        <OverviewData airlineId={user.airlineId} />
      </Suspense>
    </DashboardShell>
  );
}
