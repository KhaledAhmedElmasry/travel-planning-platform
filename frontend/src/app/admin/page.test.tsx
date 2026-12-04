// Admin overview server page (/admin). The page is rendered directly (it is an async function);
// the session, the backend calls and the shell are faked. The overview itself is covered in admin-overview.test.tsx.
import { cleanup, render, screen } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

import Page from "./page";

afterEach(() => {
  cleanup();
  backendJson.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
});

const ADMIN = { id: "a1", name: "Admin", email: "admin@x.io", role: "admin", mustChangePassword: false };

type Boundary = ReactElement<{ fallback: ReactNode; children: ReactElement }>;

function suspense(node: ReactNode): Boundary | null {
  if (!isValidElement(node)) return null;
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (el.type === Suspense) return el as Boundary;
  const kids = el.props.children;
  for (const kid of Array.isArray(kids) ? kids : [kids]) {
    const found = suspense(kid);
    if (found) return found;
  }
  return null;
}

function setup() {
  requireUser.mockResolvedValue(ADMIN);
  getUnreadCount.mockResolvedValue(0);
  // openapi PaginatedList: the overview reads only items and total
  backendJson.mockResolvedValue({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 });
}

// source: Excel GEN-16 (Mandatory row 104) "clear feedback for user actions, including loading ... states";
// label text: not in source (Q0), same wording as the other admin pages ("Loading accounts")
test("a loading placeholder is shown while the overview data loads", async () => {
  setup();

  const page = await Page();
  render(<>{suspense(page)?.props.fallback}</>);

  expect(screen.queryByRole("status")?.getAttribute("aria-label")).toBe("Loading admin overview");
});

// source: page header "GET /api/admin/accounts; GET /api/admin/reports; GET /api/admin/audit-logs" (Excel GEN-10, ACC-14, GEN-07)
test("once loaded, the overview reads the open reports, the account totals and the audit log", async () => {
  setup();

  const child = suspense(await Page())!.props.children;
  render(await (child.type as (p: unknown) => Promise<ReactNode>)(child.props));

  expect(backendJson.mock.calls.map(([path]) => path).sort()).toEqual([
    "/api/admin/accounts?role=airline_moderator",
    "/api/admin/accounts?role=hotel_moderator",
    "/api/admin/accounts?role=user",
    "/api/admin/accounts?status=suspended",
    "/api/admin/audit-logs",
    "/api/admin/reports?status=open",
  ]);
  expect(screen.getByRole("heading", { name: "Open reports" })).toBeTruthy();
});
