// P-32 lists (BLG-12): page 1 comes from the cached page, other pages (?postsPage=, ?itinerariesPage=) are read
// in the browser. Only fetch and the router are faked; go() is a navigation to another query of the same page.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const nav = vi.hoisted(() => ({ query: "" }));
const PATH = "/authors/665f1c2a9b1e8a0012345678";
vi.mock("next/navigation", () => ({
  usePathname: () => "/authors/665f1c2a9b1e8a0012345678",
  useSearchParams: () => new URLSearchParams(nav.query),
}));

import { AuthorListsView, type AuthorLists } from "./author-lists";

// field names: openapi PublicAuthorPageResponse (PostSummary, ItinerarySummary, PaginatedList)
const ID = "665f1c2a9b1e8a0012345678";
const post = (n: number) => ({ id: `p${n}`, title: `Post ${n}`, author: { id: ID, name: "Mona Hassan" }, date: "2026-11-20T10:00:00.000Z", excerpt: "", tags: [], likeCount: 0, commentCount: 0 });
const trip = (n: number) => ({ id: `i${n}`, title: `Trip ${n}`, countryCodes: ["EG"], startDate: "2027-03-01", numberOfDays: 3, visibility: "public" as const });

// GEN-05: page size 10; a page past the end has no items
function list<T>(make: (n: number) => T, total: number, page = 1) {
  const first = (page - 1) * 10 + 1;
  const items = Array.from({ length: Math.max(0, Math.min(10, total - first + 1)) }, (_, i) => make(first + i));
  return { items, page, pageSize: 10, total, totalPages: Math.ceil(total / 10) };
}
const lists = (posts: number, trips: number, postsPage = 1, tripsPage = 1): AuthorLists => ({ posts: list(post, posts, postsPage), itineraries: list(trip, trips, tripsPage) });

const fetchMock = vi.fn();
const calls = () => fetchMock.mock.calls.map(([url]) => String(url));

/** The backend: answers the pages that were asked. */
function backend(posts: number, trips: number) {
  fetchMock.mockImplementation(async (url: string) => {
    const query = new URL(url, "http://x").searchParams;
    return Response.json(lists(posts, trips, Number(query.get("postsPage") ?? 1), Number(query.get("itinerariesPage") ?? 1)));
  });
}

async function view(query = "", initial = lists(25, 25), timeZone = "UTC") {
  nav.query = query;
  const ui = () => <AuthorListsView authorId={ID} initial={initial} countryNames={{ EG: "Egypt" }} timeZone={timeZone} />;
  const { rerender } = render(ui());
  await act(async () => {});
  return {
    go: async (next: string) => {
      nav.query = next;
      await act(async () => rerender(ui()));
    },
  };
}

const posts = () => screen.getByRole("region", { name: "Posts" });
const trips = () => screen.getByRole("region", { name: "Public itineraries" });
const titles = (region: HTMLElement) => within(region).queryAllByRole("article").map((a) => a.querySelector("a")?.textContent);
const range = (word: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${word} ${from + i}`);

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  backend(25, 25);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

// source: Excel BLG-12 "published posts and public itineraries"; PDF section 9 (page 1 is in the cached page)
test("page 1 of both lists comes from the cached page, without a request", async () => {
  await view();

  expect(titles(posts())).toEqual(range("Post", 1, 10));
  expect(titles(trips())).toEqual(range("Trip", 1, 10));
  expect(fetchMock).not.toHaveBeenCalled();
});

// source: Excel BLG-12; openapi "paginated separately with postsPage and itinerariesPage" (GEN-05)
test("each list shows its own page from the URL", async () => {
  await view("postsPage=3&itinerariesPage=2");

  expect(titles(posts())).toEqual(range("Post", 21, 25));
  expect(titles(trips())).toEqual(range("Trip", 11, 20));
});

// source: Excel GEN-05 (page size 10); openapi postsPage / itinerariesPage
test("a pager changes only its own page in the URL, and page 1 is the plain address", async () => {
  await view("postsPage=2&itinerariesPage=3");

  const href = (region: HTMLElement, name: string) => within(region).getByRole("link", { name }).getAttribute("href");
  expect(href(posts(), "Next page")).toBe(`${PATH}?postsPage=3&itinerariesPage=3`);
  expect(href(posts(), "1")).toBe(`${PATH}?itinerariesPage=3`);
  expect(href(trips(), "2")).toBe(`${PATH}?postsPage=2&itinerariesPage=2`);
  expect(href(trips(), "1")).toBe(`${PATH}?postsPage=2`);
});

// source: team leader 29 Nov 2026 (a page past the end links back to page 1, as P-33 My posts); Excel GEN-16 recovery options
test("a posts page past the end says so and links to page 1 of the posts only", async () => {
  await view("postsPage=99&itinerariesPage=2");

  expect(within(posts()).getByText("This page is empty")).toBeTruthy();
  expect(within(posts()).queryAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Go to page 1", `${PATH}?itinerariesPage=2`]]);
  expect(within(posts()).queryByRole("navigation")).toBeNull();
  expect(titles(trips())).toEqual(range("Trip", 11, 20));
});

// source: team leader 29 Nov 2026; Excel GEN-16
test("an itineraries page past the end says so and links to page 1 of the itineraries only", async () => {
  await view("postsPage=2&itinerariesPage=99");

  expect(within(trips()).getByText("This page is empty")).toBeTruthy();
  expect(within(trips()).queryAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Go to page 1", `${PATH}?postsPage=2`]]);
  expect(within(trips()).queryByRole("navigation")).toBeNull();
});

// source: team leader 29 Nov 2026 (huge numbers behave like a page past the end). The backend multiplies the page
// by 10 and MongoDB refuses a skip above 2^63, so the page it is asked for has to stay below that.
test.each(["1e21", "99999999999999999999999", "1e400", "9007199254740993"])("?postsPage=%s behaves like a page past the end", async (huge) => {
  await view(`postsPage=${huge}`);

  const asked = calls().map((url) => new URL(url, "http://x").searchParams.get("postsPage"));
  expect(asked).toEqual([expect.stringMatching(/^\d{2,15}$/)]);
  expect(within(posts()).getByText("This page is empty")).toBeTruthy();
});

// source: openapi postsPage "minimum: 1, default: 1"
test.each(["0", "-2", "1.5", "abc", ""])("?postsPage=%s is page 1", async (bad) => {
  await view(`postsPage=${bad}`);

  expect(titles(posts())).toEqual(range("Post", 1, 10));
  expect(fetchMock).not.toHaveBeenCalled();
});

// source: team leader 29 Nov 2026 (paging one list must not replace the other list); Excel GEN-16 loading feedback
test("while one list loads another page, the other list stays and nothing is asked for it", async () => {
  const { go } = await view();
  const kept = within(trips()).getAllByRole("article");
  fetchMock.mockReturnValue(new Promise(() => {}));

  await go("postsPage=2");

  expect(screen.queryAllByRole("article")).toEqual(kept);
  expect(within(posts()).getByRole("status").getAttribute("aria-label")).toBe("Loading posts");
  expect(within(trips()).queryByRole("status")).toBeNull();
  expect(calls()).toHaveLength(1);
});

// source: Excel GEN-16 loading feedback: the items of the page that was left are not shown as the new page's
test("while page 3 loads, page 2 is not shown as page 3", async () => {
  const { go } = await view("postsPage=2");
  fetchMock.mockReturnValue(new Promise(() => {}));

  await go("postsPage=3");

  expect(titles(posts())).toEqual([]);
  expect(within(posts()).getByRole("status").getAttribute("aria-label")).toBe("Loading posts");
  expect(within(posts()).getByRole("link", { name: "3" }).getAttribute("aria-current")).toBe("page");
});

// source: team leader 29 Nov 2026 (paging one list must not replace the other list)
test("a list on page 2 stays as it is while the other list is paged", async () => {
  const { go } = await view("postsPage=2");
  expect(titles(posts())).toEqual(range("Post", 11, 20));
  const kept = within(posts()).getAllByRole("article");
  fetchMock.mockClear();

  await go("postsPage=2&itinerariesPage=2");

  expect(titles(trips())).toEqual(range("Trip", 11, 20));
  expect(within(posts()).getAllByRole("article").every((card, i) => card === kept[i])).toBe(true);
  expect(calls()).toHaveLength(1);
});

// source: Excel GEN-16 "error states ... understandable error messages and recovery options"; team leader 29 Nov 2026
test("a failed page shows the error with Try again in its own list only", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ statusCode: 500, error: "INTERNAL", message: "Something broke" }, { status: 500 }));
  await view("itinerariesPage=2");

  expect(screen.queryAllByRole("article").map((a) => a.querySelector("a")?.textContent)).toEqual(range("Post", 1, 10));
  expect(within(trips()).getByRole("alert").textContent).toContain("Something broke");

  await act(async () => fireEvent.click(within(trips()).getByRole("button", { name: "Try again" })));
  expect(titles(trips())).toEqual(range("Trip", 11, 20));
  expect(within(trips()).queryByRole("alert")).toBeNull();
});

// source: Excel GEN-16 understandable error messages (no connection: there is no backend message)
test("a lost connection says to check the connection", async () => {
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await view("postsPage=2");

  expect(screen.getByRole("alert").textContent).toContain("We couldn't load this page. Check your connection and try again.");
});

// source: team leader 29 Nov 2026 (the two navs need different accessible names)
test("the two pagers have different names", async () => {
  await view();

  const names = screen.getAllByRole("navigation").map((n) => n.getAttribute("aria-label"));
  expect(names).toEqual(["Posts pagination", "Public itineraries pagination"]);
});

// source: team leader 29 Nov 2026 (keyboard focus is kept when a list is paged)
test("the pager link that was used keeps the focus while the page loads and after", async () => {
  const { go } = await view();
  const next = within(posts()).getByRole("link", { name: "Next page" });
  next.focus();
  fireEvent.click(next);
  let answer: (res: Response) => void = () => {};
  fetchMock.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
  await go("postsPage=2");

  expect(document.activeElement?.getAttribute("aria-label")).toBe("Next page");
  await act(async () => answer(Response.json(lists(25, 25, 2))));
  expect(titles(posts())).toEqual(range("Post", 11, 20));
  expect(document.activeElement).toBe(within(posts()).getByRole("link", { name: "Next page" }));
});

// source: team leader 29 Nov 2026 (keyboard focus is kept): the last page has no "Next page" link to keep it
test("on the last page the focus moves from Next to the current page's link", async () => {
  const { go } = await view("postsPage=2");
  const next = within(posts()).getByRole("link", { name: "Next page" });
  next.focus();
  fireEvent.click(next);
  await go("postsPage=3");

  expect(titles(posts())).toEqual(range("Post", 21, 25));
  expect(document.activeElement).toBe(within(posts()).getByRole("link", { name: "3" }));
});

// source: team leader 29 Nov 2026 (keyboard focus is kept); one page of itineraries, so there is no pager to keep it
test("Go to page 1 leaves the focus in the same list", async () => {
  backend(25, 5);
  const { go } = await view("itinerariesPage=99", lists(25, 5));
  const back = within(trips()).getByRole("link", { name: "Go to page 1" });
  back.focus();
  fireEvent.click(back);
  await go("");

  expect(titles(trips())).toEqual(range("Trip", 1, 5));
  expect(document.activeElement).toBe(within(trips()).getByRole("heading", { name: "Public itineraries" }));
});

// source: team leader 29 Nov 2026 (keyboard focus is kept): browser Back must not pull the focus into a list
test("a page change that was not made in the list does not move the focus", async () => {
  const { go } = await view("postsPage=2");
  await go("postsPage=3");

  expect(titles(posts())).toEqual(range("Post", 21, 25));
  expect(document.activeElement).toBe(document.body);
});

// source: Excel GEN-04 friendly empty states
test("an author without posts and public itineraries has an empty state for each, even past page 1", async () => {
  backend(0, 0);
  await view("postsPage=2", lists(0, 0));

  expect(within(posts()).getByText("No published posts yet")).toBeTruthy();
  expect(within(trips()).getByText("No public itineraries yet")).toBeTruthy();
  expect(screen.queryByText("This page is empty")).toBeNull();
  expect(screen.queryAllByRole("link")).toEqual([]);
});

// source: Excel BLG-12 "published posts and public itineraries"; routes app/blog/[id], app/itineraries/[id];
// every post here is by this author, so the cards do not repeat the name (PostCard showAuthor)
test("cards open the post and the public itinerary, with country names and without the author's name", async () => {
  await view("", lists(1, 1));

  expect(within(posts()).getByRole("link", { name: "Post 1" }).getAttribute("href")).toBe("/blog/p1");
  expect(within(posts()).queryByText("Mona Hassan")).toBeNull();
  expect(within(trips()).getByRole("link", { name: "Trip 1" }).getAttribute("href")).toBe("/itineraries/i1");
  expect(within(trips()).getByText("Egypt")).toBeTruthy();
  expect(screen.queryByRole("navigation")).toBeNull(); // one page: no pager
});

// source: team leader 29 Nov 2026 (dates as on the /blog cards, which the server writes in its own time zone)
test("post dates are written in the given time zone, not the browser's", async () => {
  const initial = lists(1, 0);
  initial.posts.items[0].date = "2026-11-20T12:00:00.000Z";
  await view("", initial, "Pacific/Kiritimati"); // UTC+14: already the next day

  expect(posts().querySelector("time")?.textContent).toBe("21 Nov 2026");
});

// source: team leader 29 Nov 2026 (heading order): the cards are below their list's h2
test("every card's heading is an h3 under the list's h2", async () => {
  await view("", lists(1, 1));

  expect(screen.getAllByRole("heading").map((h) => `${h.tagName} ${h.textContent}`)).toEqual(["H2 Posts", "H3 Post 1", "H2 Public itineraries", "H3 Trip 1"]);
});
