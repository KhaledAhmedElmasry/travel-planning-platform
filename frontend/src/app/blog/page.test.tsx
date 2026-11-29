// P-29 Blog listing and search (BLG-02, BLG-09). The page is rendered directly (it is an async function);
// the session, the backend call, the shell and the router are faked. The cards and the search bar are real.
import { existsSync } from "node:fs";
import { cleanup, render, screen, within } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
const getSessionUser = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ getSessionUser, getUnreadCount: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/layout/public-shell", () => ({ PublicShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

import type { PostSummary, PostSummaryPage } from "@/components/app/blog/post-card";
import Page from "./page";

beforeEach(() => {
  getSessionUser.mockResolvedValue(null); // a guest: BLG-02 and BLG-09 are for guests too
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

type Params = Record<string, string | string[]>;
type SuspenseElement = ReactElement<{ children: ReactElement; fallback: ReactNode }>;
const page = (params: Params = {}) => Page({ searchParams: Promise.resolve(params) });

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

async function renderPage(params: Params = {}, data: PostSummaryPage = NONE) {
  backendJson.mockResolvedValue(data);
  render(await resolve(await page(params)));
}

function sent() {
  expect(backendJson).toHaveBeenCalledTimes(1);
  const url = new URL(backendJson.mock.calls[0][0] as string, "http://x");
  return { path: url.pathname, ...Object.fromEntries(url.searchParams) } as Record<string, string>;
}
const query = (href: string | null) => Object.fromEntries(new URL(href!, "http://x").searchParams);
const hrefs = () => screen.getAllByRole("link").map((a) => a.getAttribute("href"));

// source: user decision 29 Nov (#358): the loading state covers only the results of /blog, not the pages below it
test("there is no loading.tsx that would also wrap /blog/[id]", () => {
  expect(existsSync(`${process.cwd()}/src/app/blog/page.tsx`)).toBe(true);
  expect(existsSync(`${process.cwd()}/src/app/blog/loading.tsx`)).toBe(false);
});

// source: user decision 29 Nov (#358): skeleton in a Suspense around the results, announced (role="status" + label);
// Excel GEN-16 "clear feedback for user actions, including loading"
test("while the posts load, the results show an announced loading state", async () => {
  backendJson.mockResolvedValue(NONE);
  const suspense = findSuspense(await page());
  expect(suspense).toBeDefined();
  expect(backendJson).not.toHaveBeenCalled(); // only the results wait for the posts
  render(suspense!.props.fallback);
  const status = screen.getByRole("status");
  expect(status.getAttribute("aria-label")).toBeTruthy();
  expect(status.querySelectorAll("[data-slot=skeleton]").length).toBeGreaterThan(0);
});

// source: Excel GEN-16 loading feedback for user actions (a new search, tag or page is one)
test("each new keyword, tag or page shows the loading state again", async () => {
  backendJson.mockResolvedValue(NONE);
  const all: Params[] = [{}, { keyword: "nile" }, { tag: "nile" }, { page: "2" }];
  const keys: unknown[] = [];
  for (const params of all) keys.push(findSuspense(await page(params))?.key);
  expect(keys.every(Boolean)).toBe(true);
  expect(new Set(keys).size).toBe(4);
});

// source: user decision 29 Nov (#358), Suspense around the results: React mixes up siblings with the same key, the results need their own
test("the search bar and the results never share a React key", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const content = (await page()).props.children[1] as ReactElement<{ children: ReactElement[] }>;
  render(<>{content.props.children.map((el) => <i key={el.key} />)}</>);
  expect(error).not.toHaveBeenCalled();
  error.mockRestore();
});

// source: PDF .md section 8.9 "GET /api/posts BLG-02, BLG-09"; Excel BLG-02 filter by tag, BLG-09 keyword; openapi keyword, tag, page
test("keyword, tag and page of the URL are sent to GET /api/posts", async () => {
  await renderPage({ keyword: "pyramids", tag: "new york", page: "2" }, list([post("p1")], { page: 2, total: 11, totalPages: 2 }));
  expect(sent()).toEqual({ path: "/api/posts", keyword: "pyramids", tag: "new york", page: "2" });
});

// source: Excel BLG-02 "browse a paginated list of published posts" (no criteria needed); openapi GET /api/posts
test("without criteria only the page is sent", async () => {
  await renderPage();
  expect(sent()).toEqual({ path: "/api/posts", page: "1" });
});

// source: Excel GEN-16 "prevent common input errors"; team leader 29 Nov (#358): an invalid page is page 1
test.each(["0", "-1", "abc", "1.5", ""])("invalid page %j asks for page 1", async (value) => {
  await renderPage({ page: value });
  expect(sent().page).toBe("1");
});

// source: team leader 29 Nov (#358): the criteria are trimmed; Excel GEN-16 "prevent common input errors"
test("the criteria of the URL are trimmed and blank ones are left out", async () => {
  await renderPage({ keyword: "  nile  ", tag: "   " });
  expect(sent()).toEqual({ path: "/api/posts", keyword: "nile", page: "1" });
});

// source: Excel BLG-09 "ordered by interaction score (likes + comments) descending, with newest first as a tie-breaker":
// GET /api/posts orders (openapi), the page must not reorder
test("the posts keep the order of the backend", async () => {
  await renderPage(
    { keyword: "x" },
    list([
      { ...post("b", "Beta"), likeCount: 1 },
      { ...post("c", "Gamma"), likeCount: 9, date: "2026-11-25T10:00:00.000Z" },
      { ...post("a", "Alpha"), likeCount: 5, date: "2026-11-01T10:00:00.000Z" },
    ]),
  );
  expect(screen.getAllByRole("article").map((a) => within(a).getByRole("heading").textContent)).toEqual(["Beta", "Gamma", "Alpha"]);
});

// source: Excel BLG-09 "or no results"; GEN-04 friendly empty states; GEN-16 recovery options
test("a search without a match says no results and links to all posts", async () => {
  await renderPage({ keyword: "zzz" });
  expect(screen.getByRole("heading", { name: /no results/i })).toBeDefined();
  expect(screen.queryAllByRole("article")).toHaveLength(0);
  expect(hrefs()).toContain("/blog");
});

// source: Excel BLG-02 "filterable by tag"; GEN-04 empty state when a search has no results
test("a tag without posts shows an empty state", async () => {
  await renderPage({ tag: "zzz" });
  expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1);
  expect(hrefs()).toContain("/blog");
});

// source: Excel GEN-04 "friendly empty states when a list or search has no results"; BLG-09 "no results" belongs to a search
test("a blog without posts shows an empty state that is not the search one", async () => {
  await renderPage();
  expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1);
  expect(screen.queryByRole("heading", { name: /no results/i })).toBeNull();
});

// source: Excel GEN-05 "paginate every list longer than 10 rows (page size 10)"; BLG-02, BLG-09 the criteria stay
test("with 11 posts the page links keep the keyword and the tag", async () => {
  await renderPage({ keyword: "nile & delta", tag: "new york" }, list(TEN, { total: 11, totalPages: 2 }));
  expect(screen.getAllByRole("article")).toHaveLength(10);
  const next = screen.getByRole("link", { name: "Next page" }).getAttribute("href");
  expect(query(next)).toEqual({ keyword: "nile & delta", tag: "new york", page: "2" });
});

// source: Excel GEN-05 (only lists longer than 10 rows are paginated)
test("with 10 posts there is no pagination", async () => {
  await renderPage({}, list(TEN));
  expect(screen.queryByRole("navigation", { name: "Pagination" })).toBeNull();
});

// source: Excel GEN-04 empty states; GEN-16 recovery options; GEN-05 pages
test("a page past the end shows an empty state that links to page 1 with the same criteria", async () => {
  await renderPage({ keyword: "nile", tag: "egypt", page: "9" }, list([], { page: 9, total: 11, totalPages: 2 }));
  expect(screen.queryAllByRole("article")).toHaveLength(0);
  expect(screen.queryByRole("heading", { name: /no results/i })).toBeNull();
  const [href] = hrefs();
  expect(new URL(href!, "http://x").pathname).toBe("/blog");
  expect(query(href)).toEqual({ keyword: "nile", tag: "egypt" });
});

// source: Excel GEN-16 error states: a failed load must reach the error page, not look like an empty list
test("a failed load throws to the error page", async () => {
  backendJson.mockResolvedValue(null);
  const load = async () => resolve(await page());
  await expect(load()).rejects.toThrow();
});
