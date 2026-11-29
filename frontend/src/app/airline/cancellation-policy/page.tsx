// P-41 Cancellation policy: /airline/cancellation-policy
// Part: T5 Airline dashboard
// Requirements: FLT-09
// Endpoints: GET, PATCH /api/airlines/{id}; PUT /api/airlines/{id}/cancellation-policy
// Rendering: Dynamic SSR + Client Components. Source: .md section 9 "Admin / Moderator Dashboards"; Client Components for the interactive form, as section 9 says "where browser-side interactivity is required".
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-41). Use a shell and kit components (frontend/README.md).
import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ErrorState } from "@/components/app/error-state";
import { PageHeader } from "@/components/app/page-header";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AirlineDeactivated } from "@/components/app/airline/airline-deactivated";
import { CancellationPolicyForm } from "@/components/app/airline/cancellation-policy-form";
import { backendJson } from "@/lib/server/backend";
import { getUnreadCount, requireUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Cancellation policy", robots: { index: false } };

type AirlineCancellationPolicy = {
  cancellationTiers: { daysBefore: number; refundPercentage: number }[];
};

async function PolicyData({ airlineId }: { airlineId: string }) {
  let airline: AirlineCancellationPolicy | null = null;
  let loadFailed = false;
  try {
    airline = await backendJson<AirlineCancellationPolicy>(
      `/api/airlines/${encodeURIComponent(airlineId)}`,
    );
  } catch {
    loadFailed = true;
  }

  if (loadFailed) {
    return (
      <>
        <ErrorState
          title="Unable to load cancellation policy"
          message="We couldn't load the airline's cancellation policy. Check your connection and try again."
        />
        <div className="mt-2 flex justify-center">
          <Button asChild variant="outline">
            <Link href="/airline/cancellation-policy">Try again</Link>
          </Button>
        </div>
      </>
    );
  }

  if (!airline) return <AirlineDeactivated />;

  return <CancellationPolicyForm airlineId={airlineId} initialTiers={airline.cancellationTiers} />;
}

function PolicySkeleton() {
  return (
    <div className="grid max-w-2xl gap-6" role="status" aria-label="Loading cancellation policy">
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-48 w-full" />
      <Skeleton className="h-10 w-36" />
    </div>
  );
}

export default async function Page() {
  const user = await requireUser(["airline_moderator"]);
  const unread = await getUnreadCount();

  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      <PageHeader
        title="Cancellation policy"
        description="Set the refund percentages that apply at different numbers of days before departure."
      />
      {!user.airlineId ? (
        <ErrorState
          title="Airline not assigned"
          message="This moderator account is not assigned to an airline, so its cancellation policy cannot be loaded."
        />
      ) : (
        <Suspense fallback={<PolicySkeleton />}>
          <PolicyData airlineId={user.airlineId} />
        </Suspense>
      )}
    </DashboardShell>
  );
}
