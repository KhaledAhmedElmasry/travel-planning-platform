// ReportsList
// Part: T7 Admin dashboard
// Requirements: GEN-09, GEN-10
// Used by: P-52
// Spec: MILESTONE2_FRONTEND_SPEC.md sections 3 and 6. Build it from kit parts (design-system/yallaway/MASTER.md 6.2).
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { DataTable } from "@/components/app/data-table";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { PaginationBar } from "@/components/app/pagination-bar";
import { Button } from "@/components/ui/button";
import { ApiError, apiFetch } from "@/lib/api";
import { formatDate } from "@/lib/format";

type ContentType = "post" | "comment" | "review" | "itinerary";
type Report = {
  id: string;
  contentType: ContentType;
  contentPreview?: string;
  content?: { preview?: string };
  reason?: string;
  reporter?: { name?: string; email?: string };
  date?: string;
  createdAt?: string;
};

export type ReportListData = {
  items: Report[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

type ReportsListProps = { reports?: ReportListData; errorMessage?: string };
type ResolveAction = "dismiss" | "hide" | "delete";

function pageHref(page: number): string {
  return `/admin/reports?page=${page}`;
}

function successMessage(action: ResolveAction): string {
  if (action === "dismiss") return "Report dismissed.";
  if (action === "hide") return "Content hidden.";
  return "Content deleted.";
}

function reportDate(report: Report): string {
  const date = report.date ?? report.createdAt;
  return date ? formatDate(date) : "—";
}

export function ReportsList({ reports, errorMessage }: ReportsListProps) {
  const router = useRouter();
  const [busyReportId, setBusyReportId] = useState<string | null>(null);

  useEffect(() => {
    if (reports && reports.items.length === 0 && reports.page > 1 && reports.totalPages > 0) {
      router.replace(pageHref(Math.min(reports.page - 1, reports.totalPages)));
    }
  }, [reports, router]);

  async function resolveReport(report: Report, action: ResolveAction, keepDialogOpen = false): Promise<void> {
    setBusyReportId(report.id);
    try {
      await apiFetch(`/api/admin/reports/${report.id}`, { method: "PATCH", json: { action } });
      toast.success(successMessage(action));
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "We couldn't resolve this report. Please try again.");
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
        // The report is stale: reload the list and let the confirmation close (it would act on a closed report).
        router.refresh();
        return;
      }
      if (keepDialogOpen) throw error;
    } finally {
      setBusyReportId(null);
    }
  }

  if (!reports) {
    return (
      <ErrorState
        title="Could not load reports"
        message={errorMessage ?? "We couldn't load reports. Please try again."}
        onRetry={() => router.refresh()}
      />
    );
  }

  const disabled = busyReportId !== null;

  return (
    <div className="grid gap-6">
      <DataTable
        caption="Open reports"
        rows={reports.items}
        rowKey={(report) => report.id}
        columns={[
          { header: "Content type", cell: (report) => report.contentType },
          {
            header: "Content preview",
            cell: (report) => report.contentPreview ?? report.content?.preview ?? "—",
          },
          { header: "Reason", cell: (report) => report.reason ?? "—" },
          {
            header: "Reporter",
            cell: (report) => (
              <div>
                <p>{report.reporter?.name ?? "—"}</p>
                <p className="text-sm text-muted-foreground">{report.reporter?.email ?? "—"}</p>
              </div>
            ),
          },
          { header: "Date", cell: reportDate },
          {
            header: "Actions",
            cell: (report) => (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={disabled}
                  loading={busyReportId === report.id}
                  onClick={() => void resolveReport(report, "dismiss")}
                >
                  Dismiss
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  loading={busyReportId === report.id}
                  onClick={() => void resolveReport(report, "hide")}
                >
                  Hide content
                </Button>
                <ConfirmDialog
                  trigger={
                    <Button type="button" size="sm" variant="destructive" disabled={disabled}>
                      Delete content
                    </Button>
                  }
                  title="Delete this content?"
                  description="The content will be deleted. This cannot be undone."
                  confirmLabel="Delete content"
                  onConfirm={() => resolveReport(report, "delete", true)}
                />
              </div>
            ),
          },
        ]}
        empty={<EmptyState title="No open reports" />}
      />
      <PaginationBar
        page={reports.page}
        totalPages={reports.totalPages}
        total={reports.total}
        pageSize={reports.pageSize}
        hrefFor={pageHref}
      />
    </div>
  );
}
