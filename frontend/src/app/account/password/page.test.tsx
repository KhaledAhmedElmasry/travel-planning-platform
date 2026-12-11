// P-03 / P-04 Change password server page. The page is rendered directly (it is an async function);
// the session, the shells and the Next.js router are faked, plus the network (fetch).
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/account/password" }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

import Page from "./page";

// Logout loads the guest home as a full page (team leader, 6 Dec 2026), so location.assign is faked too.
const assign = vi.fn();
vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, assign } as Location);

afterEach(() => {
  cleanup();
  assign.mockReset();
  vi.unstubAllGlobals();
  requireUser.mockReset();
  getUnreadCount.mockReset();
  router.push.mockReset();
  router.refresh.mockReset();
});

// An account with a temporary password (ACC-07a / ACC-13); name and email are Q0 values.
const FORCED = { id: "u1", name: "Mona Adel", email: "mona@example.com", role: "user", mustChangePassword: true };

async function renderPage() {
  render(await Page({ searchParams: Promise.resolve({}) }));
}

// source: Excel ACC-06 (Mandatory row 5) "allow a logged-in user to log out, which clears the authentication cookies
// and revokes the refresh token on the server"; .md section 8 POST /api/auth/logout (ACC-06); finding F-fe-shell-auth-3:
// the forced change-password screen had no Log out. After logging out the user goes to "/" like the profile menu
// (user-menu.tsx; not in source, Q0).
test("a user who must set a new password can log out from that screen", async () => {
  requireUser.mockResolvedValue(FORCED);
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
  await renderPage();

  const button = screen.queryByRole("button", { name: "Log out" });
  expect(button?.textContent).toBe("Log out");
  fireEvent.click(button!);

  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe("/api/auth/logout");
  expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("POST");
  expect(assign).toHaveBeenCalledTimes(1);
});
