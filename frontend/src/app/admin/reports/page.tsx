// P-52 Reports: /admin/reports
// Part: T7 Admin dashboard
// Requirements: GEN-09, GEN-10
// Endpoints: GET /api/admin/reports; PATCH /api/admin/reports/{id}; DELETE /api/admin/content/{type}/{id}; PATCH /api/admin/content/{type}/{id}/hide; PATCH /api/admin/content/{type}/{id}/unhide
// Rendering: Dynamic SSR + Client Components. Source: .md section 9 "Admin / Moderator Dashboards"; Client Components for the interactive form, as section 9 says "where browser-side interactivity is required".
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-52). Use a shell and kit components (frontend/README.md).
import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportsList, type ReportListData } from "@/components/app/admin/reports-list";
import { PageHeader } from "@/components/app/page-header";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { backendJson } from "@/lib/server/backend";
import { getUnreadCount, requireUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Reports", robots: { index: false } };

type SearchParams = { page?: string | string[] };

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function requestedPage(searchParams: SearchParams): number {
  const page = Number(first(searchParams.page));
  return Number.isInteger(page) && page > 0 ? page : 1;
}

function reportsPath(page: number): string {
  const params = new URLSearchParams({ status: "open", page: String(page) });
  return `/api/admin/reports?${params.toString()}`;
}

function ReportsLoading() {
  return (
    <div className="grid gap-6" aria-label="Loading reports">
      <Skeleton className="h-80 w-full" />
    </div>
  );
}

type ReportsResult = { reports: ReportListData } | { errorMessage: string };

const LOAD_ERROR = "We couldn't load reports. Please try again.";

async function loadReports(page: number): Promise<ReportsResult> {
  try {
    const reports = await backendJson<ReportListData>(reportsPath(page));
    return reports ? { reports } : { errorMessage: LOAD_ERROR };
  } catch {
    // The raw request and status stay out of the UI (GEN-16: understandable error messages).
    return { errorMessage: LOAD_ERROR };
  }
}

async function ReportsContent({ page }: { page: number }) {
  const result = await loadReports(page);
  return "reports" in result ? <ReportsList reports={result.reports} /> : <ReportsList errorMessage={result.errorMessage} />;
}

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser(["admin"]);
  const page = requestedPage(await searchParams);
  const unread = await getUnreadCount();

  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      <div className="grid gap-6">
        <PageHeader title="Reports" />
        <Suspense fallback={<ReportsLoading />}>
          <ReportsContent page={page} />
        </Suspense>
      </div>
    </DashboardShell>
  );
}
