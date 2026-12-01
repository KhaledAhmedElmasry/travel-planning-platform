// P-49 Create moderator: /admin/moderators/new
// Part: T7 Admin dashboard
// Requirements: ACC-13
// Endpoints: POST /api/admin/moderators; GET /api/admin/providers; GET /api/countries; GET /api/cities
// Rendering: Dynamic SSR + Client Components. Source: .md section 9 "Admin / Moderator Dashboards"; Client Components for the interactive form, as section 9 says "where browser-side interactivity is required".
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-49). Use a shell and kit components (frontend/README.md).
import type { Metadata } from "next";
import { CreateModeratorForm } from "@/components/app/admin/create-moderator-form";
import { PageHeader } from "@/components/app/page-header";
import type { City, Country } from "@/components/app/search/hotel-search-form";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { allPages } from "@/lib/all-pages";
import { backendJson } from "@/lib/server/backend";
import { getUnreadCount, requireUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Create moderator", robots: { index: false } };

export default async function Page() {
  const user = await requireUser(["admin"]);
  // Full city and country names for the hotel options (team leader 1 Dec); a failed list leaves the raw ids.
  const [unread, countries, cities] = await Promise.all([
    getUnreadCount(),
    allPages((p) => backendJson<{ items: Country[]; totalPages: number }>(`/api/countries?page=${p}`)).catch(() => []),
    allPages((p) => backendJson<{ items: City[]; totalPages: number }>(`/api/cities?page=${p}`)).catch(() => []),
  ]);

  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      <div className="grid gap-6">
        <PageHeader title="Create moderator" />
        <CreateModeratorForm
          countryNames={Object.fromEntries(countries.map((c) => [c.code, c.name]))}
          cityNames={Object.fromEntries(cities.map((c) => [c.cityId, c.name]))}
        />
      </div>
    </DashboardShell>
  );
}
