// The header learns who is logged in from GET /api/auth/me and keeps no token in the browser (ACC-19).
// source: Requirements UPDATED.xlsx Mandatory ACC-19 "shall not store authentication tokens or user credentials in
// localStorage, sessionStorage or any other JavaScript-accessible storage ... the frontend shall obtain the current
// user from an /auth/me endpoint"; Project description section 8.1 GET /api/auth/me (ACC-04, ACC-19).
// Only fetch and the Next.js router are faked.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/blog/p1",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

import { SiteHeader } from "./site-header";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const reply = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const ME = { id: "u1", name: "Mona Adel", email: "mona@example.com", role: "user" };

test("a header that is not told who is logged in asks GET /api/auth/me with the cookies and shows that account", async () => {
  const setItem = vi.spyOn(Storage.prototype, "setItem");
  const fetchMock = vi.fn().mockImplementation(async (url: string) =>
    url === "/api/auth/me" ? reply(200, ME) : reply(200, { count: 0 }),
  );
  vi.stubGlobal("fetch", fetchMock);

  render(<SiteHeader />);

  await screen.findByRole("button", { name: "Account menu for Mona Adel" });
  const meCall = fetchMock.mock.calls.find((c) => c[0] === "/api/auth/me");
  expect(meCall, "GET /api/auth/me was not called").toBeDefined();
  expect((meCall![1] as RequestInit).credentials).toBe("include");
  expect((meCall![1] as RequestInit).method).toBeUndefined();

  // no token or credential anywhere in browser storage (ACC-19)
  expect(setItem).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
  expect(document.cookie).toBe("");
});

test("when /api/auth/me answers 401 (and the refresh fails) the header shows Log in and Sign up", async () => {
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => reply(401, { statusCode: 401, error: "Unauthorized", message: "Unauthorized" })));

  render(<SiteHeader />);

  await waitFor(() => expect(screen.getAllByRole("link", { name: "Log in" }).length).toBeGreaterThan(0));
  expect(screen.queryByRole("button", { name: /^Account menu for/ })).toBeNull();
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
});

test("a page that already knows the user (or the guest) does not call /api/auth/me again", () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);

  render(<SiteHeader user={null} />);
  cleanup();
  render(<SiteHeader user={{ ...ME, role: "user" }} />);

  expect(fetchMock).not.toHaveBeenCalled();
});
