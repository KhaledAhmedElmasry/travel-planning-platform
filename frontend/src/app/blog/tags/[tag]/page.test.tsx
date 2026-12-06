// P-31 Posts by tag (BLG-08). The page is rendered directly (it is an async function); the session, the backend
// call and the shell are faked. The cards, the page header and the pagination are real.
import { existsSync } from "node:fs";
import { cleanup, render, screen, within } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
const getSessionUser = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ getSessionUser, getUnreadCount: vi.fn() }));
vi.mock("@/components/layout/public-shell", () => ({ PublicShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

import type { PostSummary, PostSummaryPage } from "@/components/app/blog/post-card";
import Page, { generateMetadata } from "./page";

beforeEach(() => {
  getSessionUser.mockResolvedValue(null); // a guest: openapi "everyone, including guests"
});
afterEach(() => {
  cleanup();
  backendJson.mockReset();
  getSessionUser.mockReset();
});

// field names: openapi PostSummary / PostSummaryList
const post = (id: string, title = `Post ${id}`): PostSummary => ({
  id,
  title,
  author: { id: "u1", name: "Omar Ali" },
  date: "2026-11-20T10:00:00.000Z",
  excerpt: "A week by the river.",
  tags: ["egypt"],
  likeCount: 7,
  commentCount: 4,
});
const list = (items: PostSummary[], over: Partial<PostSummaryPage> = {}): PostSummaryPage => ({
  items,
  page: 1,
  pageSize: 10,
  total: items.length,
  totalPages: items.length ? 1 : 0,
  ...over,
});
const NONE = list([]);
const TEN = Array.from({ length: 10 }, (_, i) => post(`p${i}`));
const LONGEST = "a".repeat(30); // Excel BLG-08: tags have max 30 characters

type Params = Record<string, string | string[]>;
type SuspenseElement = ReactElement<{ children: ReactElement; fallback: ReactNode }>;

// Next.js 16.4 gives the page its params URL-encoded and generateMetadata its params decoded (seen on the production build).
const props = (tag: string, params: Params, encode: boolean) => ({
  params: Promise.resolve({ tag: encode ? encodeURIComponent(tag) : tag }),
  searchParams: Promise.resolve(params),
});
const page = (tag: string, params: Params = {}) => Page(props(tag, params, true));
const metadata = (tag: string) => generateMetadata(props(tag, {}, false));

function findSuspense(node: ReactNode): SuspenseElement | undefined {
  if (Array.isArray(node)) return node.map(findSuspense).find(Boolean);
  if (!isValidElement(node)) return undefined;
  if (node.type === Suspense) return node as SuspenseElement;
  return findSuspense((node.props as { children?: ReactNode }).children);
}

// Vitest cannot render the async child inside <Suspense>: replace each Suspense with its awaited child.
async function resolve(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolve));
  if (!isValidElement(node)) return node;
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (el.type === Suspense) {
    const child = el.props.children as ReactElement;
    return (child.type as (p: unknown) => Promise<ReactNode>)(child.props);
  }
  if (el.props.children === undefined) return el;
  return { ...el, props: { ...el.props, children: await resolve(el.props.children) } };
}

async function renderPage(tag: string, params: Params = {}, data: PostSummaryPage | null = NONE) {
  backendJson.mockResolvedValue(data);
  render(await resolve(await page(tag, params)));
}

const headings = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const hrefs = () => screen.getAllByRole("link").map((a) => a.getAttribute("href"));

// source: team leader 29 Nov 2026: loading.tsx stays deleted (it would also wrap /blog/[id])
test("there is no loading.tsx", () => {
  expect(existsSync(`${process.cwd()}/src/app/blog/tags/[tag]/page.tsx`)).toBe(true);
  expect(existsSync(`${process.cwd()}/src/app/blog/loading.tsx`)).toBe(false);
  expect(existsSync(`${process.cwd()}/src/app/blog/tags/[tag]/loading.tsx`)).toBe(false);
});

// source: team leader 29 Nov 2026: Suspense exactly as in app/blog/page.tsx; Excel GEN-16 loading feedback
test("while the posts load, the results show an announced loading state", async () => {
  backendJson.mockResolvedValue(NONE);
  const suspense = findSuspense(await page("egypt"));
  expect(suspense).toBeDefined();
  expect(backendJson).not.toHaveBeenCalled(); // only the results wait for the posts
  render(suspense!.props.fallback);
  const status = screen.getByRole("status", { name: "Loading posts" });
  expect(status.querySelectorAll("[data-slot=skeleton]")).toHaveLength(3);
});

// source: Excel GEN-16 loading feedback for user actions (another tag or page is one)
test("each new tag or page shows the loading state again", async () => {
  backendJson.mockResolvedValue(NONE);
  const all = [await page("egypt"), await page("nile"), await page("egypt", { page: "2" })];
  const keys = all.map((el) => findSuspense(el)?.key);
  expect(keys.every(Boolean)).toBe(true);
  expect(new Set(keys).size).toBe(3);
});

// source: PDF section 8.9 GET /api/tags/:tag/posts BLG-08; openapi query page
test("the tag and the page of the URL are sent to GET /api/tags/{tag}/posts", async () => {
  await renderPage("egypt", { page: "2" }, list([post("p1")], { page: 2, total: 11, totalPages: 2 }));
  expect(backendJson.mock.calls).toEqual([["/api/tags/egypt/posts?page=2"]]);
});

// source: Excel BLG-08 only limits the length of a tag; openapi: the tag is one segment of the API path
test.each([
  ["new york", "/api/tags/new%20york/posts?page=1"],
  ["  nile ", "/api/tags/nile/posts?page=1"],
  ["a/b?c#d", "/api/tags/a%2Fb%3Fc%23d/posts?page=1"],
  ["%41", "/api/tags/%2541/posts?page=1"],
  ["100%", "/api/tags/100%25/posts?page=1"],
  ["...", "/api/tags/.../posts?page=1"],
  [LONGEST, `/api/tags/${LONGEST}/posts?page=1`],
])("tag %j asks for %s", async (tag, path) => {
  await renderPage(tag);
  expect(backendJson.mock.calls).toEqual([[path]]);
});

// source: team leader 29 Nov 2026: "." and ".." are tags without posts (dots in the API path would be normalised)
test.each([".", "..", " .", " ..", ".. "])("tag %j is a tag without posts", async (tag) => {
  await renderPage(tag, {}, list(TEN));
  expect(screen.queryAllByRole("article")).toHaveLength(0);
  expect(headings()).toEqual(["No posts with this tag"]);
  expect(backendJson).not.toHaveBeenCalled();
});

// source: Excel BLG-08 "max 30 characters each"; openapi tag minLength 1, maxLength 30; GEN-04
test.each([" ", "a".repeat(31)])("tag %j can't match a post: empty state", async (tag) => {
  await renderPage(tag, {}, list(TEN));
  expect(backendJson).not.toHaveBeenCalled();
  expect(headings()).toEqual(["No posts with this tag"]);
});

// source: Excel GEN-16 "prevent common input errors"; team leader 29 Nov 2026 (#358): an invalid page is page 1
test.each(["0", "-1", "abc", "1.5", ""])("invalid page %j asks for page 1", async (value) => {
  await renderPage("egypt", { page: value });
  expect(backendJson.mock.calls).toEqual([["/api/tags/egypt/posts?page=1"]]);
});

// source: Excel BLG-08 "clickable to list matching posts"; openapi "newest first" (the backend orders); GEN-14 a way back
test("the matching posts are listed in the order of the backend, under the tag", async () => {
  await renderPage("egypt", {}, list([post("b", "Beta"), post("c", "Gamma"), post("a", "Alpha")]));
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("#egypt");
  expect(screen.getAllByRole("article").map((a) => within(a).getByRole("heading").textContent)).toEqual(["Beta", "Gamma", "Alpha"]);
  expect(screen.getByRole("link", { name: "Blog" }).getAttribute("href")).toBe("/blog");
});

// source: Excel GEN-04 friendly empty states; openapi "An unknown tag gives an empty list, not an error"; texts: team leader 29 Nov 2026
test("an unknown tag shows the empty state with a link to all posts", async () => {
  await renderPage("zzz");
  expect(headings()).toEqual(["No posts with this tag"]);
  expect(screen.getByText("“Nothing here… try another tag?”")).toBeDefined();
  expect(screen.getByRole("link", { name: "Browse all posts" }).getAttribute("href")).toBe("/blog");
});

// source: Excel GEN-05 "paginate every list longer than 10 rows (page size 10)"
test("with 11 posts the page links keep the tag", async () => {
  await renderPage("new york", {}, list(TEN, { total: 11, totalPages: 2 }));
  expect(screen.getAllByRole("article")).toHaveLength(10);
  expect(screen.getByRole("link", { name: "Next page" }).getAttribute("href")).toBe("/blog/tags/new%20york?page=2");
});

// source: Excel GEN-05 (only lists longer than 10 rows are paginated)
test("with 10 posts there is no pagination", async () => {
  await renderPage("egypt", {}, list(TEN));
  expect(screen.queryByRole("navigation", { name: "Pagination" })).toBeNull();
});

// source: Excel GEN-04 empty states; GEN-16 recovery options; GEN-05 pages
test("a page past the end links to page 1 of the tag", async () => {
  await renderPage("new york", { page: "9" }, list([], { page: 9, total: 11, totalPages: 2 }));
  expect(headings()).toEqual(["This page is empty"]);
  expect(hrefs()).toEqual(["/blog", "/blog/tags/new%20york"]);
});

// source: Excel GEN-16 error states: a failed load must reach the error page, not look like an empty list
test("a failed load throws to the error page", async () => {
  backendJson.mockResolvedValue(null);
  const load = async () => resolve(await page("egypt"));
  await expect(load()).rejects.toThrow("Could not load the posts with this tag");
});

// source: team leader 29 Nov 2026: the metadata decodes the tag like the page
test.each(["new york", "%41", "100%", "a/b"])("the title and the h1 show the same tag %j", async (tag) => {
  await renderPage(tag);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(`#${tag}`);
  expect((await metadata(tag)).title).toBe(`Posts tagged #${tag}`);
});

// source: team leader 29 Nov 2026: one canonical per tag; openapi "Tags match case-insensitively"; the backend stores
// tags trimmed and in lower case (create-post.dto.ts, update-post.dto.ts normalizeTags)
test.each([
  ["egypt", "/blog/tags/egypt"],
  ["EGypt", "/blog/tags/egypt"],
  [" New York", "/blog/tags/new%20york"],
  ["%41", "/blog/tags/%2541"],
])("the canonical URL of %j is %s", async (tag, canonical) => {
  expect((await metadata(tag)).alternates).toEqual({ canonical });
});

// source: team leader 29 Nov 2026: "." and ".." are tags without posts; a canonical ending in dots would become /blog or /blog/tags
test.each([".", " .."])("tag %j has no canonical URL", async (tag) => {
  expect((await metadata(tag)).alternates).toBeUndefined();
});

// source: team leader 29 Nov 2026: a 30-character unbroken tag must not overflow a phone. jsdom has no layout: this only
// checks the class that breaks the word; e2e/responsive.spec.ts measures the width in a browser.
test("the h1 of the page header can break a long word", async () => {
  await renderPage(LONGEST);
  expect(screen.getByRole("heading", { level: 1 }).classList.contains("wrap-anywhere")).toBe(true);
});
