// /sitemap.xml (.md section 9 SEO): the public pages, plus every public itinerary (P-28, ISR).
import { afterEach, expect, test, vi } from "vitest";
import sitemap from "./sitemap";

afterEach(() => {
  vi.unstubAllGlobals();
});

const STATIC = ["/", "/flights", "/hotels", "/itineraries", "/blog", "/login", "/signup", "/terms"].map(
  (path) => `http://localhost:3001${path === "/" ? "" : path}`,
);

type ListPage = { items: object[]; totalPages: number };

// Answers GET /api/itineraries/public/search with `pages` and GET /api/posts with `posts` (404 for any other page).
function backend(pages: Record<number, ListPage>, posts: Record<number, ListPage> = {}) {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) => {
    const { pathname, searchParams } = new URL(url);
    const page = Number(searchParams.get("page"));
    const body = pathname === "/api/posts" ? posts[page] : pages[page];
    return body ? new Response(JSON.stringify(body)) : new Response("", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// source: team leader (24 Nov, Q2: static public routes; Q9: /kit is not in the sitemap)
test("lists the static public pages with absolute URLs, and not the private, noindex or kit pages", async () => {
  backend({ 1: { items: [], totalPages: 0 } });
  const urls = (await sitemap()).map((e) => e.url);
  expect(urls).toEqual(STATIC);
  for (const hidden of ["/kit", "/home", "/account", "/forgot-password", "/reset-password", "/verify-email"]) {
    expect(urls).not.toContain(`http://localhost:3001${hidden}`);
  }
});

// source: team leader (24 Nov, Q2: ISR detail pages where the ids can be listed) + .md section 9 "Public Itinerary Detail"
test("adds every public itinerary from all pages of GET /api/itineraries/public/search", async () => {
  const fetchMock = backend({
    1: { items: [{ id: "a1" }, { id: "a2" }], totalPages: 2 },
    2: { items: [{ id: "b1" }], totalPages: 2 },
  });
  const urls = (await sitemap()).map((e) => e.url);
  expect(urls).toEqual([
    ...STATIC,
    "http://localhost:3001/itineraries/a1",
    "http://localhost:3001/itineraries/a2",
    "http://localhost:3001/itineraries/b1",
  ]);
  expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/api\/itineraries\/public\/search\?page=1$/);
  // Public data only: no cookies, cached like the ISR pages.
  expect(fetchMock.mock.calls[0][1]).toEqual({ next: { revalidate: 60 } });
});

// source: frontend/src/app/page.tsx (the backend may be down during next build: the page still builds)
test("still returns the static pages when the backend is not reachable", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("ECONNREFUSED"))));
  expect((await sitemap()).map((e) => e.url)).toEqual(STATIC);
});

// source: description line 603 (C18) "Public pages should include appropriate metadata for SEO where applicable";
// section 9 lines 582 + 584: "Published Blog Post" and "Public Author Page" are ISR / Static public pages; finding
// F-fe-shell-auth-5 (the sitemap left them out). Listing them from GET /api/posts (published posts of active
// authors, 10 per page, GEN-05), each author once: not in source (Q0).
test("adds every published post and each of their authors once, from all pages of GET /api/posts", async () => {
  const fetchMock = backend(
    { 1: { items: [{ id: "i1" }], totalPages: 1 } },
    {
      1: { items: [{ id: "p1", author: { id: "u1", name: "Omar Ali" } }, { id: "p2", author: { id: "u2", name: "Mona Adel" } }], totalPages: 2 },
      2: { items: [{ id: "p3", author: { id: "u1", name: "Omar Ali" } }], totalPages: 2 },
    },
  );
  const urls = (await sitemap()).map((e) => e.url);
  expect(urls).toEqual([
    ...STATIC,
    "http://localhost:3001/itineraries/i1",
    "http://localhost:3001/blog/p1",
    "http://localhost:3001/blog/p2",
    "http://localhost:3001/blog/p3",
    "http://localhost:3001/authors/u1",
    "http://localhost:3001/authors/u2",
  ]);
  const postCalls = fetchMock.mock.calls.filter(([url]) => new URL(url).pathname === "/api/posts");
  expect(postCalls.map(([url]) => new URL(url).search)).toEqual(["?page=1", "?page=2"]);
  // Public data only: no cookies, cached like the ISR pages.
  expect(postCalls[0][1]).toEqual({ next: { revalidate: 60 } });
});
