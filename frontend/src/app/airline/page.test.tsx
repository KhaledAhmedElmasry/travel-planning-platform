// Airline overview server page (/airline). The page is rendered directly (it is an async function);
// the session, the backend call and the shell are faked.
import { cleanup, render, screen } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
// The airline-status check (ACC-15) is tested in page.deactivated.test.tsx; here the airline is active.
vi.mock("@/lib/server/airline-status", () => ({ airlineIsActive: async () => true }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

import Page from "./page";

afterEach(() => {
  cleanup();
  backendJson.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
});

const MODERATOR = { id: "m1", name: "Air Mod", email: "mod@x.io", role: "airline_moderator", airlineId: "a1", mustChangePassword: false };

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

// source: Excel GEN-16 (Mandatory row 104) "clear feedback for user actions, including loading ... states";
// label text: not in source (Q0), same wording as the other airline pages ("Loading cancellation policy")
test("a loading placeholder is shown while the airline's flights load", async () => {
  requireUser.mockResolvedValue(MODERATOR);
  getUnreadCount.mockResolvedValue(0);
  backendJson.mockResolvedValue({ items: [], totalPages: 1 });

  const page = await Page();
  render(<>{suspense(page)?.props.fallback}</>);

  expect(screen.queryByRole("status")?.getAttribute("aria-label")).toBe("Loading airline overview");
});

// source: page header "GET /api/airlines/{id}/flights" (status=scheduled, every page, GEN-05); Excel GEN-04 empty state
test("once loaded, the overview lists the airline's scheduled flights", async () => {
  requireUser.mockResolvedValue(MODERATOR);
  getUnreadCount.mockResolvedValue(0);
  backendJson.mockResolvedValue({ items: [], totalPages: 1 });

  const child = suspense(await Page())!.props.children;
  render(await (child.type as (p: unknown) => Promise<ReactNode>)(child.props));

  expect(backendJson.mock.calls).toEqual([["/api/airlines/a1/flights?status=scheduled&page=1"]]);
  expect(screen.getByText("No upcoming flights")).toBeTruthy();
});
