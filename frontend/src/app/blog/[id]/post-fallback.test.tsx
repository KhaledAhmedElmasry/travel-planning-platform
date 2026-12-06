// P-30 404 boundary (GEN-10: "Hidden content is visible only to its author and admins"): a draft or hidden post is
// a 404 in the cached page; the browser asks again with the session. Faked: fetch, the URL, the router, the toasts.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/blog/p1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { PostFallbackFromUrl } from "./post-fallback";

const AUTHOR = { id: "author", name: "Nour", email: "n@x.io", role: "user" };
const ADMIN = { id: "ad1", name: "Admin", email: "a@x.io", role: "admin" };
const ITINERARY_ID = "665f1c2a9b1e8a00123400b2";

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const notFound = () => json(404, { statusCode: 404, error: "Not Found", message: "Post not found." });

// openapi PostDetailResponse + itineraryId / hidden (team leader 29 Nov 2026)
const post = {
  id: "p1",
  title: "Nile week",
  body: "Hot.",
  author: { id: "author", name: "Nour" },
  date: "2026-11-20T10:00:00.000Z",
  tags: [],
  images: [],
  likeCount: 4,
  likedByMe: false,
  status: "published",
  hidden: false,
  itineraryId: null as string | null,
  comments: [{ id: "c1", author: { id: "u2", name: "Mona Adel" }, text: "Comment 1", date: "2026-11-21T10:00:00.000Z", hidden: false }],
  commentCount: 1,
};
const DRAFT = { ...post, status: "draft", comments: [], commentCount: 0 };
const HIDDEN = { ...post, hidden: true };

function open(me: typeof AUTHOR | null, answer: typeof post | null, more: Record<string, () => Response> = {}) {
  let current = answer;
  const routes: Record<string, () => Response> = {
    "GET /api/auth/me": () => (me ? json(200, me) : json(401, { statusCode: 401, message: "Not logged in." })),
    "POST /api/auth/refresh": () => json(401, { statusCode: 401, message: "No session." }),
    "GET /api/posts/p1": () => (current ? json(200, current) : notFound()),
    "PATCH /api/admin/content/post/p1/unhide": () => {
      current = { ...current!, hidden: false };
      return json(200, {});
    },
    ...more,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const route = routes[`${init?.method ?? "GET"} ${url.split("?")[0]}`];
      if (!route) throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
      return route();
    }),
  );
  render(<PostFallbackFromUrl />);
}

const title = () => screen.findByRole("heading", { name: "Nile week" });
const banner = () => screen.queryByRole("status")?.textContent ?? null;
const has = (name: string) => screen.queryByRole("button", { name }) !== null;

const DRAFT_AUTHOR = "This post is a draft. Only you can see it.";
const HIDDEN_TEXT = "This post is hidden. Only its author and admins can see it.";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// source: Excel GEN-10; openapi GET /api/posts/{id} 404 "draft or hidden post of another user"
test("everyone else keeps the 404 page", async () => {
  open(null, null);
  expect(await screen.findByRole("heading", { name: "We can’t find that page" })).toBeTruthy();
  expect(screen.queryByText("Nile week")).toBeNull();
});

// source: Excel BLG-03 drafts (author only), BLG-05 / BLG-06 "on a published post": no like, no comments on a draft
test("the author's draft: notice, Draft badge, Edit and Delete, no like and no comments", async () => {
  open(AUTHOR, DRAFT);
  await title();
  await waitFor(() => expect(banner()).toBe(DRAFT_AUTHOR));
  expect(screen.getByText("Draft")).toBeTruthy();
  expect(screen.queryByText("Hidden")).toBeNull();
  expect((await screen.findByRole("link", { name: "Edit" })).getAttribute("href")).toBe("/my/posts/p1/edit");
  expect(has("Delete")).toBe(true);
  expect(screen.queryByRole("button", { name: /like this post/i })).toBeNull();
  expect(screen.queryByRole("heading", { name: /Comments/ })).toBeNull();
});

// source: team leader 29 Nov 2026: "An admin no longer reads 'Only you can see it' on a draft"
test("an admin on a draft reads that the author and admins see it", async () => {
  open(ADMIN, DRAFT);
  await title();
  await screen.findByRole("button", { name: "Hide" });
  expect(banner()).toBe("This post is a draft. Only its author and admins can see it.");
});

// source: team leader 29 Nov 2026: "Hide is not offered on an already hidden draft"; GEN-10 Hidden badge
test("an admin on a hidden draft: Draft and Hidden badges, Unhide and no Hide; Unhide leaves the draft notice", async () => {
  open(ADMIN, { ...DRAFT, hidden: true });
  await title();
  await screen.findByRole("button", { name: "Delete" });
  expect([has("Hide"), has("Unhide")]).toEqual([false, true]);
  expect(screen.queryByText("Draft")).not.toBeNull();
  expect(screen.queryByText("Hidden")).not.toBeNull();
  expect(banner()).toBe(HIDDEN_TEXT);
  fireEvent.click(screen.getByRole("button", { name: "Unhide" }));
  await waitFor(() => expect(screen.queryByText("Hidden")).toBeNull());
  expect(banner()).toBe("This post is a draft. Only its author and admins can see it.");
});

// source: team leader 29 Nov 2026: "the Hidden banner goes away after Unhide"
test("an admin unhides a post: banner and badge go away, the like count is back", async () => {
  open(ADMIN, HIDDEN);
  await title();
  await screen.findByRole("button", { name: "Unhide" });
  expect(banner()).toBe(HIDDEN_TEXT);
  expect(screen.queryByText("Hidden")).not.toBeNull();
  expect(screen.queryByText("4 likes")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Unhide" }));
  await waitFor(() => expect(has("Hide")).toBe(true));
  expect(banner()).toBeNull();
  expect(screen.queryByText("Hidden")).toBeNull();
  expect(await screen.findByText("4 likes")).toBeTruthy();
});

// source: Excel GEN-10 "visible only to its author and admins"; BLG-05 comments only on a published post
test("the author of a hidden post: notice, Hidden badge, the comments without a form, no Unhide", async () => {
  open(AUTHOR, HIDDEN);
  await title();
  expect(await screen.findByText("Comment 1")).toBeTruthy();
  expect(banner()).toBe(HIDDEN_TEXT);
  expect(screen.queryByText("Hidden")).not.toBeNull();
  expect([has("Hide"), has("Unhide")]).toEqual([false, false]);
  expect(screen.queryByLabelText(/Add a comment/)).toBeNull();
});

// source: Excel BLG-13; team leader 29 Nov 2026: the card also in the author/admin view of a draft or hidden post
test.each([
  ["draft", DRAFT],
  ["hidden post", HIDDEN],
])("the attached itinerary is shown as a card on a %s", async (_what, answer) => {
  open(AUTHOR, { ...answer, itineraryId: ITINERARY_ID }, {
    [`GET /api/itineraries/public/${ITINERARY_ID}`]: () =>
      json(200, { id: ITINERARY_ID, title: "Cairo and Luxor", countryCodes: ["EG"], startDate: "2027-03-01", visibility: "public", days: [{ id: "d1" }] }),
    "GET /api/countries": () => json(200, { items: [{ code: "EG", name: "Egypt" }], totalPages: 1 }),
  });
  await title();
  await waitFor(() => expect(screen.queryByRole("link", { name: "Cairo and Luxor" })?.getAttribute("href")).toBe(`/itineraries/${ITINERARY_ID}`));
  const card = within(screen.getByRole("link", { name: "Cairo and Luxor" }).closest("article")!);
  expect(card.getByText("Egypt")).toBeTruthy();
  expect(card.getByText("1 day")).toBeTruthy();
});

// source: team leader 29 Nov 2026: 404 = no card
test("an itinerary that answers 404: the draft without a card", async () => {
  const itinerary = vi.fn(notFound);
  open(AUTHOR, { ...DRAFT, itineraryId: ITINERARY_ID }, { [`GET /api/itineraries/public/${ITINERARY_ID}`]: itinerary });
  await title();
  await waitFor(() => expect(itinerary).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(banner()).toBe(DRAFT_AUTHOR));
  expect(screen.queryByRole("heading", { name: "Itinerary" })).toBeNull();
  expect(document.querySelector('a[href^="/itineraries/"]')).toBeNull();
});

// source: team leader 29 Nov 2026 (Back to blog); GEN-14
test("a link back to the blog", async () => {
  open(AUTHOR, DRAFT);
  await title();
  expect(screen.getByRole("link", { name: "Back to blog" }).getAttribute("href")).toBe("/blog");
});
