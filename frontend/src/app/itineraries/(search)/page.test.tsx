// P-27 Explore itineraries server page (ITN-21). The page is rendered directly (it is an async function);
// the session, the backend calls and the shell are faked, so this checks what the page asks the backend and shows.
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
const getSessionUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ getSessionUser, getUnreadCount }));
vi.mock("@/components/layout/public-shell", () => ({
  PublicShell: ({ children, user, unreadNotifications }: { children: ReactNode; user: unknown; unreadNotifications: number }) => (
    <div data-testid="shell" data-user={user ? "yes" : "no"} data-unread={unreadNotifications}>{children}</div>
  ),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import Page from "./page";

afterEach(() => {
  cleanup();
  backendJson.mockReset();
  getSessionUser.mockReset();
  getUnreadCount.mockReset();
});

// openapi ItinerarySummary / Country / City (Mock Data UPDATED Countries.csv: EG Egypt EGP; Cities.csv: cairo)
const ONE = { id: "it-1", title: "Nile week", countryCodes: ["EG"], startDate: "2027-04-10", numberOfDays: 4, visibility: "public" };
const RESULTS = { items: [ONE], page: 1, pageSize: 10, total: 1, totalPages: 1 };
const COUNTRIES = [{ code: "EG", name: "Egypt", currency: "EGP" }, { code: "AE", name: "United Arab Emirates", currency: "AED" }];
const CITIES = [{ cityId: "cairo", name: "Cairo", countryCode: "EG" }];

function backendWith(results: unknown, user: unknown = null) {
  getSessionUser.mockResolvedValue(user);
  getUnreadCount.mockResolvedValue(3);
  backendJson.mockImplementation(async (path: string) => {
    if (path.startsWith("/api/itineraries/public/search")) return results;
    if (path.startsWith("/api/countries")) {
      const page = Number(path.split("page=")[1]);
      return { items: page === 1 ? [COUNTRIES[0]] : [COUNTRIES[1]], page, pageSize: 1, total: 2, totalPages: 2 };
    }
    if (path.startsWith("/api/cities")) return { items: CITIES, page: 1, pageSize: 10, total: 1, totalPages: 1 };
    return null;
  });
}
const searchCall = () => backendJson.mock.calls.map(([p]) => p as string).filter((p) => p.startsWith("/api/itineraries/public/search"));

// source: Excel ITN-21 "search public itineraries by keyword ... filter results by duration (min/max days) and by country or city";
// PDF 8.8 GET /api/itineraries/public/search (ITN-20, ITN-21); PDF section 9 "Public Itinerary Search | Dynamic SSR"
test("the keyword, min/max days, country, city and page in the URL are all sent to GET /api/itineraries/public/search", async () => {
  backendWith(RESULTS);

  render(await Page({ searchParams: Promise.resolve({ keyword: "nile", minDays: "2", maxDays: "5", country: "EG", city: "cairo", page: "3" }) }));

  expect(searchCall()).toEqual(["/api/itineraries/public/search?keyword=nile&minDays=2&maxDays=5&country=EG&city=cairo&page=3"]);
});

// source: Excel ITN-21 (a guest may search with no criteria); openapi: every search parameter is optional
test("without criteria the search is requested with no query string", async () => {
  backendWith(RESULTS);

  render(await Page({ searchParams: Promise.resolve({}) }));

  expect(searchCall()).toEqual(["/api/itineraries/public/search"]);
});

// source: Excel ITN-21 "filter ... by country or city": the filter lists come from every page of GET /api/countries and /api/cities (GEN-05: 10 per page)
test("the country filter offers the countries of every backend page", async () => {
  backendWith(RESULTS);

  render(await Page({ searchParams: Promise.resolve({}) }));

  const asked = backendJson.mock.calls.map(([p]) => p as string);
  expect(asked).toContain("/api/countries?page=1");
  expect(asked).toContain("/api/countries?page=2");
  expect(asked).toContain("/api/cities?page=1");
});

// source: Excel ITN-21 "search public itineraries" actors Guest, Registered User; Q-fe: guests see the page (no session)
test("a guest sees the page without asking for notifications", async () => {
  backendWith(RESULTS, null);

  render(await Page({ searchParams: Promise.resolve({}) }));

  expect(screen.getByTestId("shell").getAttribute("data-user")).toBe("no");
  expect(screen.getByTestId("shell").getAttribute("data-unread")).toBe("0");
  expect(getUnreadCount).not.toHaveBeenCalled();
});

test("a signed-in user gets the shell with the unread notification count", async () => {
  backendWith(RESULTS, { id: "u1", name: "Mona", role: "user" });

  render(await Page({ searchParams: Promise.resolve({}) }));

  expect(screen.getByTestId("shell").getAttribute("data-user")).toBe("yes");
  expect(screen.getByTestId("shell").getAttribute("data-unread")).toBe("3");
});

// source: Excel ITN-21 "view a public itinerary read-only": each result links to /itineraries/[id]; full country names from GET /api/countries
test("each result shows its title and country name and opens the public itinerary", async () => {
  backendWith(RESULTS);

  render(await Page({ searchParams: Promise.resolve({}) }));

  expect(screen.getByRole("heading", { level: 1, name: "Explore itineraries" })).toBeTruthy();
  const card = screen.getByRole("article");
  expect(within(card).getByRole("link", { name: "Nile week" }).getAttribute("href")).toBe("/itineraries/it-1");
  expect(within(card).getByText("Egypt")).toBeTruthy();
});

// source: Excel GEN-04 empty state; team leader answer 24 Nov (wording "No itineraries found")
test("no matches shows the empty state", async () => {
  backendWith({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 });

  render(await Page({ searchParams: Promise.resolve({ keyword: "zzz" }) }));

  expect(screen.getByText("No itineraries found")).toBeTruthy();
  expect(screen.queryByRole("article")).toBeNull();
});

// source: Excel GEN-05 pagination (10 per page): the page links keep the criteria
test("with several pages the next link keeps the criteria", async () => {
  backendWith({ items: [ONE], page: 1, pageSize: 10, total: 25, totalPages: 3 });

  render(await Page({ searchParams: Promise.resolve({ keyword: "nile" }) }));

  const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
  expect(hrefs).toContain("/itineraries?keyword=nile&page=2");
});

// not in source (Q0): a failed search load is an error page (error boundary), not an empty list
test("a failed search request throws instead of showing an empty list", async () => {
  backendWith(null);

  await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow("Could not load the itineraries");
});
