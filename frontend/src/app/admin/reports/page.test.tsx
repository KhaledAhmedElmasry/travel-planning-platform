// P-52 Reports server page (GEN-09, GEN-10). The page is rendered directly (it is an async function);
// the session, the backend call, the router and the shell are faked.
import { cleanup, render, screen } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

/** The backend (global fetch). */
const backendFetch = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
// The real backendJson runs; only the network (fetch) and the request cookies are faked.
vi.mock("next/headers", () => ({ cookies: async () => ({ toString: () => "" }) }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import Page from "./page";

beforeEach(() => {
  vi.stubGlobal("fetch", backendFetch);
  requireUser.mockResolvedValue(ADMIN);
  getUnreadCount.mockResolvedValue(0);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  backendFetch.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
  Object.values(router).forEach((fn) => fn.mockClear());
});

const ADMIN = { id: "a1", name: "Admin", email: "admin@x.io", role: "admin", mustChangePassword: false };
// source: openapi ReportItem examples (id, contentType, contentPreview, reporter Mona Adel, reason)
const REPORT = {
  id: "665f1c2a9b1e8a00123400b2",
  contentType: "post",
  contentId: "665f1c2a9b1e8a00123400a1",
  contentPreview: "A short preview of the reported content",
  reporter: { id: "665f1c2a9b1e8a0012340099", name: "Mona Adel", email: "mona@example.com" },
  reason: "Inappropriate or abusive content",
  status: "open",
};

function answer(reports: object | number = { items: [REPORT], page: 1, pageSize: 10, total: 1, totalPages: 1 }) {
  backendFetch.mockImplementation(() =>
    Promise.resolve(typeof reports === "number" ? new Response("{}", { status: reports }) : Response.json(reports)),
  );
}

/** Vitest cannot render the async child inside <Suspense>: find it and await it directly. */
async function resolve(node: ReactNode): Promise<ReactNode> {
  if (!isValidElement(node)) return node;
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (el.type === Suspense) {
    const child = el.props.children as ReactElement;
    return (child.type as (p: unknown) => Promise<ReactNode>)(child.props);
  }
  if (typeof el.type === "function") return resolve((el.type as (p: unknown) => ReactNode)(el.props));
  const kids = el.props.children;
  if (kids === undefined) return el;
  const resolved = await Promise.all((Array.isArray(kids) ? kids : [kids]).map(resolve));
  return { ...el, props: { ...el.props, children: resolved } };
}

async function show(searchParams: Record<string, string>) {
  render(await resolve(await Page({ searchParams: Promise.resolve(searchParams) })));
}
function sentQuery() {
  const url = new URL(backendFetch.mock.calls[0][0] as string);
  return { path: url.pathname, query: Object.fromEntries(url.searchParams) };
}

// source: Excel GEN-10 actor "Admin"; openapi GET /api/admin/reports "Access: admin"
test("only admins open the page", async () => {
  answer();
  await show({});
  expect(requireUser.mock.calls).toEqual([[["admin"]]]);
});

// source: Excel GEN-10 "view the list of open reports"; openapi GET /api/admin/reports query `status` (ReportStatus open)
// and `page` (Page parameter)
test("the open reports of the URL page are requested from GET /api/admin/reports", async () => {
  answer({ items: [], page: 2, pageSize: 10, total: 11, totalPages: 2 });
  await show({ page: "2" });
  expect(sentQuery()).toEqual({ path: "/api/admin/reports", query: { status: "open", page: "2" } });
});

// source: openapi Page parameter "minimum: 1, default: 1"
test("a page below 1 in the URL asks for the default page 1", async () => {
  answer();
  await show({ page: "0" });
  expect(sentQuery().query.page).toBe("1");
});

// source: openapi ReportItem (contentPreview, reason, reporter name and email); Excel GEN-10
test("the open reports returned by the backend are listed", async () => {
  answer();
  await show({});
  expect(await screen.findByText("A short preview of the reported content")).toBeTruthy();
  expect(screen.getByText("Inappropriate or abusive content")).toBeTruthy();
  expect(screen.getByText("Mona Adel")).toBeTruthy();
});

// source: Excel GEN-16 "understandable error messages and recovery options"
test("a failed report list shows an understandable error with a retry, not the raw request", async () => {
  answer(500);
  await show({});
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).not.toContain("/api/admin/reports");
  expect(alert.textContent).not.toContain("500");
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
});

// source: Excel GEN-16 "recovery options"
test("Try again reloads the report list", async () => {
  answer(500);
  await show({});
  screen.getByRole("button", { name: "Try again" }).click();
  expect(router.refresh).toHaveBeenCalledTimes(1);
});
