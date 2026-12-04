// /airline overview server page: the deactivated-airline state (ACC-15, F-fe-airline-2). The session, the backend
// calls, the shell and the overview cards (AirlineOverview, tested in airline-overview.test.tsx) are faked.
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
const airlineIsActive = vi.hoisted(() => vi.fn<(airlineId: string) => Promise<boolean>>(async () => true));
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/lib/server/airline-status", () => ({ airlineIsActive }));
vi.mock("@/components/layout/dashboard-shell", () => ({
  DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("./airline-overview", () => ({
  AirlineOverview: ({ flights }: { flights: unknown[] }) => <p>Overview of {flights.length} flights</p>,
}));

import Page from "./page";

afterEach(() => {
  cleanup();
  backendJson.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
  airlineIsActive.mockClear();
});

const MODERATOR = { id: "m1", name: "Air Mod", email: "mod@x.io", role: "airline_moderator", airlineId: "a1", mustChangePassword: false };

async function renderOverview() {
  requireUser.mockResolvedValue(MODERATOR);
  getUnreadCount.mockResolvedValue(0);
  backendJson.mockResolvedValue({ items: [{ id: "f1" }, { id: "f2" }], totalPages: 1 });
  render(await Page());
}

// source: Excel ACC-04 role home; an active airline shows its overview and no deactivated message
test("an active airline shows the overview", async () => {
  await renderOverview();
  expect(airlineIsActive.mock.calls).toEqual([["a1"]]);
  expect(screen.queryByText("Overview of 2 flights")).not.toBeNull();
  expect(screen.queryByText("Your airline is deactivated")).toBeNull();
});

// source: Excel ACC-15 "deactivate ... an airline"; Q0 (one behavior on every airline page, F-fe-airline-2); Khaled
// decision 2026-12-04 "Block all pages, but keep reservations": the overview is blocked like P-35/P-40/P-41
test("a deactivated airline shows the deactivated message instead of the overview", async () => {
  airlineIsActive.mockResolvedValueOnce(false);
  await renderOverview();
  expect(airlineIsActive.mock.calls).toEqual([["a1"]]);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Airline overview");
  expect(screen.queryByRole("heading", { level: 2, name: "Your airline is deactivated" })).not.toBeNull();
  expect(screen.queryByText("Overview of 2 flights")).toBeNull();
});
