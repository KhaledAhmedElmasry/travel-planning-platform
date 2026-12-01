// P-50 Providers server page (ACC-15, FLT-01, HTL-01, GEN-12). The page is rendered directly (it is an
// async function); the session, the backend calls, the router and the shell are faked.
import { cleanup, render, screen } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const backendFetch = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
const redirect = vi.hoisted(() => vi.fn((href: string) => { throw new Error(`NEXT_REDIRECT ${href}`); }));
vi.mock("@/lib/server/backend", () => ({ backendFetch }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ redirect, useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import Page from "./page";

beforeEach(() => {
  requireUser.mockResolvedValue(ADMIN);
  getUnreadCount.mockResolvedValue(0);
});
afterEach(() => {
  cleanup();
  backendFetch.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
  redirect.mockClear();
});

const ADMIN = { id: "a1", name: "Admin", email: "admin@x.io", role: "admin", mustChangePassword: false };
// source: Mock Data UPDATED.xlsx, Countries.csv and Cities.csv (first rows)
const COUNTRIES = [{ code: "EG", name: "Egypt", currency: "EGP" }, { code: "AE", name: "United Arab Emirates", currency: "AED" }];
const CITIES = [{ cityId: "cairo", name: "Cairo", countryCode: "EG" }, { cityId: "dubai", name: "Dubai", countryCode: "AE" }];
// source: openapi ProviderListItem (required id, type, name, active, moderators, createdAt; code for airlines)
const AIRLINE = { id: "665f1c2a9b1e8a00123400a1", type: "airline", name: "EgyptAir", code: "MS", active: true, moderators: [], createdAt: "2026-11-01T10:00:00.000Z" };

/** Answers each backend path: providers from `providers` (or that status), countries and cities on one page. */
function answer(providers: object | number = { items: [AIRLINE], page: 1, pageSize: 10, total: 1, totalPages: 1 }) {
  backendFetch.mockImplementation((path: string) => {
    if (path.startsWith("/api/countries")) return Promise.resolve(Response.json({ items: COUNTRIES, page: 1, pageSize: 10, total: 2, totalPages: 1 }));
    if (path.startsWith("/api/cities")) return Promise.resolve(Response.json({ items: CITIES, page: 1, pageSize: 10, total: 2, totalPages: 1 }));
    if (typeof providers === "number") return Promise.resolve(new Response("{}", { status: providers }));
    return Promise.resolve(Response.json(providers));
  });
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

// source: Excel ACC-15, FLT-01, HTL-01 actor "Admin"; openapi GET /api/admin/providers "Access: admin"
test("only admins open the page", async () => {
  answer();
  await show({ type: "airline" });
  expect(requireUser.mock.calls).toEqual([[["admin"]]]);
});

// source: openapi GET /api/admin/providers query params type, search, active, hasModerator, page
test("the URL type, search, active, hasModerator and page go to GET /api/admin/providers", async () => {
  answer({ items: [], page: 2, pageSize: 10, total: 11, totalPages: 2 });
  await show({ type: "hotel", page: "2", search: "nile", active: "false", hasModerator: "true" });
  const call = backendFetch.mock.calls.map(([path]) => path as string).find((path) => path.startsWith("/api/admin/providers"))!;
  const url = new URL(call, "http://x");
  expect(url.pathname).toBe("/api/admin/providers");
  expect(Object.fromEntries(url.searchParams)).toEqual({ type: "hotel", page: "2", search: "nile", active: "false", hasModerator: "true" });
});

// source: openapi GET /api/admin/providers, `type` is required (ProviderType: airline or hotel)
test("a URL without a valid provider type is redirected to one with a valid type", async () => {
  answer();
  await expect(Page({ searchParams: Promise.resolve({ type: "train" }) })).rejects.toThrow("NEXT_REDIRECT");
  const target = new URL(redirect.mock.calls[0][0], "http://x");
  expect(target.pathname).toBe("/admin/providers");
  expect(["airline", "hotel"]).toContain(target.searchParams.get("type"));
  expect(backendFetch).not.toHaveBeenCalled();
});

// source: Excel GEN-12 (seeded countries and cities); openapi GET /api/countries, GET /api/cities (paginated)
test("the predefined countries and cities are loaded for the hotel form", async () => {
  answer();
  await show({ type: "airline" });
  const paths = backendFetch.mock.calls.map(([path]) => path as string);
  expect(paths).toContain("/api/countries?page=1");
  expect(paths).toContain("/api/cities?page=1");
  expect(await screen.findByText("EgyptAir")).toBeTruthy();
});

// source: Excel GEN-16 "understandable error messages and recovery options"
test("a failed provider list shows an understandable error with a retry, not the raw request", async () => {
  answer(500);
  await show({ type: "airline" });
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).not.toContain("/api/admin/providers");
  expect(alert.textContent).not.toContain("500");
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
});
