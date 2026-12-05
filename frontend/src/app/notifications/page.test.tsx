// P-11 notifications page: paging of the list (GEN-05). The page is rendered directly (it is an async function);
// the session, the backend call and the shells are faked.
// source: Requirements UPDATED.xlsx Mandatory GEN-05 "The system shall paginate every list longer than 10 rows
// (page size 10)"; GEN-01 notification list. The "?page=N" link format and treating a bad page number as page 1:
// not in source (Q0).
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

import Page from "./page";

afterEach(() => {
  cleanup();
  backendJson.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
});

const note = (i: number) => ({
  id: `n${i}`,
  userId: "u1",
  title: `Title ${i}`,
  message: `Message ${i}`,
  type: "general",
  read: true,
  createdAt: "2026-11-24T10:00:00.000Z",
});
const notes = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => note(from + k));

async function open(data: unknown, page?: string) {
  requireUser.mockResolvedValue({ id: "u1", name: "Mona", email: "m@x.io", role: "user" });
  getUnreadCount.mockResolvedValue(0);
  backendJson.mockResolvedValue(data);
  render(await Page({ searchParams: Promise.resolve({ page }) }));
}
const rows = () => screen.getAllByRole("listitem").filter((li) => !li.closest("nav"));
const pager = () => screen.queryByRole("navigation", { name: "Pagination" });

test("11 notifications: page 1 asks the backend for page 1, shows 10 rows and a link to page 2", async () => {
  await open({ items: notes(1, 10), page: 1, pageSize: 10, total: 11, totalPages: 2 });

  expect(backendJson).toHaveBeenCalledWith("/api/notifications?page=1");
  expect(rows()).toHaveLength(10);
  expect(pager()!.textContent).toContain("Showing 1–10 of 11");
  expect(screen.getByRole("link", { name: "Next page" }).getAttribute("href")).toBe("/notifications?page=2");
  expect(screen.queryByRole("link", { name: "Previous page" })).toBeNull();
});

test("11 notifications: ?page=2 asks for page 2, shows the last row and a link back to page 1", async () => {
  await open({ items: notes(11, 11), page: 2, pageSize: 10, total: 11, totalPages: 2 }, "2");

  expect(backendJson).toHaveBeenCalledWith("/api/notifications?page=2");
  expect(rows()).toHaveLength(1);
  expect(pager()!.textContent).toContain("Showing 11–11 of 11");
  expect(screen.getByRole("link", { name: "Previous page" }).getAttribute("href")).toBe("/notifications?page=1");
  expect(screen.queryByRole("link", { name: "Next page" })).toBeNull();
});

test("exactly 10 notifications are not paginated", async () => {
  await open({ items: notes(1, 10), page: 1, pageSize: 10, total: 10, totalPages: 1 });

  expect(rows()).toHaveLength(10);
  expect(pager()).toBeNull();
});

test.each(["abc", "0", "-1", "1.5"])("a bad page number %j is read as page 1 (Q0)", async (bad) => {
  await open({ items: notes(1, 10), page: 1, pageSize: 10, total: 11, totalPages: 2 }, bad);

  expect(backendJson).toHaveBeenCalledWith("/api/notifications?page=1");
});
