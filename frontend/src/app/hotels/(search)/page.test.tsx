// P-15 Hotel search server page (HTL-11, HTL-12, PAY-04). The page is rendered directly (it is an async
// function); the session, the backend calls, the router and the shell are faked.
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const backendFetch = vi.hoisted(() => vi.fn());
const backendJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendFetch, backendJson }));
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => null, getUnreadCount: async () => 0 }));
vi.mock("@/components/layout/public-shell", () => ({ PublicShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));

import Page from "./page";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  // source: Mock Data UPDATED.xlsx Countries / Cities (Egypt EGP, Cairo)
  backendJson.mockImplementation((path: string) =>
    Promise.resolve(
      path.startsWith("/api/countries")
        ? { items: [{ code: "EG", name: "Egypt", currency: "EGP" }], totalPages: 1 }
        : { items: [{ cityId: "cairo", name: "Cairo", countryCode: "EG" }], totalPages: 1 },
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  backendFetch.mockReset();
  backendJson.mockReset();
});

// source: Excel PAY-04 (Mandatory row 98) "All flight and hotel prices ... shall use a single platform currency";
// GEN-15 (row 103) "understandable labels"; Q-G19-1 answer (team leader, 4 Dec): the search response carries the
// platform currency at the top, so the price filter names it even when no hotel matches (F-fe-hotels-2).
// JPY here is a fake backend value (not the country's currency), so the label can only come from the response.
test("with no hotels found the price filter still names the platform currency from the search response", async () => {
  backendFetch.mockResolvedValue(Response.json({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0, currency: "JPY" }));

  render(await Page({ searchParams: Promise.resolve({ city: "cairo", checkIn: "2027-03-01", checkOut: "2027-03-03", guests: "2" }) }));

  const form = screen.getByRole("form", { name: "Filters" });
  expect(within(form).getByLabelText("Min price (JPY)")).toBeDefined();
  expect(within(form).getByLabelText("Max price (JPY)")).toBeDefined();
});

// source: Excel GEN-02 "validation feedback for invalid input" and GEN-16 "clear feedback ... error states" (team leader,
// 5 Dec: F-fe-hotels-1 is a bug). A negative filter in the URL is not dropped silently: it goes to the search, whose 400
// message is shown in the results, the same way the page already shows min price above max price from the URL.
// Not in source (Q0): the backend message text below is a fake value, so it can only reach the page from the response.
test.each([
  ["minPrice", "-500"],
  ["maxPrice", "-500"],
  ["minRating", "-1"],
])("a negative %s in the URL shows the search's error instead of an unfiltered list", async (key, raw) => {
  backendFetch.mockImplementation((path: string) =>
    Promise.resolve(
      new URLSearchParams(path.split("?")[1]).get(key) === raw
        ? Response.json({ statusCode: 400, message: [`${key} is invalid`] }, { status: 400 })
        : Response.json({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0, currency: "USD" }),
    ),
  );

  render(await Page({ searchParams: Promise.resolve({ city: "cairo", checkIn: "2027-03-01", checkOut: "2027-03-03", guests: "1", [key]: raw }) }));

  const results = screen.getByRole("region", { name: "Hotel search results" });
  expect(within(results).getByRole("alert").textContent).toContain(`${key} is invalid`);
});
