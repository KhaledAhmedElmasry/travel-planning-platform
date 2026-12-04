// /hotel overview server page: the deactivated-hotel state (ACC-15, F-fe-hotel-dashboard-6). The session, the backend
// calls, the shell and the overview cards (HotelOverview, tested in hotel-overview.test.tsx) are faked.
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
const hotelIsActive = vi.hoisted(() => vi.fn<(hotelId: string) => Promise<boolean>>(async () => true));
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/lib/server/hotel-status", () => ({ hotelIsActive }));
vi.mock("@/components/layout/dashboard-shell", () => ({
  DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("./hotel-overview", () => ({
  HotelOverview: ({ roomsTotal }: { roomsTotal: number }) => <p>Overview of {roomsTotal} rooms</p>,
}));

import Page from "./page";

afterEach(() => {
  cleanup();
  backendJson.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
  hotelIsActive.mockClear();
});

const MODERATOR = { id: "m1", name: "Hotel Mod", email: "m@x.io", role: "hotel_moderator", hotelId: "h1", mustChangePassword: false };

async function renderOverview() {
  requireUser.mockResolvedValue(MODERATOR);
  getUnreadCount.mockResolvedValue(0);
  backendJson.mockResolvedValue({ items: [], total: 3, totalPages: 1 });
  render(await Page());
}

// source: Excel ACC-04 role home; an active hotel shows its overview and no deactivated message
test("an active hotel shows the overview", async () => {
  await renderOverview();
  expect(screen.queryByText("Overview of 3 rooms")).not.toBeNull();
  expect(screen.queryByText("Your hotel is deactivated")).toBeNull();
});

// source: Excel ACC-15 "deactivate ... a hotel"; Q0 "free choice, but consistent" (01-questions Q0): every /hotel/* page
// shows the same deactivated state as P-41/P-42/P-48, not an overview of zeros (F-fe-hotel-dashboard-6)
test("a deactivated hotel shows the deactivated message instead of the overview", async () => {
  hotelIsActive.mockResolvedValueOnce(false);
  await renderOverview();
  expect(hotelIsActive.mock.calls).toEqual([["h1"]]);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Hotel overview");
  expect(screen.queryByRole("heading", { level: 2, name: "Your hotel is deactivated" })).not.toBeNull();
  expect(screen.queryByText("Overview of 3 rooms")).toBeNull();
});
