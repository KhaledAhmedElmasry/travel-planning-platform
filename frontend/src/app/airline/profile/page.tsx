// P-35 My airline: /airline/profile
// Part: T5 Airline dashboard
// Requirements: FLT-01, GEN-08
// Endpoints: GET, PATCH /api/airlines/{id}
// Rendering: Dynamic SSR + Client Components. Source: .md section 9 "Admin / Moderator Dashboards"; Client Components for the interactive form, as section 9 says "where browser-side interactivity is required".
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-35). Use a shell and kit components (frontend/README.md).
import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ErrorState } from "@/components/app/error-state";
import { PageHeader } from "@/components/app/page-header";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AirlineDeactivated } from "@/components/app/airline/airline-deactivated";
import { AirlineProfileForm, type AirlineProfile } from "@/components/app/airline/airline-profile-form";
import { backendJson } from "@/lib/server/backend";
import { getUnreadCount, requireUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "My airline", robots: { index: false } };

async function ProfileData({ airlineId }: { airlineId: string }) {
  let airline: AirlineProfile | null = null;
  let loadFailed = false;
  try {
    airline = await backendJson<AirlineProfile>(`/api/airlines/${encodeURIComponent(airlineId)}`);
  } catch {
    loadFailed = true;
  }

  if (loadFailed) {
    return (
      <>
        <ErrorState
          title="Unable to load airline profile"
          message="We couldn't load the airline profile. Check your connection and try again."
        />
        <div className="mt-2 flex justify-center">
          <Button asChild variant="outline">
            <Link href="/airline/profile">Try again</Link>
          </Button>
        </div>
      </>
    );
  }

  if (!airline) return <AirlineDeactivated />;

  return <AirlineProfileForm initial={airline} />;
}

function ProfileSkeleton() {
  return (
    <div className="grid max-w-2xl gap-6" role="status" aria-label="Loading airline profile">
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-40 w-full" />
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
        title="My airline"
        description="View and update your airline's name, code, and logo."
      />
      {!user.airlineId ? (
        <ErrorState
          title="Airline not assigned"
          message="This moderator account is not assigned to an airline, so its profile cannot be loaded."
        />
      ) : (
        <Suspense fallback={<ProfileSkeleton />}>
          <ProfileData airlineId={user.airlineId} />
        </Suspense>
      )}
    </DashboardShell>
  );
}
