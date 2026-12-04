// Guest home (/). Only the backend (fetch), the shell and the search box are faked; the page is rendered
// directly (it is an async function).
// Approved removals (Khaled, STATE.md Decisions 2026-12-02 Phase 3 checkpoint; audit 03-frontend-shell-auth.md
// F-fe-shell-auth-10/11): the "Featured itineraries" and "Popular destinations" sections are extras that no
// source requires (S4), so the page must not show them or ask the backend for their data.
import { existsSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/components/layout/public-shell", () => ({ PublicShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("./home-search", () => ({ HomeSearch: () => <div /> }));

import HomePage from "./page";

const fetchMock = vi.fn();

beforeEach(() => {
  // An empty one-page list for every public list (GEN-05 page shape { items, totalPages }).
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ items: [], totalPages: 1 }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

// source: STATE.md Decisions 2026-12-02 (approved removal of F-fe-shell-auth-10 and F-fe-shell-auth-11)
test("the guest home shows no Featured itineraries and no Popular destinations section", async () => {
  render(await HomePage());
  expect(screen.queryByRole("region", { name: "Featured itineraries" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Popular destinations" })).toBeNull();
});

// source: STATE.md Decisions 2026-12-02 (approved removal of F-fe-shell-auth-10 and F-fe-shell-auth-11):
// with the sections gone, their data (attractions, public itineraries) is not requested
test("the guest home does not request attractions or public itineraries", async () => {
  render(await HomePage());
  const urls = fetchMock.mock.calls.map(([url]) => String(url));
  expect(urls.filter((url) => url.includes("/api/attractions") || url.includes("/api/itineraries/public/search"))).toEqual([]);
});

// source: STATE.md Decisions 2026-12-02 (approved removal of F-fe-shell-auth-8): the /kit gallery is an extra;
// in the App Router a route exists only while its page.tsx exists
test("there is no /kit page", () => {
  expect(existsSync(`${process.cwd()}/src/app/kit/page.tsx`)).toBe(false);
});
