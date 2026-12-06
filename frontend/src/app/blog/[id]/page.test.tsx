// P-30 Post: the cached page (ISR, .md section 9 "Published Blog Post"). The page is rendered directly (it is an
// async function); fetch, the shell and the interactive parts are faked (post-interactions has its own tests):
// the fakes print the props they get, i.e. exactly what would be written into the cached HTML.
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("next/headers", () => ({
  cookies: () => {
    throw new Error("the cached page must not read cookies");
  },
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/components/layout/public-shell", () => ({ PublicShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("./post-interactions", () => ({
  PostViewerProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  PostActions: (props: object) => <pre data-testid="actions">{JSON.stringify(props)}</pre>,
  PostComments: (props: object) => <pre data-testid="comments">{JSON.stringify(props)}</pre>,
}));

import { BACKEND_URL } from "@/lib/server/backend";
import Page, { generateMetadata, revalidate } from "./page";

const ID = "665f1c2a9b1e8a00123400a1";
const ITINERARY_ID = "665f1c2a9b1e8a00123400b2";

// field names: openapi PostDetailResponse + itineraryId / hidden (team leader 29 Nov 2026)
const post = {
  id: ID,
  title: "Nile week",
  body: "Day one was hot.\nDay two was hotter.",
  author: { id: "u1", name: "Omar Ali" },
  date: "2026-11-20T10:00:00.000Z",
  tags: ["egypt", "new york"],
  images: [
    { id: "i1", url: "/uploads/posts/a.jpg" },
    { id: "i2", url: "/uploads/posts/b.png" },
  ],
  likeCount: 7,
  status: "published",
  hidden: false,
  itineraryId: null as string | null,
  comments: [{ id: "c1", author: { id: "u2", name: "Mona Adel" }, text: "Secret comment", date: "2026-11-21T10:00:00.000Z", hidden: false }],
  commentCount: 1,
};
// source: backend itineraries.service.ts PublicItineraryResponse
const itinerary = {
  id: ITINERARY_ID,
  title: "Cairo and Luxor",
  countryCodes: ["EG"],
  startDate: "2027-03-01",
  visibility: "public",
  author: { id: "u1", name: "Omar Ali" },
  originalAuthor: null,
  days: [{ id: "d1" }, { id: "d2" }, { id: "d3" }],
  transportCosts: [],
  budget: {},
};

const fetchMock = vi.fn();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function backend(routes: Record<string, () => Response>) {
  fetchMock.mockImplementation(async (url: string) => {
    const route = routes[url.replace(BACKEND_URL, "")];
    if (!route) throw new Error(`unexpected ${url}`);
    return route();
  });
}
const countries = () => json(200, { items: [{ code: "EG", name: "Egypt" }], page: 1, pageSize: 10, total: 1, totalPages: 1 });
const call = (path: string) => fetchMock.mock.calls.find(([url]) => url === `${BACKEND_URL}${path}`);
const params = (id = ID) => ({ params: Promise.resolve({ id }) });
const renderPage = async () => render(await Page(params()));

beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

// source: team leader 29 Nov 2026 + Excel GEN-10 "Hidden content is visible only to its author and admins":
// a comment hidden by an admin must not stay in the cached page, so it holds no comments at all
test("the cached page contains no comments and no comment count", async () => {
  backend({ [`/api/posts/${ID}`]: () => json(200, post) });
  const { container } = await renderPage();
  expect(container.innerHTML).not.toContain("Secret comment");
  expect(container.innerHTML).not.toContain("Mona Adel");
  expect(JSON.parse(screen.getByTestId("comments").textContent!)).toEqual({ postId: ID });
});

// source: .md section 9 "Published Blog Post: ISR"; AGENTS.md section 4 (no cookies, tag post:<id>, 60 seconds)
test("the page is cached for a minute with its post tag, read without cookies", async () => {
  backend({ [`/api/posts/${ID}`]: () => json(200, post) });
  await renderPage();
  expect(revalidate).toBe(60);
  expect(call(`/api/posts/${ID}`)![1]).toEqual({ next: { revalidate: 60, tags: [`post:${ID}`] } });
});

// source: team leader 29 Nov 2026 + Excel GEN-10: the backend refreshes the tag with the lower-case id, so an
// upper-case id in the URL must use the same tag (else a hidden post stays in that cached page)
test("an upper-case id in the URL reads and tags the lower-case id, in the page and its metadata", async () => {
  backend({ [`/api/posts/${ID}`]: () => json(200, post), [`/api/posts/${ID.toUpperCase()}`]: () => json(200, post) });
  render(await Page(params(ID.toUpperCase())));
  await generateMetadata(params(ID.toUpperCase()));
  const expected = [`${BACKEND_URL}/api/posts/${ID}`, { next: { revalidate: 60, tags: [`post:${ID}`] } }];
  expect(fetchMock.mock.calls).toEqual([expected, expected]);
});

// source: Excel BLG-02 "a post page showing title, author, date, body, tags, images, like count"; BLG-12 author page; BLG-08 clickable tags
test("title, author link, date, tags, images, body and like count", async () => {
  backend({ [`/api/posts/${ID}`]: () => json(200, post) });
  const { container } = await renderPage();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nile week");
  expect(screen.getByRole("link", { name: "Omar Ali" }).getAttribute("href")).toBe("/authors/u1");
  expect(container.querySelector("time")!.getAttribute("datetime")).toBe("2026-11-20T10:00:00.000Z");
  expect(screen.getByRole("link", { name: "#egypt" }).getAttribute("href")).toBe("/blog/tags/egypt");
  expect(screen.getByRole("link", { name: "#new york" }).getAttribute("href")).toBe("/blog/tags/new%20york");
  expect(screen.getAllByRole("img").map((img) => [img.getAttribute("src"), img.getAttribute("alt")])).toEqual([
    ["/uploads/posts/a.jpg", "Nile week, photo 1"],
    ["/uploads/posts/b.png", "Nile week, photo 2"],
  ]);
  expect(screen.getByText(/Day one was hot\./).textContent).toBe("Day one was hot.\nDay two was hotter.");
  expect(JSON.parse(screen.getByTestId("actions").textContent!)).toEqual({ postId: ID, authorId: "u1", likeCount: 7, status: "published" });
});

// source: team leader 29 Nov 2026 (a "Back to blog" link); Excel GEN-14 "return to previous pages"
test("a link back to the blog", async () => {
  backend({ [`/api/posts/${ID}`]: () => json(200, post) });
  await renderPage();
  expect(screen.queryByRole("link", { name: "Back to blog" })?.getAttribute("href")).toBe("/blog");
});

// source: Excel BLG-13 "attach an itinerary to a post"; team leader 29 Nov 2026 (public endpoint, no cookies, itinerary tag)
test("the attached itinerary is shown as a card", async () => {
  backend({
    [`/api/posts/${ID}`]: () => json(200, { ...post, itineraryId: ITINERARY_ID }),
    [`/api/itineraries/public/${ITINERARY_ID}`]: () => json(200, itinerary),
    "/api/countries?page=1": countries,
  });
  await renderPage();
  expect(screen.queryByRole("link", { name: "Cairo and Luxor" })?.getAttribute("href")).toBe(`/itineraries/${ITINERARY_ID}`);
  const card = within(screen.getByRole("link", { name: "Cairo and Luxor" }).closest("article")!);
  expect(card.getByText("Egypt")).toBeTruthy();
  expect(card.getByText("3 days")).toBeTruthy();
  expect(call(`/api/itineraries/public/${ITINERARY_ID}`)![1]).toEqual({ next: { revalidate: 60, tags: [`itinerary:${ITINERARY_ID}`] } });
});

// source: team leader 29 Nov 2026: 404 (private, hidden or deleted itinerary) = no card
test("an itinerary that is not public: the post without a card", async () => {
  backend({
    [`/api/posts/${ID}`]: () => json(200, { ...post, itineraryId: ITINERARY_ID }),
    [`/api/itineraries/public/${ITINERARY_ID}`]: () => json(404, { statusCode: 404, message: "Itinerary not found." }),
    "/api/countries?page=1": countries,
  });
  await renderPage();
  expect(call(`/api/itineraries/public/${ITINERARY_ID}`)).toBeDefined();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nile week");
  expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
  expect(document.querySelector('a[href^="/itineraries/"]')).toBeNull();
});

// source: team leader 29 Nov 2026: itineraryId null = nothing attached
test("no itinerary attached: no itinerary is read", async () => {
  backend({ [`/api/posts/${ID}`]: () => json(200, post) });
  await renderPage();
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([`${BACKEND_URL}/api/posts/${ID}`]);
});

// source: Excel GEN-10 (a hidden post or a draft is a 404 in the cached page); openapi GET /api/posts/{id} 400 for a bad id
test.each([404, 400])("backend answer %i: the 404 page, not indexed", async (status) => {
  backend({ [`/api/posts/${ID}`]: () => json(status, { statusCode: status, message: "Post not found." }) });
  await expect(Page(params())).rejects.toThrow("NOT_FOUND");
  expect(await generateMetadata(params())).toEqual({ title: "Post not found", robots: { index: false } });
});

// source: .md section 9 ISR: the last good page stays when a refresh fails, so an error must throw (not become a cached 404)
test("backend answer 500: throws", async () => {
  backend({ [`/api/posts/${ID}`]: () => json(500, {}) });
  await expect(Page(params())).rejects.toThrow("Could not load the post (500)");
});

// source: page header ".md section 9; add SEO metadata"
test("SEO metadata: title, description, canonical, Open Graph, no comments", async () => {
  backend({ [`/api/posts/${ID}`]: () => json(200, { ...post, body: `${"word ".repeat(60)}end` }) });
  const meta = await generateMetadata(params());
  expect(meta.title).toBe("Nile week");
  expect(meta.alternates).toEqual({ canonical: `/blog/${ID}` });
  expect(meta.description!.length).toBeLessThanOrEqual(160);
  expect(meta.description!.endsWith("word…")).toBe(true);
  expect(meta.openGraph).toMatchObject({ type: "article", title: "Nile week", images: [{ url: "/uploads/posts/a.jpg" }] });
  expect(JSON.stringify(meta)).not.toContain("Secret comment");
});
