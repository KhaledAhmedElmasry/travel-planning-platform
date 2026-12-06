// P-52 Reports: /admin/reports
// Part: T7 Admin dashboard
// Requirements: GEN-09, GEN-10
// Endpoints: GET /api/admin/reports; PATCH /api/admin/reports/{id} (in ReportsList)
// Rendering: Dynamic SSR + Client Components. Source: .md section 9 "Admin / Moderator Dashboards"; Client Components for the interactive form, as section 9 says "where browser-side interactivity is required".
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-52). Use a shell and kit components (frontend/README.md).
import type { Metadata } from "next";
import { Suspense } from "react";
import { CONTENT_TYPE_LABELS, reportsQuery, type ReportFilters } from "@/components/app/admin/report-filters";
import { ReportsList, type ReportListData } from "@/components/app/admin/reports-list";
import { FormField } from "@/components/app/form-field";
import { PageHeader } from "@/components/app/page-header";
import { statusLabel, type StatusOf } from "@/components/app/status-badge";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { backendJson } from "@/lib/server/backend";
import { getUnreadCount, requireUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Reports", robots: { index: false } };

type SearchParams = { page?: string | string[]; status?: string | string[]; contentType?: string | string[] };
// openapi ReportStatus (`status` defaults to `open`) and ContentType (no `contentType` = every type).
const STATUSES = ["open", "dismissed", "content_hidden", "content_deleted"];
const CONTENT_TYPES = ["post", "comment", "review", "itinerary"];

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function reportFilters(searchParams: SearchParams): ReportFilters {
  const page = Number(first(searchParams.page));
  const status = first(searchParams.status);
  const contentType = first(searchParams.contentType);
  return {
    page: Number.isInteger(page) && page > 0 ? page : 1,
    status: STATUSES.includes(status) ? status : "open",
    contentType: CONTENT_TYPES.includes(contentType) ? contentType : "",
  };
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

async function loadReports(filters: ReportFilters): Promise<ReportsResult> {
  try {
    const reports = await backendJson<ReportListData>(`/api/admin/reports?${reportsQuery(filters)}`);
    return reports ? { reports } : { errorMessage: LOAD_ERROR };
  } catch {
    // The raw request and status stay out of the UI (GEN-16: understandable error messages).
    return { errorMessage: LOAD_ERROR };
  }
}

async function ReportsContent({ filters }: { filters: ReportFilters }) {
  const result = await loadReports(filters);
  return "reports" in result ? (
    <ReportsList reports={result.reports} filters={filters} />
  ) : (
    <ReportsList errorMessage={result.errorMessage} />
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser(["admin"]);
  const filters = reportFilters(await searchParams);
  const unread = await getUnreadCount();

  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      <div className="grid gap-6">
        <PageHeader title="Reports" />
        <form key={`${filters.contentType}-${filters.status}`} method="get" className="grid gap-4 sm:grid-cols-3">
          <FormField label="Content type" name="contentType">
            <Select name="contentType" defaultValue={filters.contentType || "all"}>
              <SelectTrigger aria-label="Content type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                {CONTENT_TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {CONTENT_TYPE_LABELS[type]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Status" name="status">
            <Select name="status" defaultValue={filters.status}>
              <SelectTrigger aria-label="Status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUSES.map((status) => (
                  <SelectItem key={status} value={status}>
                    {statusLabel("report", status as StatusOf<"report">)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <div className="flex items-end gap-2">
            <Button type="submit">Apply</Button>
            <Button variant="outline" asChild>
              <a href="/admin/reports">Clear filters</a>
            </Button>
          </div>
        </form>
        <Suspense fallback={<ReportsLoading />}>
          <ReportsContent filters={filters} />
        </Suspense>
      </div>
    </DashboardShell>
  );
}
