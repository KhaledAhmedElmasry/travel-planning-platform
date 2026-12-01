// Report filters of P-52 (GEN-10), shared by the server page and the client ReportsList
// (a plain module: the server page cannot call a function exported from a "use client" file).
/** The URL filters of P-52 (openapi GET /api/admin/reports: status, contentType, page). */
export type ReportFilters = {
  page: number;
  status: string;
  contentType: string;
};

/** status is always sent (the page defaults it to open); contentType only when one type is chosen. */
export function reportsQuery(filters: ReportFilters, page = filters.page): string {
  const params = new URLSearchParams({ status: filters.status });
  if (filters.contentType) params.set("contentType", filters.contentType);
  params.set("page", String(page));
  return params.toString();
}

/** A P-52 page link; the default status (open) and "every type" stay out of the URL. */
export function reportsHref(filters: ReportFilters, page: number): string {
  const params = new URLSearchParams();
  if (filters.status !== "open") params.set("status", filters.status);
  if (filters.contentType) params.set("contentType", filters.contentType);
  params.set("page", String(page));
  return `/admin/reports?${params.toString()}`;
}
