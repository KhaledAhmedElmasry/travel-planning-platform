// P-53 Audit log server page and table (GEN-07). The page is rendered directly (it is an async function);
// the session, the backend call and the shell are faked.
import { cleanup, render, screen, within } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

import { AuditLogTable, type AuditLogFilters, type AuditLogList } from "@/components/app/admin/audit-log-table";
import Page from "./page";

afterEach(() => {
  cleanup();
  backendJson.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
});

const ADMIN = { id: "a1", name: "Admin", email: "admin@x.io", role: "admin", mustChangePassword: false };
const ENTRY: AuditLogList["items"][number] = {
  id: "l1",
  admin: { id: "a1", name: "Nour Admin", email: "admin@x.io" },
  action: "suspend_account",
  targetType: "account",
  targetId: "665f1c2a9b1e8a0012345601",
  createdAt: "2026-11-20T10:00:00.000Z",
};
const ONE: AuditLogList = { items: [ENTRY], page: 1, pageSize: 10, total: 1, totalPages: 1 };
const NONE: AuditLogList = { items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 };
const NO_FILTERS: AuditLogFilters = { page: 1, action: "", from: "", to: "" };

// Vitest cannot render the async child inside <Suspense>: replace each Suspense with its awaited child.
async function resolve(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolve));
  if (!isValidElement(node)) return node;
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (el.type === Suspense) {
    const child = el.props.children as ReactElement;
    return (child.type as (p: unknown) => Promise<ReactNode>)(child.props);
  }
  if (el.props.children === undefined) return el;
  return { ...el, props: { ...el.props, children: await resolve(el.props.children) } };
}

async function renderPage(searchParams: Record<string, string>, list: AuditLogList = NONE) {
  requireUser.mockResolvedValue(ADMIN);
  getUnreadCount.mockResolvedValue(0);
  backendJson.mockResolvedValue(list);
  render(await resolve(await Page({ searchParams: Promise.resolve(searchParams) })));
}

function backendUrl() {
  expect(backendJson).toHaveBeenCalledTimes(1);
  return new URL(backendJson.mock.calls[0][0] as string, "http://x");
}

// source: Excel GEN-07 "audit log of admin actions"; PDF section 3 admin role
test("only admins can open the page", async () => {
  await renderPage({}, ONE);
  expect(requireUser).toHaveBeenCalledWith(["admin"]);
});

// source: PDF .md section 8 table row "GET /api/admin/audit-logs GEN-07"; GEN-05 page number
test("the list is loaded from GET /api/admin/audit-logs with the page of the URL", async () => {
  await renderPage({ page: "2" }, { ...ONE, page: 2, total: 11, totalPages: 2 });
  expect(backendUrl().pathname).toBe("/api/admin/audit-logs");
  expect(backendUrl().searchParams.get("page")).toBe("2");
});

// source: Excel GEN-07 "admin actions (suspensions, deletions)"
test("a row shows the admin, the action and the target", async () => {
  await renderPage({}, ONE);
  const row = within(screen.getByRole("table")).getAllByRole("row")[1];
  within(row).getByText("Nour Admin");
  within(row).getByText("Suspend account");
  within(row).getByText("665f1c2a9b1e8a0012345601");
});

// source: GEN-07 filters of GET /api/admin/audit-logs (action, from, to)
test("the action and date filters of the URL are sent to the backend", async () => {
  await renderPage({ action: "delete_content", from: "2026-11-01", to: "2026-11-30" });
  const sent = backendUrl().searchParams;
  expect([sent.get("action"), sent.get("from"), sent.get("to")]).toEqual(["delete_content", "2026-11-01", "2026-11-30"]);
});

// source: Excel GEN-16 "prevent common input errors" (an invalid value in the URL must not reach the backend)
test("unknown actions and dates that do not exist are ignored", async () => {
  await renderPage({ action: "all", from: "2026-02-30", to: "tomorrow", page: "0" });
  expect(backendUrl().search).toBe("?page=1");
});

// source: Excel GEN-16 "prevent common input errors, and provide understandable error messages"; GEN-02 error at the field
test("a from date after the to date shows an error at the field and loads nothing", async () => {
  await renderPage({ from: "2026-11-30", to: "2026-11-01" });
  expect(backendJson).not.toHaveBeenCalled();
  expect(screen.getByLabelText("To").getAttribute("aria-invalid")).toBe("true");
});

// source: GEN-05 "paginate every list longer than 10 rows": the links keep the filters
test("the next page link keeps the filters", async () => {
  await renderPage({ action: "suspend_account", from: "2026-11-01" }, { ...ONE, total: 11, totalPages: 2 });
  const next = screen.getByRole("link", { name: "Next page" });
  expect(next.getAttribute("href")).toBe("/admin/audit-log?page=2&action=suspend_account&from=2026-11-01");
});

// source: GEN-04 "friendly empty states"; user decision 29 Nov (#348): no "Go to page 1" link to the same page
test("page 1 with no entries shows the empty state without a link to page 1", async () => {
  await renderPage({});
  screen.getByText("No audit log entries");
  expect(screen.queryByRole("link", { name: "Go to page 1" })).toBeNull();
});

// source: GEN-04 friendly empty states; GEN-05 pagination
test("a page past the last one links back to page 1", async () => {
  await renderPage({ page: "9" }, { items: [], page: 9, pageSize: 10, total: 11, totalPages: 2 });
  expect(screen.getByRole("link", { name: "Go to page 1" }).getAttribute("href")).toBe("/admin/audit-log?page=1");
});

// source: user decision 29 Nov (#348): Clear filters resets the Action dropdown
test("clearing the filters resets the action and the dates", () => {
  const view = render(
    <AuditLogTable filters={{ page: 1, action: "suspend_account", from: "2026-11-01", to: "2026-11-30" }} auditLogs={ONE} />,
  );
  const action = () => screen.getByRole("combobox", { name: "Action" }).textContent;
  expect(action()).toBe("Suspend account");
  view.rerender(<AuditLogTable filters={NO_FILTERS} auditLogs={ONE} />);
  expect(action()).toBe("All actions");
  expect((screen.getByLabelText("From") as HTMLInputElement).value).toBe("");
  expect((screen.getByLabelText("To") as HTMLInputElement).value).toBe("");
});

// source: Excel GEN-16 "provide understandable error messages", GEN-17 consistency + Q0 ANSWER (free choice, consistent):
// From after To is shown as on Analytics and All bookings: the error under "To" plus one alert with the same message
test("a from date after the to date also shows the message as an alert", async () => {
  await renderPage({ from: "2026-11-30", to: "2026-11-01" });
  expect(screen.getByRole("alert").textContent).toBe("From date must not be after to date");
});
