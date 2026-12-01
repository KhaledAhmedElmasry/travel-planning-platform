// P-49 Create moderator server page (ACC-13). The page is rendered directly (it is an async function);
// the session and the shell are faked. The form itself is covered in create-moderator-form.test.tsx.
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import Page from "./page";

afterEach(() => {
  cleanup();
  requireUser.mockReset();
  getUnreadCount.mockReset();
});

const ADMIN = { id: "a1", name: "Admin", email: "admin@x.io", role: "admin", mustChangePassword: false };

// source: Excel ACC-13 actor "Admin" ("allow an admin to create ... moderator account");
// PDF .md section 4 roles table (Administrator "creates moderator accounts"); openapi POST /api/admin/moderators "Access: admin"
test("only admins open the page, and it shows the create moderator form", async () => {
  requireUser.mockResolvedValue(ADMIN);
  getUnreadCount.mockResolvedValue(0);

  render(await Page());

  expect(requireUser.mock.calls).toEqual([[["admin"]]]);
  expect(screen.getByRole("button", { name: "Create moderator" })).toBeTruthy();
});

// source: Excel ACC-11 (unauthorised requests are rejected); openapi POST /api/admin/moderators 403 "Not an admin."
test("when the session check turns the visitor away, nothing of the page is built", async () => {
  // requireUser redirects (throws) for a guest or any role other than admin
  requireUser.mockRejectedValue(new Error("NEXT_REDIRECT"));

  await expect(Page()).rejects.toThrow("NEXT_REDIRECT");
  expect(getUnreadCount).not.toHaveBeenCalled();
});
