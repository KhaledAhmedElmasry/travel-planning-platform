// P-49 Create moderator: /admin/moderators/new
// Part: T7 Admin dashboard
// Requirements: ACC-13
// Endpoints: POST /api/admin/moderators; GET /api/admin/providers; GET /api/countries; GET /api/cities
// Rendering: Dynamic SSR + Client Components. Source: .md section 9 "Admin / Moderator Dashboards"; Client Components for the interactive form, as section 9 says "where browser-side interactivity is required".
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-49). Use a shell and kit components (frontend/README.md).
// GEN-16: the country and city names load inside <Suspense> with a skeleton, as on the other admin pages.
import { Suspense } from "react";
import type { Metadata } from "next";
import { CreateModeratorForm } from "@/components/app/admin/create-moderator-form";
import { PageHeader } from "@/components/app/page-header";
import type { City, Country } from "@/components/app/search/hotel-search-form";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { allPages } from "@/lib/all-pages";
import { backendJson } from "@/lib/server/backend";
import { getUnreadCount, requireUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Create moderator", robots: { index: false } };

async function ModeratorFormData() {
  // Full city and country names for the hotel options (team leader 1 Dec); a failed list leaves the raw ids.
  const [countries, cities] = await Promise.all([
    allPages((p) => backendJson<{ items: Country[]; totalPages: number }>(`/api/countries?page=${p}`)).catch(() => []),
    allPages((p) => backendJson<{ items: City[]; totalPages: number }>(`/api/cities?page=${p}`)).catch(() => []),
  ]);

  return (
    <CreateModeratorForm
      countryNames={Object.fromEntries(countries.map((c) => [c.code, c.name]))}
      cityNames={Object.fromEntries(cities.map((c) => [c.cityId, c.name]))}
    />
  );
}

function FormSkeleton() {
  return (
    <div className="grid max-w-2xl gap-6" role="status" aria-label="Loading create moderator form">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-36" />
    </div>
  );
}

export default async function Page() {
  const user = await requireUser(["admin"]);
  const unread = await getUnreadCount();

  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      <div className="grid gap-6">
        <PageHeader title="Create moderator" />
        <Suspense fallback={<FormSkeleton />}>
          <ModeratorFormData />
        </Suspense>
      </div>
    </DashboardShell>
  );
}
