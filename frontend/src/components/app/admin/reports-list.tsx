// ReportsList
// Part: T7 Admin dashboard
// Requirements: GEN-09, GEN-10
// Used by: P-52
// Spec: MILESTONE2_FRONTEND_SPEC.md sections 3 and 6. Build it from kit parts (design-system/yallaway/MASTER.md 6.2).
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { DataTable } from "@/components/app/data-table";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { PaginationBar } from "@/components/app/pagination-bar";
import { HideContentDialog } from "@/components/app/shared/admin-content-actions";
import { StatusBadge, type StatusOf } from "@/components/app/status-badge";
import { Button } from "@/components/ui/button";
import { ApiError, apiFetch } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { CONTENT_TYPE_LABELS, reportsHref, type ReportFilters } from "./report-filters";

type ContentType = "post" | "comment" | "review" | "itinerary";
type Report = {
  id: string;
  contentType: ContentType;
  contentId?: string;
  contentPreview?: string;
  content?: { id?: string; preview?: string };
  postId?: string;
  hotelId?: string;
  reason?: string;
  status?: string;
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

type ReportsListProps = { reports?: ReportListData; errorMessage?: string; filters?: ReportFilters };
type ResolveAction = "dismiss" | "hide" | "delete";

function successMessage(action: ResolveAction): string {
  if (action === "dismiss") return "Report dismissed.";
  if (action === "hide") return "Content hidden.";
  return "Content deleted.";
}

/**
 * The page where an admin hides or deletes the content directly (GEN-10): the post (P-30), the itinerary,
 * the comments of the comment's post or the reviews of the review's hotel (Khaled decision 1 Dec 2026).
 * No postId or hotelId (the content or its parent no longer exists): no link.
 */
function contentHref(report: Report): string | null {
  if (report.contentType === "comment") return report.postId ? `/blog/${report.postId}#comments` : null;
  if (report.contentType === "review") return report.hotelId ? `/hotels/${report.hotelId}#hotel-reviews` : null;
  const id = report.contentId ?? report.content?.id;
  if (!id) return null;
  if (report.contentType === "post") return `/blog/${id}`;
  if (report.contentType === "itinerary") return `/itineraries/${id}`;
  return null;
}

function reportDate(report: Report): string {
  const date = report.date ?? report.createdAt;
  return date ? formatDate(date) : "—";
}

const OPEN_REPORTS: ReportFilters = { page: 1, status: "open", contentType: "" };

export function ReportsList({ reports, errorMessage, filters = OPEN_REPORTS }: ReportsListProps) {
  const router = useRouter();
  const pageHref = (page: number) => reportsHref(filters, page);
  // The report being resolved and the clicked action: only that button shows the spinner.
  const [busy, setBusy] = useState<{ reportId: string; action: ResolveAction } | null>(null);

  useEffect(() => {
    if (reports && reports.items.length === 0 && reports.page > 1 && reports.totalPages > 0) {
      router.replace(reportsHref(filters, Math.min(reports.page - 1, reports.totalPages)));
    }
  }, [reports, router, filters]);

  async function resolveReport(report: Report, action: ResolveAction, keepDialogOpen = false, note = ""): Promise<void> {
    setBusy({ reportId: report.id, action });
    try {
      // note: the optional hide reason (ResolveReportRequest.note), sent only when typed
      await apiFetch(`/api/admin/reports/${report.id}`, { method: "PATCH", json: note ? { action, note } : { action } });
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
      setBusy(null);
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

  const disabled = busy !== null;
  const showsOpen = filters.status === "open";
  const previewId = (report: Report) => `report-preview-${report.id}`;
  const spinning = (report: Report, action: ResolveAction) => busy?.reportId === report.id && busy.action === action;

  return (
    <div className="grid gap-6">
      <DataTable
        caption={showsOpen ? "Open reports" : "Reports"}
        rows={reports.items}
        rowKey={(report) => report.id}
        columns={[
          { header: "Content type", cell: (report) => CONTENT_TYPE_LABELS[report.contentType] ?? report.contentType },
          {
            header: "Content preview",
            cell: (report) => {
              const preview = report.contentPreview ?? report.content?.preview ?? "—";
              const href = contentHref(report);
              return (
                <span id={previewId(report)}>
                  {href ? (
                    <Link href={href} className="font-medium text-link hover:underline">
                      {preview}
                    </Link>
                  ) : (
                    preview
                  )}
                </span>
              );
            },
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
          { header: "Status", cell: (report) => (report.status ? <StatusBadge kind="report" status={report.status as StatusOf<"report">} /> : "—") },
          {
            header: "Actions",
            cell: (report) =>
              (report.status ?? "open") !== "open" ? (
                "—"
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={disabled}
                    loading={spinning(report, "dismiss")}
                    aria-describedby={previewId(report)}
                    onClick={() => void resolveReport(report, "dismiss")}
                  >
                    Dismiss
                  </Button>
                  <HideContentDialog
                    type={report.contentType}
                    trigger={
                      <Button type="button" size="sm" variant="outline" disabled={disabled} aria-describedby={previewId(report)}>
                        Hide content
                      </Button>
                    }
                    onHide={(reason) => resolveReport(report, "hide", true, reason)}
                  />
                  <ConfirmDialog
                    trigger={
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={disabled}
                        aria-describedby={previewId(report)}
                      >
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
        empty={<EmptyState title={showsOpen ? "No open reports" : "No reports match these filters"} />}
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
