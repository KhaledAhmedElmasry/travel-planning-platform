// P-32 Author page (BLG-12). The page is rendered directly (it is an async function); fetch, the shell and the
// router are faked. `searchParams` null = the prerender: useSearchParams cannot answer, so the HTML that Next.js
// caches holds the Suspense fallback.
import { cleanup, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const nav = vi.hoisted(() => ({ searchParams: null as URLSearchParams | null }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  usePathname: () => "/authors/665f1c2a9b1e8a0012345678",
  useSearchParams: () => {
    if (!nav.searchParams) throw new Error("no search params while prerendering");
    return nav.searchParams;
  },
}));
vi.mock("@/components/layout/public-shell", () => ({ PublicShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));

import Page, { generateMetadata, revalidate } from "./page";

const ID = "665f1c2a9b1e8a0012345678";
const fetchMock = vi.fn();

// field names: openapi PublicAuthorPageResponse (PostSummary, ItinerarySummary)
const post = { id: "p1", title: "Nile in winter", author: { id: ID, name: "Mona Hassan" }, date: "2026-11-20T10:00:00.000Z", excerpt: "A week by the river.", tags: ["egypt"], likeCount: 7, commentCount: 4 };
const itinerary = { id: "i1", title: "Cairo weekend", countryCodes: ["EG"], startDate: "2027-03-01", numberOfDays: 3, visibility: "public" };
const list = (items: unknown[], total = items.length) => ({ items, page: 1, pageSize: 10, total, totalPages: Math.ceil(total / 10) });
const body = { author: { id: ID, name: "Mona Hassan", createdAt: "2026-10-10T09:00:00.000Z" }, posts: list([post], 12), itineraries: list([itinerary]) };

function backend(author: unknown = body, status = 200) {
  fetchMock.mockImplementation(async (url: string) =>
    String(url).includes("/api/countries")
      ? Response.json({ items: [{ code: "EG", name: "Egypt" }], totalPages: 1 })
      : Response.json(author, { status }),
  );
}
const props = (id = ID) => ({ params: Promise.resolve({ id }) });
const authorCall = () => fetchMock.mock.calls.find(([url]) => String(url).includes("/api/authors/")) as [string, { next: { tags: string[]; revalidate: number } } & RequestInit];

beforeEach(() => {
  nav.searchParams = null;
  vi.stubGlobal("fetch", fetchMock);
  backend();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

// source: PDF section 9 "Public Author Page: ISR / Static Rendering"; Excel BLG-12 "published posts and public
// itineraries"; team leader 29 Nov 2026 (page 1 of both lists is the Suspense fallback)
test("the cached HTML holds page 1 of the posts and of the public itineraries", async () => {
  const html = document.createElement("div");
  html.innerHTML = renderToString(await Page(props()));

  const titles = [...html.querySelectorAll("article a")].map((a) => [a.textContent, a.getAttribute("href")]);
  expect(titles).toContainEqual(["Nile in winter", "/blog/p1"]);
  expect(titles).toContainEqual(["Cairo weekend", "/itineraries/i1"]);
});

// source: team leader 29 Nov 2026 (the revalidation tag must match for uppercase ids); Excel ACC-12 (a deactivated
// author's content disappears); lib/cache-tags isCacheTag accepts lowercase ids only
test("an uppercase id reads the author and tags the cache with the lowercase id", async () => {
  await Page(props(ID.toUpperCase()));

  const [url, init] = authorCall();
  expect(url.endsWith(`/api/authors/${ID}`)).toBe(true);
  expect(init.next.tags).toEqual([`author:${ID}`]);
});

// source: PDF section 9 ISR; AGENTS.md section 4 (revalidate 60, no cookies); openapi GET /api/authors/{id} is public
test("the author is read without cookies and cached for 60 seconds", async () => {
  await Page(props());

  const [, init] = authorCall();
  expect(revalidate).toBe(60);
  expect(Object.keys(init)).toEqual(["next"]);
  expect(init.next.revalidate).toBe(60);
});

// source: Excel BLG-12 "the author's name, join date, published posts and public itineraries"
test("the page shows the author's name and join date above both lists", async () => {
  nav.searchParams = new URLSearchParams();
  render(await Page(props()));

  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Mona Hassan");
  expect(document.querySelector("header time")?.textContent).toBe("10 Oct 2026");
  expect(screen.getAllByRole("heading").map((h) => `${h.tagName} ${h.textContent}`)).toEqual([
    "H1 Mona Hassan", "H2 Posts", "H3 Nile in winter", "H2 Public itineraries", "H3 Cairo weekend",
  ]);
  expect(within(screen.getByRole("region", { name: "Public itineraries" })).getByText("Egypt")).toBeTruthy();
});

// source: team leader 29 Nov 2026 (dates as on the /blog cards, written by the server)
test("the lists get the server's time zone for their dates", async () => {
  const before = process.env.TZ;
  process.env.TZ = "Pacific/Kiritimati"; // UTC+14
  try {
    const page = await Page(props());
    process.env.TZ = "UTC"; // the browser
    const html = document.createElement("div");
    html.innerHTML = renderToString(page);
    // 10:00Z is midnight of the next day at UTC+14
    expect(html.querySelector("article time")?.textContent).toBe("21 Nov 2026");
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});

// source: openapi 404 "Author not found or deactivated." and 400 for a bad id; Excel ACC-12
test.each([404, 400])("a backend %i shows the 404 page", async (status) => {
  backend({ statusCode: status, message: "no" }, status);
  await expect(Page(props())).rejects.toThrow("NEXT_NOT_FOUND");
});

// source: Excel GEN-16 (a failed load is an error with a retry, src/app/error.tsx, never a cached empty page)
test("a backend failure is an error, not a 404", async () => {
  backend({ statusCode: 500, message: "no" }, 500);
  await expect(Page(props())).rejects.toThrow("Could not load the author (500)");
});

// source: PR #360 "a code is shown when the list can't be read"
test("country codes are shown when the country list cannot be read", async () => {
  fetchMock.mockImplementation(async (url: string) => {
    if (String(url).includes("/api/countries")) throw new TypeError("fetch failed");
    return Response.json(body);
  });
  nav.searchParams = new URLSearchParams();
  render(await Page(props()));
  expect(within(screen.getByRole("region", { name: "Public itineraries" })).getByText("EG")).toBeTruthy();
});

// source: PDF section 9 "Public pages should include appropriate metadata for SEO"
test("the metadata has the author's name, a description and the canonical address", async () => {
  const metadata = await generateMetadata(props(ID.toUpperCase()));
  expect(metadata.title).toBe("Mona Hassan");
  expect(metadata.description).toBe("Travel posts and public itineraries by Mona Hassan on Yallaway.");
  expect(metadata.alternates).toEqual({ canonical: `/authors/${ID}` });
});
