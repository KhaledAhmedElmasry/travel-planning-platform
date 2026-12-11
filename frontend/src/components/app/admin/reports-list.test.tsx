// P-52 ReportsList (GEN-09, GEN-10): the open reports, the Dismiss / Hide content / Delete content
// resolutions and the delete confirmation. The backend (apiFetch), the router and the toasts are faked.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const apiFetch = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), apiFetch }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("sonner", () => ({ toast }));

import { ApiError } from "@/lib/api";
import { ReportsList, type ReportListData } from "./reports-list";

afterEach(() => {
  cleanup();
  apiFetch.mockReset();
  Object.values(router).forEach((fn) => fn.mockClear());
  Object.values(toast).forEach((fn) => fn.mockClear());
});

// source: openapi ReportItem examples (id, contentType, contentPreview, reporter Mona Adel, reason)
const REPORT = {
  id: "665f1c2a9b1e8a00123400b2",
  contentType: "post" as const,
  contentPreview: "A short preview of the reported content",
  reporter: { name: "Mona Adel", email: "mona@example.com" },
  reason: "Inappropriate or abusive content",
};
// source: openapi ContentType enum (post, comment, review, itinerary)
const COMMENT_REPORT = { ...REPORT, id: "665f1c2a9b1e8a00123400b3", contentType: "comment" as const, contentPreview: "Spam link" };
const ONE_PAGE: ReportListData = { items: [REPORT, COMMENT_REPORT], page: 1, pageSize: 10, total: 2, totalPages: 1 };
const PATH = `/api/admin/reports/${REPORT.id}`;

function show(reports: ReportListData = ONE_PAGE) {
  render(<ReportsList reports={reports} />);
}
function rowOf(text: string) {
  return screen.getByText(text).closest("tr")!;
}
function conflict(status: 404 | 409, message: string, error = status === 404 ? "NOT_FOUND" : "CONFLICT") {
  return new ApiError(status, { statusCode: status, error, message });
}

// ---------- List (GEN-10, GEN-05) ----------

// source: Excel GEN-10 "view the list of open reports"; openapi ReportItem (contentType, contentPreview, reason, reporter name and email);
// label "Post" (capitalised): Excel GEN-17 consistency + Q0 ANSWER (replaced: was the raw value "post", F-fe-admin-2)
test("each report row shows its content type, preview, reason and reporter", () => {
  show();
  const row = rowOf("A short preview of the reported content");
  expect(within(row).getByText("Post")).toBeTruthy();
  expect(within(row).getByText("Inappropriate or abusive content")).toBeTruthy();
  expect(within(row).getByText("Mona Adel")).toBeTruthy();
  expect(within(row).getByText("mona@example.com")).toBeTruthy();
});

// source: openapi ReportItem.content "same values as contentType, contentId and contentPreview"
test("a report that only has content.preview still shows the preview", () => {
  show({ ...ONE_PAGE, items: [{ ...REPORT, contentPreview: undefined, content: { preview: "Nested preview text" } }], total: 1 });
  expect(screen.getByText("Nested preview text")).toBeTruthy();
});

// source: Excel GEN-10 (an empty list of open reports is a valid list); Excel GEN-16 (clear feedback)
test("no open reports shows an empty state instead of a table row", () => {
  show({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 });
  expect(screen.queryByText("Inappropriate or abusive content")).toBeNull();
  expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
});

// source: Excel GEN-05 "paginate every list longer than 10 rows (page size 10)"
test("11 open reports (2 pages) show the pagination bar", () => {
  show({ ...ONE_PAGE, total: 11, totalPages: 2 });
  expect(screen.getByRole("navigation", { name: "Pagination" })).toBeTruthy();
});

// source: Excel GEN-05 "longer than 10 rows" (boundary: exactly 10 rows is one page)
test("10 open reports (1 page) show no pagination bar", () => {
  show({ ...ONE_PAGE, total: 10, totalPages: 1 });
  expect(screen.queryByRole("navigation", { name: "Pagination" })).toBeNull();
});

// source: Excel GEN-16 "error messages and recovery options"
test("a failed list shows the error with a retry that reloads the page", () => {
  render(<ReportsList errorMessage="We couldn't load reports. Please try again." />);
  expect(screen.getByRole("alert").textContent).toContain("We couldn't load reports. Please try again.");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

// ---------- Resolve (GEN-10, openapi PATCH /api/admin/reports/{id} ResolveReportRequest) ----------

// source: Excel GEN-10 "resolve each by dismissing it"; openapi ResolveReportRequest action enum "dismiss"
test("Dismiss sends PATCH /api/admin/reports/{id} with action dismiss and reloads the list", async () => {
  apiFetch.mockResolvedValue({ ...REPORT, status: "dismissed" });
  show();
  fireEvent.click(within(rowOf(REPORT.contentPreview)).getByRole("button", { name: "Dismiss" }));
  await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
  expect(apiFetch.mock.calls).toEqual([[PATH, { method: "PATCH", json: { action: "dismiss" } }]]);
  expect(toast.success).toHaveBeenCalledTimes(1);
});

function hideDialogButton(dialog: HTMLElement, name: string) {
  return within(dialog).getAllByRole("button").find((b) => b.textContent === name)!;
}

// source: Excel GEN-10 "hiding the content"; openapi ResolveReportRequest action enum "hide"; Excel GEN-17 + Q0 ANSWER
// (consistent): Hide content from a report opens the same dialog as the direct hide (AdminContentActions: title,
// "Only its author and admins will see it.", optional reason up to 500). REPLACED (F-fe-admin-6): the old test
// pinned a one-click hide without the dialog.
test("Hide content asks first with an optional reason, then sends action hide and reloads the list", async () => {
  apiFetch.mockResolvedValue({ ...REPORT, status: "content_hidden" });
  show();
  fireEvent.click(within(rowOf(REPORT.contentPreview)).getByRole("button", { name: "Hide content" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByRole("heading", { name: "Hide this post?" })).toBeTruthy();
  expect(dialog.textContent).toContain("Only its author and admins will see it.");
  expect((within(dialog).getByRole("textbox", { name: /Reason/ }) as HTMLTextAreaElement).maxLength).toBe(500);
  expect(apiFetch).not.toHaveBeenCalled();

  fireEvent.click(hideDialogButton(dialog, "Hide post"));
  await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
  expect(apiFetch.mock.calls).toEqual([[PATH, { method: "PATCH", json: { action: "hide" } }]]);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

// source: openapi ResolveReportRequest note (optional, max 500, resolve-report.dto.ts); the reason typed in the
// hide dialog is the report's note (sent to the author in the hide notification); trimmed as on the direct hide (Q0)
test("a reason typed in the hide dialog is sent trimmed as the note", async () => {
  apiFetch.mockResolvedValue({ ...REPORT, status: "content_hidden" });
  show();
  fireEvent.click(within(rowOf("Spam link")).getByRole("button", { name: "Hide content" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByRole("heading", { name: "Hide this comment?" })).toBeTruthy();
  fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), { target: { value: "  Spam links  " } });
  fireEvent.click(hideDialogButton(dialog, "Hide comment"));
  await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
  expect(apiFetch.mock.calls[0]).toEqual([`/api/admin/reports/${COMMENT_REPORT.id}`, { method: "PATCH", json: { action: "hide", note: "Spam links" } }]);
});

// source: Excel GEN-16 (error feedback) + Q0 ANSWER (consistent with the direct hide and the delete confirmation):
// a refused hide keeps the dialog open with the typed reason to retry or go back
test("a 400 on hide shows the backend message and keeps the hide dialog open", async () => {
  apiFetch.mockRejectedValue(new ApiError(400, { statusCode: 400, error: "BAD_REQUEST", message: "note must not exceed 500 characters" }));
  show();
  fireEvent.click(within(rowOf(REPORT.contentPreview)).getByRole("button", { name: "Hide content" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), { target: { value: "Off topic" } });
  fireEvent.click(hideDialogButton(dialog, "Hide post"));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("note must not exceed 500 characters"));
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect((within(screen.getByRole("dialog")).getByRole("textbox", { name: /Reason/ }) as HTMLTextAreaElement).value).toBe("Off topic");
  expect(router.refresh).not.toHaveBeenCalled();
});

// source: Excel GEN-03 "ask for confirmation before destructive actions (delete, cancel)"
test("Delete content asks for confirmation first and sends nothing when the admin backs out", async () => {
  show();
  fireEvent.click(within(rowOf(REPORT.contentPreview)).getByRole("button", { name: "Delete content" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(apiFetch).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Go back" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(apiFetch).not.toHaveBeenCalled();
});

// source: Excel GEN-10 "deleting it"; Excel GEN-03; openapi ResolveReportRequest action enum "delete"
test("confirming the deletion sends action delete, closes the confirmation and reloads the list", async () => {
  apiFetch.mockResolvedValue({ ...REPORT, status: "content_deleted" });
  show();
  fireEvent.click(within(rowOf(REPORT.contentPreview)).getByRole("button", { name: "Delete content" }));
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete content" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(apiFetch.mock.calls).toEqual([[PATH, { method: "PATCH", json: { action: "delete" } }]]);
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

// source: openapi PATCH /api/admin/reports/{id} path parameter Id (each row resolves its own report)
test("each row resolves its own report", async () => {
  apiFetch.mockResolvedValue({});
  show();
  fireEvent.click(within(rowOf("Spam link")).getByRole("button", { name: "Dismiss" }));
  await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
  expect(apiFetch.mock.calls[0][0]).toBe(`/api/admin/reports/${COMMENT_REPORT.id}`);
});

// ---------- Errors (openapi 400 / 404 / 409, Excel GEN-16) ----------

// source: openapi PATCH /api/admin/reports/{id} 409 example "The report is already resolved."; Excel GEN-16
test("a 409 on Dismiss shows the backend message and reloads the list", async () => {
  apiFetch.mockRejectedValue(conflict(409, "The report is already resolved."));
  show();
  fireEvent.click(within(rowOf(REPORT.contentPreview)).getByRole("button", { name: "Dismiss" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("The report is already resolved."));
  expect(router.refresh).toHaveBeenCalledTimes(1);
  expect(toast.success).not.toHaveBeenCalled();
});

// source: openapi PATCH /api/admin/reports/{id} 404 example "Report not found."; Excel GEN-16
// REPLACED (F-fe-admin-6): the hide is now confirmed in the hide dialog, which closes on a stale report
test("a 404 on Hide content shows the backend message, reloads the list and closes the hide dialog", async () => {
  apiFetch.mockRejectedValue(conflict(404, "Report not found."));
  show();
  fireEvent.click(within(rowOf(REPORT.contentPreview)).getByRole("button", { name: "Hide content" }));
  fireEvent.click(hideDialogButton(await screen.findByRole("dialog"), "Hide post"));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Report not found."));
  expect(router.refresh).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

// source: openapi 409 example "The report is already resolved."; Excel GEN-16 (the stale delete
// confirmation must not stay open for a report that is no longer open)
test("a 409 on the delete confirmation shows the backend message, reloads the list and closes the confirmation", async () => {
  apiFetch.mockRejectedValue(conflict(409, "The report is already resolved."));
  show();
  fireEvent.click(within(rowOf(REPORT.contentPreview)).getByRole("button", { name: "Delete content" }));
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete content" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("The report is already resolved."));
  expect(router.refresh).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

// source: openapi PATCH /api/admin/reports/{id} 400 ValidationError; Excel GEN-16 "understandable error messages"
test("a 400 shows the backend message and keeps the delete confirmation open to retry or back out", async () => {
  apiFetch.mockRejectedValue(new ApiError(400, { statusCode: 400, error: "VALIDATION_ERROR", message: "action must be one of dismiss, hide, delete" }));
  show();
  fireEvent.click(within(rowOf(REPORT.contentPreview)).getByRole("button", { name: "Delete content" }));
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete content" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("action must be one of dismiss, hide, delete"));
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  expect(router.refresh).not.toHaveBeenCalled();
});

// source: Excel GEN-16 "understandable error messages"
test("a network failure shows an understandable message, not a crash", async () => {
  apiFetch.mockRejectedValue(new TypeError("Failed to fetch"));
  show();
  fireEvent.click(within(rowOf(REPORT.contentPreview)).getByRole("button", { name: "Dismiss" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
  expect(toast.error.mock.calls[0][0]).not.toContain("Failed to fetch");
  expect(within(rowOf(REPORT.contentPreview)).getByRole("button", { name: "Dismiss" })).toBeTruthy();
});

// source: Excel GEN-16 "prevent common input errors" (no second resolution while one is being sent)
test("while one report is being resolved, the other resolve buttons are disabled", async () => {
  apiFetch.mockReturnValue(new Promise(() => {}));
  show();
  fireEvent.click(within(rowOf(REPORT.contentPreview)).getByRole("button", { name: "Dismiss" }));
  const other = rowOf("Spam link");
  await waitFor(() => expect((within(other).getByRole("button", { name: "Dismiss" }) as HTMLButtonElement).disabled).toBe(true));
  expect((within(other).getByRole("button", { name: "Hide content" }) as HTMLButtonElement).disabled).toBe(true);
  expect((within(other).getByRole("button", { name: "Delete content" }) as HTMLButtonElement).disabled).toBe(true);
});

// source: openapi PATCH /api/admin/reports/{id} "Other open reports about the same content are resolved with it"
// and Excel GEN-05 (page size 10): a page left empty after a resolution moves back to the last page that exists
test("an empty page after the last page moves back to the previous page", async () => {
  show({ items: [], page: 3, pageSize: 10, total: 20, totalPages: 2 });
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/admin/reports?page=2"));
});

// source: Excel GEN-05 (page 1 is the first page; there is no earlier page to go to)
test("an empty first page stays on page 1", () => {
  show({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 });
  expect(router.replace).not.toHaveBeenCalled();
});

// source: openapi Page parameter "minimum: 1" (there is no page 0 to move back to)
test("an empty page 1 never moves to a page below 1, even when the backend still counts one page", () => {
  show({ items: [], page: 1, pageSize: 10, total: 1, totalPages: 1 });
  expect(router.replace).not.toHaveBeenCalled();
});

// ---------- Filters, links, accessible names, spinner (Khaled decision 1 Dec 2026) ----------

// source: Khaled decision 1 Dec 2026 (filters kept in the URL); Excel GEN-05 (move back to the last page that exists)
test("an empty page after the last page moves back with the content type and status filters kept", async () => {
  render(<ReportsList reports={{ items: [], page: 3, pageSize: 10, total: 20, totalPages: 2 }} filters={{ page: 3, status: "dismissed", contentType: "review" }} />);
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/admin/reports?status=dismissed&contentType=review&page=2"));
});

// source: openapi ReportStatus (dismissed, content_hidden, content_deleted are resolved, only `open` can be resolved;
// PATCH 409 "The report is already resolved."); Khaled decision 1 Dec 2026 (no resolve buttons on resolved reports)
test("a resolved report has no Dismiss, Hide content or Delete content buttons", () => {
  show({ ...ONE_PAGE, items: [{ ...REPORT, status: "dismissed" }], total: 1 });
  const row = rowOf(REPORT.contentPreview);
  expect(within(row).queryByRole("button", { name: "Dismiss" })).toBeNull();
  expect(within(row).queryByRole("button", { name: "Hide content" })).toBeNull();
  expect(within(row).queryByRole("button", { name: "Delete content" })).toBeNull();
});

// source: openapi ReportItem.status (ReportStatus: the resolution of the report); Khaled decision 1 Dec 2026
// ("if the contract has a resolution field, show it"); shown as a capitalised status badge like the other admin
// statuses: Excel GEN-17 consistency + Q0 ANSWER (replaced: was the raw text "content hidden", F-fe-admin-2)
test("a resolved report shows its resolution", () => {
  show({ ...ONE_PAGE, items: [{ ...REPORT, status: "content_hidden" }], total: 1 });
  expect(within(rowOf(REPORT.contentPreview)).getByText("Content hidden")).toBeTruthy();
});

// source: Khaled decision 1 Dec 2026 (empty-state text "No open reports" accepted for open reports)
test("no open reports shows the empty state No open reports", () => {
  show({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 });
  expect(screen.getByText("No open reports")).toBeTruthy();
});

// source: Khaled decision 1 Dec 2026 (the empty-state text depends on the filter; "No open reports" is only for open reports)
test("no dismissed reports does not say No open reports", () => {
  render(<ReportsList reports={{ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 }} filters={{ page: 1, status: "dismissed", contentType: "" }} />);
  expect(screen.queryByText("No open reports")).toBeNull();
});

// source: Excel GEN-10 "hide or delete any post ... directly"; openapi ReportItem.contentId; route /blog/[id] (P-30, AdminContentActions)
test("a post report's preview links to the post page", () => {
  // source: openapi ReportItem.contentId example
  show({ ...ONE_PAGE, items: [{ ...REPORT, contentId: "665f1c2a9b1e8a00123400a1" }], total: 1 });
  const link = within(rowOf(REPORT.contentPreview)).getByRole("link", { name: REPORT.contentPreview });
  expect(link.getAttribute("href")).toBe("/blog/665f1c2a9b1e8a00123400a1");
});

// source: Excel GEN-10 "hide or delete any ... itinerary directly"; openapi ReportItem.contentId; route /itineraries/[id] (AdminContentActions)
test("an itinerary report's preview links to the itinerary page", () => {
  show({ ...ONE_PAGE, items: [{ ...REPORT, contentType: "itinerary", contentId: "665f1c2a9b1e8a00123400a7", contentPreview: "Cairo week" }], total: 1 });
  expect(within(rowOf("Cairo week")).getByRole("link", { name: "Cairo week" }).getAttribute("href")).toBe("/itineraries/665f1c2a9b1e8a00123400a7");
});

// source: openapi ReportItem (postId and hotelId are absent when the comment, review or its parent no longer exists);
// Khaled decision 1 Dec 2026 (no guessed link: plain text)
test("comment and review previews are plain text, not links", () => {
  show({ ...ONE_PAGE, items: [{ ...COMMENT_REPORT, contentId: "c1" }, { ...REPORT, id: "r9", contentType: "review", contentId: "v1", contentPreview: "Bad review" }], total: 2 });
  expect(within(rowOf("Spam link")).queryByRole("link")).toBeNull();
  expect(within(rowOf("Bad review")).queryByRole("link")).toBeNull();
});

// source: Excel GEN-10 "hide or delete any ... comment ... directly"; Khaled decision 1 Dec 2026 (comments link to their post);
// openapi ReportItem.postId; route /blog/[id], comments section id "comments" (comments-section.tsx)
test("a comment report's preview links to the comments of its post", () => {
  show({ ...ONE_PAGE, items: [{ ...COMMENT_REPORT, contentId: "c1", postId: "665f1c2a9b1e8a00123400c3" }], total: 1 });
  expect(within(rowOf("Spam link")).getByRole("link", { name: "Spam link" }).getAttribute("href")).toBe("/blog/665f1c2a9b1e8a00123400c3#comments");
});

// source: Excel GEN-10 "hide or delete any ... review ... directly"; HTL-23 (a review belongs to a hotel reservation);
// Khaled decision 1 Dec 2026; openapi ReportItem.hotelId; route /hotels/[id], reviews heading id "hotel-reviews"
test("a review report's preview links to the reviews of its hotel", () => {
  show({ ...ONE_PAGE, items: [{ ...REPORT, id: "r9", contentType: "review", contentId: "v1", contentPreview: "Bad review", hotelId: "665f1c2a9b1e8a00123400d4" }], total: 1 });
  expect(within(rowOf("Bad review")).getByRole("link", { name: "Bad review" }).getAttribute("href")).toBe("/hotels/665f1c2a9b1e8a00123400d4#hotel-reviews");
});

// source: Khaled decision 1 Dec 2026 (each row's buttons are named with the row context; visible labels stay the same)
test("each row's resolve buttons keep their labels and are described by that row's preview", () => {
  show();
  const row = rowOf("Spam link");
  for (const name of ["Dismiss", "Hide content", "Delete content"]) {
    expect(within(row).getByRole("button", { name, description: "Spam link" })).toBeTruthy();
  }
});

// source: Khaled decision 1 Dec 2026 (only the clicked button shows the spinner; all of the row's buttons stay disabled)
test("while Dismiss runs only Dismiss shows the spinner and the row's buttons are disabled", async () => {
  apiFetch.mockReturnValue(new Promise(() => {}));
  show();
  const row = rowOf(REPORT.contentPreview);
  fireEvent.click(within(row).getByRole("button", { name: "Dismiss" }));
  await waitFor(() => expect(within(row).getByRole("button", { name: "Dismiss" }).getAttribute("aria-busy")).toBe("true"));
  const hide = within(row).getByRole("button", { name: "Hide content" }) as HTMLButtonElement;
  expect(hide.getAttribute("aria-busy")).toBeNull();
  expect(hide.disabled).toBe(true);
  expect((within(row).getByRole("button", { name: "Delete content" }) as HTMLButtonElement).disabled).toBe(true);
});
