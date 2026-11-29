// P-40 Baggage policy: /airline/baggage-policy
// Part: T5 Airline dashboard
// Requirements: FLT-08
// Endpoints: GET, PATCH /api/airlines/{id}; PUT /api/airlines/{id}/baggage-policy
// Rendering: Dynamic SSR + Client Components. Source: .md section 9 "Admin / Moderator Dashboards"; Client Components for the interactive form, as section 9 says "where browser-side interactivity is required".
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-40). Use a shell and kit components (frontend/README.md).
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ErrorState } from "@/components/app/error-state";
import { PageHeader } from "@/components/app/page-header";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { backendJson } from "@/lib/server/backend";
import { getUnreadCount, requireUser } from "@/lib/server/session";
import { BaggagePolicyForm, type BaggagePolicy } from "./baggage-policy-form";

export const metadata: Metadata = { title: "Baggage policy", robots: { index: false } };

type Airline = {
  baggagePolicy: BaggagePolicy;
};

function PolicyLoading() {
  return (
    <div className="grid max-w-xl gap-4" aria-label="Loading baggage policy" role="status">
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-11 w-32" />
    </div>
  );
}

function PolicyError({ message }: { message: string }) {
  return (
    <>
      <ErrorState message={message} />
      <div className="mt-2 flex justify-center">
        <Button asChild variant="outline">
          <Link href="/airline/baggage-policy">Try again</Link>
        </Button>
      </div>
    </>
  );
}

async function PolicyContent({ airlineId }: { airlineId: string }) {
  let airline: Airline | null;
  try {
    airline = await backendJson<Airline>(`/api/airlines/${encodeURIComponent(airlineId)}`);
  } catch {
    return <PolicyError message="We couldn't load your airline's baggage policy. Check your connection and try again." />;
  }

  if (!airline) {
    return <PolicyError message="Your airline's policy is unavailable. Refresh the page or try again later." />;
  }

  return <BaggagePolicyForm initialPolicy={airline.baggagePolicy} airlineId={airlineId} />;
}

export default async function Page() {
  const user = await requireUser(["airline_moderator"]);
  const unread = await getUnreadCount();

  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      <PageHeader
        title="Baggage policy"
        description="Set the price and per-passenger limit for extra bags on your airline's flights."
      />
      {!user.airlineId ? (
        <PolicyError message="This moderator account is not linked to an airline. Contact your administrator to correct the account." />
      ) : (
        <Suspense fallback={<PolicyLoading />}>
          <PolicyContent airlineId={user.airlineId} />
        </Suspense>
      )}
    </DashboardShell>
  );
}
