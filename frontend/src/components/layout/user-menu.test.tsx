// Log out in the profile menu (ACC-06).
// source: Requirements UPDATED.xlsx Mandatory ACC-06 "The system shall allow a logged-in user to log out, which
// clears the authentication cookies and revokes the refresh token on the server" (done by POST /api/auth/logout,
// Project description section 8.1). Where the user lands after logging out (/), the toast text and the
// "Logging out…" label: not in source (Q0). Only fetch, the toast, the Next.js router and the browser's
// location.assign are faked. Logout loads the guest home as a full page (team leader, 6 Dec 2026): the home
// page is cached (ISR), so a client-side push to "/" from "/" kept the header showing the account and the
// "Logging out…" label forever.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => router }));

import { UserMenu } from "./user-menu";
import type { SessionUser } from "@/lib/session";

const assign = vi.fn();
vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, assign } as Location);

afterEach(() => {
  cleanup();
  assign.mockReset();
  vi.unstubAllGlobals();
  toast.success.mockReset();
  toast.error.mockReset();
  router.push.mockReset();
  router.refresh.mockReset();
});

const user: SessionUser = { id: "u1", name: "Mona Adel", email: "mona@example.com", role: "user" };

const reply = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function clickLogOut() {
  render(<UserMenu user={user} />);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Account menu for Mona Adel" }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Log out" }));
}

test("Log out sends POST /api/auth/logout with the cookies, then goes to the guest home", async () => {
  const fetchMock = vi.fn().mockImplementation(async () => reply(200, { message: "Logged out" }));
  vi.stubGlobal("fetch", fetchMock);

  await clickLogOut();

  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(assign).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe("/api/auth/logout");
  const init = fetchMock.mock.calls[0][1] as RequestInit;
  expect(init.method).toBe("POST");
  expect(init.credentials).toBe("include");
  expect(toast.error).not.toHaveBeenCalled();
});

test("a 401 on logout means the session had already ended: the user still leaves, with no error", async () => {
  const fetchMock = vi.fn().mockImplementation(async () => reply(401, { statusCode: 401, error: "Unauthorized", message: "Unauthorized" }));
  vi.stubGlobal("fetch", fetchMock);

  await clickLogOut();

  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(toast.error).not.toHaveBeenCalled();
});

test("when logout fails (500) the user stays on the page and sees the error toast", async () => {
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => reply(500, { statusCode: 500, error: "Internal Server Error", message: "boom" })));

  await clickLogOut();

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("We couldn't log you out. Try again."));
  expect(assign).not.toHaveBeenCalled();
});

// source: Excel GEN-10 (the admin hides, unhides or deletes content directly, on the public pages where it is shown) and
// GEN-14 "intuitive navigation": staff need a way from their dashboard to the public website. The label
// "View website": not in source (team leader, 11 Dec 2026).
test.each(["admin", "airline_moderator", "hotel_moderator"] as const)("a %s's menu links to the public website", async (role) => {
  render(<UserMenu user={{ ...user, role }} />);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Account menu for Mona Adel" }), { button: 0, ctrlKey: false });
  expect((await screen.findByRole("menuitem", { name: "View website" })).getAttribute("href")).toBe("/");
});

test("a traveller's menu has no website link (their Home is already the website)", async () => {
  render(<UserMenu user={user} />);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Account menu for Mona Adel" }), { button: 0, ctrlKey: false });
  await screen.findByRole("menuitem", { name: "Home" });
  expect(screen.queryByRole("menuitem", { name: "View website" })).toBeNull();
});
