// P-30 Client Components (.md section 9 "Likes and Comments"): like, report, author and admin buttons, comments.
// Faked: the network (fetch), the URL and the router, and the toasts. Everything else is real.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), query: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => "/blog/p1",
  useSearchParams: () => new URLSearchParams(nav.query),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { PostActions, PostComments, PostViewerProvider } from "./post-interactions";

type Comment = { id: string; author: { id: string; name: string }; text: string; date: string; hidden: boolean };
type Reply = Response | Promise<Response>;
type Call = { method: string; url: string; body: unknown };

const USER = { id: "u1", name: "Omar Ali", email: "o@x.io", role: "user" };
const OTHER = { id: "u9", name: "Sara", email: "s@x.io", role: "user" };
const ADMIN = { id: "ad1", name: "Admin", email: "a@x.io", role: "admin" };
const MODERATOR = { id: "m1", name: "Mod", email: "m@x.io", role: "airline_moderator" };

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const error = (status: number, message: string, fieldErrors?: { field: string; messages: string[] }[]) =>
  json(status, { statusCode: status, error: "Error", message, ...(fieldErrors ? { fieldErrors } : {}) });

const comment = (n: number, over: Partial<Comment> = {}): Comment => ({
  id: `c${n}`,
  author: { id: "u2", name: "Mona Adel" },
  text: `Comment ${n}`,
  date: "2026-11-21T10:00:00.000Z",
  hidden: false,
  ...over,
});
const mine = (n: number, over: Partial<Comment> = {}) => comment(n, { author: { id: "u1", name: "Omar Ali" }, ...over });

// GET /api/posts/{id} (openapi PostDetailResponse + itineraryId / hidden, team leader 29 Nov 2026)
let post: Record<string, unknown>;
let calls: Call[];
let routes: Record<string, (body: unknown) => Reply>;

function backend(me: typeof USER | null, over: Record<string, unknown> = {}, more: typeof routes = {}) {
  post = {
    id: "p1",
    title: "Nile week",
    body: "Hot.",
    author: { id: "author", name: "Nour" },
    date: "2026-11-20T10:00:00.000Z",
    tags: [],
    images: [],
    likeCount: 9,
    ...(me ? { likedByMe: false } : {}),
    status: "published",
    hidden: false,
    itineraryId: null,
    comments: [],
    commentCount: 0,
    ...over,
  };
  routes = {
    "GET /api/auth/me": () => (me ? json(200, me) : error(401, "Not logged in.")),
    "POST /api/auth/refresh": () => error(401, "No session."),
    ...more,
  };
}

const sent = (method: string, path: string) => calls.filter((c) => c.method === method && c.url.startsWith(path));

beforeEach(() => {
  calls = [];
  nav.query = "";
  window.history.replaceState(null, "", "/blog/p1");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ method, url, body });
      const route = routes[`${method} ${url}`] ?? routes[`${method} ${url.split("?")[0]}`];
      if (route) return route(body);
      if (method === "GET" && url.split("?")[0] === "/api/posts/p1") return json(200, post);
      throw new Error(`unexpected ${method} ${url}`);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const navigate = vi.fn();
function actions(props: Partial<Parameters<typeof PostActions>[0]> = {}) {
  render(
    <PostViewerProvider>
      <PostActions postId="p1" authorId="author" likeCount={7} status="published" navigate={navigate} {...props} />
    </PostViewerProvider>,
  );
}
function comments(props: Partial<Parameters<typeof PostComments>[0]> = {}) {
  render(
    <PostViewerProvider>
      <Suspense>
        <PostComments postId="p1" {...props} />
      </Suspense>
    </PostViewerProvider>,
  );
}
const button = (name: string | RegExp) => screen.findByRole("button", { name });
const likeButton = () => screen.findByRole("button", { name: /like this post/i });
const enabled = (el: HTMLElement) => !(el as HTMLButtonElement).disabled;
const texts = () => screen.getAllByRole("listitem").map((li) => li.querySelector("p.whitespace-pre-line")?.textContent);

// ---------------------------------------------------------------------------------------------------------
// Like (BLG-06)

// source: Excel BLG-06 "like a post once and remove the like, showing the like count"
test("a user likes the post: POST, pressed, the count of the reply", async () => {
  backend(USER, {}, { "POST /api/posts/p1/like": () => json(200, { likeCount: 10 }) });
  actions();
  const like = await screen.findByRole("button", { name: "Like this post (9 likes)" });
  expect(like.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(like);
  const liked = await screen.findByRole("button", { name: "Unlike this post (10 likes)" });
  expect(liked.getAttribute("aria-pressed")).toBe("true");
  expect(sent("POST", "/api/posts/p1/like")).toHaveLength(1);
});

// source: Excel BLG-06 "remove the like"; 1 like is singular
test("a user who likes the post removes the like: DELETE", async () => {
  backend(USER, { likedByMe: true, likeCount: 2 }, { "DELETE /api/posts/p1/like": () => json(200, { likeCount: 1 }) });
  actions();
  fireEvent.click(await screen.findByRole("button", { name: "Unlike this post (2 likes)" }));
  expect(await screen.findByRole("button", { name: "Like this post (1 like)" })).toBeTruthy();
  expect(sent("DELETE", "/api/posts/p1/like")).toHaveLength(1);
});

// source: Excel BLG-06 "once"; openapi 409 already likes: another tab liked it
test("409 already liked: shown as liked, no error", async () => {
  backend(USER, {}, { "POST /api/posts/p1/like": () => error(409, "The user already likes this post.") });
  actions();
  fireEvent.click(await screen.findByRole("button", { name: "Like this post (9 likes)" }));
  expect(await screen.findByRole("button", { name: "Unlike this post (9 likes)" })).toBeTruthy();
  expect(toast.error).not.toHaveBeenCalled();
});

// source: openapi DELETE like 404 has not liked: another tab removed it
test("404 not liked: shown as not liked, no error", async () => {
  backend(USER, { likedByMe: true }, { "DELETE /api/posts/p1/like": () => error(404, "Post not found, or the user has not liked it.") });
  actions();
  fireEvent.click(await screen.findByRole("button", { name: "Unlike this post (9 likes)" }));
  expect(await screen.findByRole("button", { name: "Like this post (9 likes)" })).toBeTruthy();
  expect(toast.error).not.toHaveBeenCalled();
});

// source: Excel GEN-16 error states
test("a failed like shows the error and stays not liked", async () => {
  backend(USER, {}, { "POST /api/posts/p1/like": () => error(500, "Like count is inconsistent.") });
  actions();
  fireEvent.click(await screen.findByRole("button", { name: "Like this post (9 likes)" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Like count is inconsistent."));
  expect((await likeButton()).getAttribute("aria-pressed")).toBe("false");
});

// source: Excel ACC-10 "send a guest who attempts a restricted action to login and return them"; BLG-02 "liking requires login (ACC-10)"
test("a guest who likes goes to login and comes back to the same comments page", async () => {
  backend(null);
  window.history.replaceState(null, "", "/blog/p1?commentsPage=2");
  actions();
  await waitFor(async () => expect(enabled(await likeButton())).toBe(true));
  fireEvent.click(await likeButton());
  expect(navigate).toHaveBeenCalledWith("/login?returnTo=%2Fblog%2Fp1%3FcommentsPage%3D2");
  expect(sent("POST", "/api/posts")).toHaveLength(0);
});

// source: team leader 29 Nov 2026: "Like count is fresh for guests/admins (not only the cached one)"
test("a guest sees the fresh like count, not the cached one", async () => {
  backend(null);
  actions();
  expect((await likeButton()).textContent).toContain("7");
  expect(await screen.findByRole("button", { name: "Like this post (9 likes)" })).toBeTruthy();
});

// source: team leader 29 Nov 2026 (fresh count); openapi POST like 403 not a registered user: no button for admins and moderators
test.each([ADMIN, MODERATOR])("$role sees the fresh like count without a like button", async (me) => {
  backend(me);
  actions();
  expect(await screen.findByText("9 likes")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /like this post/i })).toBeNull();
});

// source: team leader 29 Nov 2026: "Like is not clickable before likedByMe is known"
test("a user can't click Like before their own like is known", async () => {
  let answer!: (r: Response) => void;
  backend(USER, { likedByMe: true }, { "GET /api/posts/p1": () => new Promise<Response>((resolve) => (answer = resolve)) });
  actions();
  await screen.findByRole("button", { name: "Report" }); // the viewer is known
  expect(enabled(await likeButton())).toBe(false);
  await act(async () => answer(json(200, post)));
  expect(enabled(await screen.findByRole("button", { name: "Unlike this post (9 likes)" }))).toBe(true);
});

// source: team leader 29 Nov 2026: "Like is not clickable before likedByMe is known" (before the viewer is known too)
test("nobody can click Like before the viewer is known", async () => {
  backend(USER, {}, { "GET /api/auth/me": () => new Promise<Response>(() => {}) });
  actions();
  expect(enabled(await likeButton())).toBe(false);
});

// source: Excel GEN-16 "error states ... understandable error messages and recovery options"; audit F-fe-blog-3
// (message text: not in source, Q0)
test("when the user's own like can't be read, an error with Try again is shown instead of a silently disabled button", async () => {
  backend(USER, {}, { "GET /api/posts/p1": () => error(500, "Server error.") });
  actions();
  expect((await screen.findByRole("alert")).textContent).toBe("We couldn't load your like.");
  expect(await button("Try again")).toBeTruthy();
  expect(enabled(await likeButton())).toBe(false);
});

// source: Excel GEN-16 "recovery options"; audit F-fe-blog-3
test("Try again reads the like again and then Like can be used", async () => {
  let reads = 0;
  backend(USER, { likedByMe: true }, {
    "GET /api/posts/p1": () => (++reads === 1 ? error(500, "Server error.") : json(200, post)),
  });
  actions();
  fireEvent.click(await button("Try again"));
  expect(enabled(await screen.findByRole("button", { name: "Unlike this post (9 likes)" }))).toBe(true);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(reads).toBe(2);
});

// ---------------------------------------------------------------------------------------------------------
// Report (GEN-09)

// source: Excel GEN-09 "report a post ... with a reason, at most once per item"
test("a user reports the post with a reason, once", async () => {
  backend(USER, {}, { "POST /api/reports": () => json(201, {}) });
  actions();
  fireEvent.click(await button("Report"));
  fireEvent.click(await button("Send report"));
  expect(await screen.findByText("Tell us what is wrong with this post.")).toBeTruthy();
  expect(sent("POST", "/api/reports")).toHaveLength(0);
  fireEvent.change(screen.getByLabelText(/What's wrong/), { target: { value: "spam" } });
  fireEvent.click(await button("Send report"));
  expect(await screen.findByText("You reported this post")).toBeTruthy();
  expect(sent("POST", "/api/reports").map((c) => c.body)).toEqual([{ contentType: "post", contentId: "p1", reason: "spam" }]);
  expect(screen.queryByRole("button", { name: "Report" })).toBeNull();
});

// source: Excel GEN-09 actor Registered User (a guest goes to login, ACC-10); not your own post
test.each([
  ["guest", null, true],
  ["another user", USER, true],
  ["the author", { ...USER, id: "author" }, false],
  ["an admin", ADMIN, false],
  ["a moderator", MODERATOR, false],
])("Report is offered to: %s", async (_who, me, offered) => {
  backend(me);
  actions();
  await screen.findByText(/^9/); // everything is loaded
  expect(screen.queryByRole("button", { name: "Report" }) !== null).toBe(offered);
});

// source: Excel ACC-10 "send a guest who attempts a restricted action ... to login and return them to that action
// afterwards"; BLG-02 "reporting require[s] login (ACC-10)"; audit F-fe-blog-4 (same guest pattern as Like)
test("a guest who reports the post goes to login and comes back, without a report form", async () => {
  backend(null);
  window.history.replaceState(null, "", "/blog/p1?commentsPage=2");
  actions();
  fireEvent.click(await button("Report"));
  expect(navigate).toHaveBeenCalledWith("/login?returnTo=%2Fblog%2Fp1%3FcommentsPage%3D2");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent("POST", "/api/reports")).toHaveLength(0);
});

// source: Excel ACC-10; BLG-02 "reporting require[s] login (ACC-10)"; audit F-fe-blog-4 (comment rows too)
test("a guest who reports a comment goes to login and comes back, without a report form", async () => {
  nav.query = "commentsPage=2";
  window.history.replaceState(null, "", "/blog/p1?commentsPage=2");
  backend(null, { comments: [comment(11)], commentCount: 11 });
  comments({ navigate });
  fireEvent.click(await button("Report this comment"));
  expect(navigate).toHaveBeenCalledWith("/login?returnTo=%2Fblog%2Fp1%3FcommentsPage%3D2");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent("POST", "/api/reports")).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------
// Author (BLG-04, GEN-03) and admin (GEN-10)

// source: page header DELETE /api/posts/{id} (BLG-04); Excel GEN-03 "ask for confirmation before destructive actions"
test("the author edits, and deletes after a confirmation", async () => {
  backend({ ...USER, id: "author" }, {}, { "DELETE /api/posts/p1": () => new Response(null, { status: 204 }) });
  actions();
  expect((await screen.findByRole("link", { name: "Edit" })).getAttribute("href")).toBe("/my/posts/p1/edit");
  expect(screen.queryByRole("button", { name: "Hide" })).toBeNull();
  fireEvent.click(await button("Delete"));
  const dialog = await screen.findByRole("alertdialog");
  expect(sent("DELETE", "/api/posts/p1")).toHaveLength(0);
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete post" }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith("/my/posts"));
  expect(sent("DELETE", "/api/posts/p1")).toHaveLength(1);
});

// source: Excel GEN-16 error states + GEN-03
test("a refused delete shows the backend message and keeps the dialog", async () => {
  backend({ ...USER, id: "author" }, {}, { "DELETE /api/posts/p1": () => error(404, "Post not found.") });
  actions();
  fireEvent.click(await button("Delete"));
  fireEvent.click(await button("Delete post"));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Post not found."));
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  expect(navigate).not.toHaveBeenCalled();
});

test.each([null, USER, MODERATOR])("no author or admin buttons for other viewers", async (me) => {
  backend(me);
  actions();
  await screen.findByText(/^9/);
  for (const name of ["Delete", "Hide", "Unhide"]) expect(screen.queryByRole("button", { name })).toBeNull();
  expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
});

// source: Excel GEN-10 "hide or delete any post ... directly"; team leader 29 Nov 2026 (Hidden badge, Unhide instead of Hide)
test("an admin hides the post: Hidden badge and Unhide; Unhide takes the badge away", async () => {
  backend(ADMIN, {}, {
    "PATCH /api/admin/content/post/p1/hide": () => json(200, {}),
    "PATCH /api/admin/content/post/p1/unhide": () => json(200, {}),
  });
  actions();
  await screen.findByText("9 likes");
  expect(screen.queryByText("Hidden")).toBeNull();
  fireEvent.click(await button("Hide"));
  fireEvent.click(await button("Hide post"));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("The post is hidden"));
  expect(screen.queryByText("Hidden")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Hide" })).toBeNull();
  fireEvent.click(await button("Unhide"));
  await waitFor(() => expect(screen.queryByText("Hidden")).toBeNull());
  expect(await button("Hide")).toBeTruthy();
});

// source: team leader 29 Nov 2026: `hidden` on the post; the cached page may be up to a minute old
test("the cached page of a post that was hidden meanwhile: Hidden badge and Unhide for the admin", async () => {
  backend(ADMIN, { hidden: true });
  actions();
  expect(await button("Unhide")).toBeTruthy();
  expect(screen.queryByText("Hidden")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Hide" })).toBeNull();
});

// source: Excel GEN-10 + GEN-03
test("an admin deletes the post after a confirmation and goes to the blog", async () => {
  backend(ADMIN, {}, { "DELETE /api/admin/content/post/p1": () => new Response(null, { status: 204 }) });
  actions();
  fireEvent.click(await button("Delete"));
  expect(sent("DELETE", "/api/admin")).toHaveLength(0);
  fireEvent.click(await button("Delete post"));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith("/blog"));
});

// ---------------------------------------------------------------------------------------------------------
// Comments: list (BLG-05, GEN-04, GEN-05)

// source: Excel BLG-05 "shown in chronological order" (the backend sorts; the page keeps that order); BLG-02 author, date
test("comments in the order of the backend with author, date and count", async () => {
  backend(null, { comments: [comment(2), comment(1), comment(3)], commentCount: 3 });
  comments();
  await screen.findByText("Comment 2");
  expect(texts()).toEqual(["Comment 2", "Comment 1", "Comment 3"]);
  expect(screen.getByRole("heading", { name: "Comments (3)" })).toBeTruthy();
  const first = within(screen.getAllByRole("listitem")[0]);
  expect(first.getByText("Mona Adel")).toBeTruthy();
  expect(first.getByText((_, el) => el?.tagName === "TIME").getAttribute("datetime")).toBe("2026-11-21T10:00:00.000Z");
});

// source: Excel GEN-05 "page size 10"; openapi GET /api/posts/{id}?commentsPage
test("10 per page: the page of the URL is asked for and the other pages are linked", async () => {
  nav.query = "commentsPage=2";
  backend(null, { comments: [comment(11)], commentCount: 21 });
  comments();
  await screen.findByText("Comment 11");
  expect(sent("GET", "/api/posts/p1").map((c) => c.url)).toEqual(["/api/posts/p1?commentsPage=2"]);
  expect(screen.getByRole("link", { name: "1" }).getAttribute("href")).toBe("/blog/p1#comments");
  expect(screen.getByRole("link", { name: "3" }).getAttribute("href")).toBe("/blog/p1?commentsPage=3#comments");
  expect(screen.getByText("Showing 11–20 of 21")).toBeTruthy();
});

// source: Excel GEN-05 "longer than 10 rows"
test("10 comments: no page links", async () => {
  backend(null, { comments: Array.from({ length: 10 }, (_, i) => comment(i + 1)), commentCount: 10 });
  comments();
  await screen.findByText("Comment 10");
  expect(screen.queryByRole("navigation", { name: "Pagination" })).toBeNull();
});

test.each(["0", "-1", "abc", "1.5", ""])("?commentsPage=%s asks for page 1", async (value) => {
  nav.query = `commentsPage=${value}`;
  backend(null, { comments: [comment(1)], commentCount: 1 });
  comments();
  await screen.findByText("Comment 1");
  expect(sent("GET", "/api/posts/p1").map((c) => c.url)).toEqual(["/api/posts/p1?commentsPage=1"]);
});

// source: Excel GEN-04 "friendly empty states"
test("no comments: an empty state", async () => {
  backend(null);
  comments();
  expect(await screen.findByText("No comments yet")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Comments (0)" })).toBeTruthy();
});

// source: Excel GEN-04, GEN-05 (a page past the end)
test("a page past the last comment links to the first page", async () => {
  nav.query = "commentsPage=9";
  backend(null, { comments: [], commentCount: 3 });
  comments();
  expect(await screen.findByText("This page is empty")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Go to the first comments" }).getAttribute("href")).toBe("/blog/p1#comments");
});

// source: Excel GEN-16 "loading"; GEN-10: the backend answers each viewer differently, so nothing is asked before the viewer is known
test("a loading state, without a count, and no request while the viewer is not known", async () => {
  backend(null, {}, { "GET /api/auth/me": () => new Promise<Response>(() => {}) });
  comments();
  expect(screen.getByLabelText("Loading comments").getAttribute("aria-busy")).toBe("true");
  expect(screen.getByRole("heading", { level: 2 }).textContent!.trim()).toBe("Comments");
  expect(sent("GET", "/api/posts")).toHaveLength(0);
});

// source: Excel ACC-12 "their comments are shown as 'Deleted user'" (the backend sends that name)
test("a deactivated author is shown as Deleted user, without a link", async () => {
  backend(null, { comments: [comment(1, { author: { id: "u5", name: "Deleted user" } })], commentCount: 1 });
  comments();
  expect((await screen.findByText("Deleted user")).closest("a")).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------
// Comments: add (BLG-05)

// source: Excel ACC-10; team leader 29 Nov 2026: "Login returnTo keeps ?commentsPage"
test("a guest gets a login link back to the same comments page, and no form", async () => {
  nav.query = "commentsPage=2";
  backend(null, { comments: [comment(11)], commentCount: 11 });
  comments();
  const link = await screen.findByRole("link", { name: "Log in to comment" });
  expect(link.getAttribute("href")).toBe("/login?returnTo=%2Fblog%2Fp1%3FcommentsPage%3D2%23comments");
  expect(screen.queryByRole("button", { name: "Post comment" })).toBeNull();
});

// source: Excel BLG-05 actor Registered User (openapi 403 otherwise)
test.each([ADMIN, MODERATOR])("no comment form for $role", async (me) => {
  backend(me, { comments: [comment(1)], commentCount: 1 });
  comments();
  await screen.findByText("Comment 1");
  expect(screen.queryByLabelText(/Add a comment/)).toBeNull();
  expect(screen.queryByRole("link", { name: "Log in to comment" })).toBeNull();
});

// source: Excel BLG-05 "non-empty, max 500 characters"; GEN-02 field-level messages
test.each([
  ["", "Write something first."],
  ["   \n ", "Write something first."],
  ["x".repeat(501), "Keep it under 500 characters."],
])("a wrong comment is refused at the field without a request (%#)", async (text, message) => {
  backend(USER);
  comments();
  const field = await screen.findByLabelText(/Add a comment/);
  expect(field.getAttribute("maxlength")).toBe("500");
  fireEvent.change(field, { target: { value: text } });
  fireEvent.click(await button("Post comment"));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(sent("POST", "/api/posts")).toHaveLength(0);
});

// source: Excel BLG-05 (500 characters is allowed), chronological: the new comment is last
test("a 500-character comment is posted, the field is emptied and the list is read again", async () => {
  const text = "y".repeat(500);
  backend(USER, { comments: [comment(1)], commentCount: 1 }, {
    "POST /api/posts/p1/comments": () => {
      post = { ...post, comments: [comment(1), mine(2, { text })], commentCount: 2 };
      return json(201, { id: "c2" });
    },
  });
  comments();
  await screen.findByText("Comment 1");
  const field = screen.getByLabelText(/Add a comment/) as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: text } });
  fireEvent.click(await button("Post comment"));
  await waitFor(() => expect(texts()).toEqual(["Comment 1", text]));
  expect(sent("POST", "/api/posts/p1/comments").map((c) => c.body)).toEqual([{ text }]);
  expect((screen.getByLabelText(/Add a comment/) as HTMLTextAreaElement).value).toBe("");
  expect(toast.success).toHaveBeenCalledWith("Comment posted");
  expect(nav.push).not.toHaveBeenCalled();
});

// source: Excel BLG-05 chronological + GEN-05: the 11th comment is on page 2
test("a comment that starts a new page opens that page", async () => {
  backend(USER, { comments: Array.from({ length: 10 }, (_, i) => comment(i + 1)), commentCount: 10 }, {
    "POST /api/posts/p1/comments": () => json(201, { id: "c11" }),
  });
  comments();
  await screen.findByText("Comment 10");
  fireEvent.change(screen.getByLabelText(/Add a comment/), { target: { value: "hello" } });
  fireEvent.click(await button("Post comment"));
  await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/blog/p1?commentsPage=2#comments"));
});

// source: Excel GEN-02: the backend's field message at the field, the text is kept
test.each([
  [error(400, "Validation failed", [{ field: "text", messages: ["text must be shorter"] }]), "text must be shorter"],
  [error(404, "Post not found or not published."), "Post not found or not published."],
  [error(403, "Forbidden"), "Only registered travelers can comment."],
])("a refused comment keeps the text and shows why (%#)", async (reply, message) => {
  backend(USER, {}, { "POST /api/posts/p1/comments": () => reply });
  comments();
  const field = (await screen.findByLabelText(/Add a comment/)) as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: "hello" } });
  fireEvent.click(await button("Post comment"));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(field.value).toBe("hello");
});

// source: team leader 29 Nov 2026: "a failed comments reload keeps the comment form (does not replace it)"; GEN-16 recovery
test("comments that don't load: the form stays with its text, Try again loads them", async () => {
  let fail = true;
  backend(USER, { comments: [comment(1)], commentCount: 1 }, {
    "GET /api/posts/p1": () => (fail ? error(500, "Internal server error") : json(200, post)),
  });
  comments();
  fireEvent.change(await screen.findByLabelText(/Add a comment/), { target: { value: "my draft" } });
  expect(await screen.findByText("Comments didn't load")).toBeTruthy();
  expect((screen.queryByLabelText(/Add a comment/) as HTMLTextAreaElement | null)?.value).toBe("my draft");
  expect(screen.getByText("Internal server error")).toBeTruthy();
  fail = false;
  fireEvent.click(await button("Try again"));
  expect(await screen.findByText("Comment 1")).toBeTruthy();
  expect(screen.queryByText("Comments didn't load")).toBeNull();
  expect((screen.getByLabelText(/Add a comment/) as HTMLTextAreaElement).value).toBe("my draft");
});

// ---------------------------------------------------------------------------------------------------------
// Comments: edit and delete own (BLG-07)

async function editFirst(text: string) {
  fireEvent.click(await button("Edit"));
  fireEvent.change(screen.getByLabelText(/Edit your comment/), { target: { value: text } });
  fireEvent.click(await button("Save"));
}

// source: Excel BLG-07 "edit and delete their own comments"
test("edit and delete are offered on the user's own comment only", async () => {
  backend(USER, { comments: [comment(1), mine(2)], commentCount: 2 });
  comments();
  await screen.findByText("Comment 2");
  const [other, own] = screen.getAllByRole("listitem").map((li) => within(li));
  expect(other.queryByRole("button", { name: "Edit" })).toBeNull();
  expect(other.queryByRole("button", { name: "Delete" })).toBeNull();
  expect(own.queryByRole("button", { name: "Edit" })).not.toBeNull();
  expect(own.queryByRole("button", { name: "Delete" })).not.toBeNull();
  // source: Excel GEN-09 report: not your own comment
  expect(other.queryByRole("button", { name: "Report this comment" })).not.toBeNull();
  expect(own.queryByRole("button", { name: "Report this comment" })).toBeNull();
});

// source: Excel BLG-07
test("an edited comment shows the saved text", async () => {
  backend(USER, { comments: [mine(1)], commentCount: 1 }, { "PATCH /api/comments/c1": () => json(200, { id: "c1", text: "Saved text" }) });
  comments();
  await screen.findByText("Comment 1");
  await editFirst("  Saved text ");
  expect(await screen.findByText("Saved text")).toBeTruthy();
  expect(screen.queryByText("Comment 1")).toBeNull();
  expect(sent("PATCH", "/api/comments/c1").map((c) => c.body)).toEqual([{ text: "  Saved text " }]);
  expect(toast.success).toHaveBeenCalledWith("Comment updated");
  // editing again starts from the saved text
  fireEvent.click(await button("Edit"));
  expect((screen.getByLabelText(/Edit your comment/) as HTMLTextAreaElement).value).toBe("Saved text");
});

// source: team leader 29 Nov 2026: the edited comment still showed the old text; the list is the only source of the text (BLG-07)
test("after an edit the list shows what the backend sends at the next reload", async () => {
  backend(USER, { comments: [mine(1)], commentCount: 1 }, {
    "PATCH /api/comments/c1": () => json(200, { id: "c1", text: "First edit" }),
    "POST /api/posts/p1/comments": () => {
      post = { ...post, comments: [mine(1, { text: "Edited in another tab" }), mine(2)], commentCount: 2 };
      return json(201, { id: "c2" });
    },
  });
  comments();
  await screen.findByText("Comment 1");
  await editFirst("First edit");
  await screen.findByText("First edit");
  fireEvent.change(screen.getByLabelText(/Add a comment/), { target: { value: "hello" } });
  fireEvent.click(await button("Post comment"));
  await screen.findByText("Comment 2");
  expect(texts()).toEqual(["Edited in another tab", "Comment 2"]);
});

// source: team leader 29 Nov 2026: "focus kept after edit"
test.each(["Save", "Cancel"])("after %s the focus is on the comment's Edit button", async (name) => {
  backend(USER, { comments: [mine(1)], commentCount: 1 }, { "PATCH /api/comments/c1": () => json(200, { id: "c1", text: "New" }) });
  comments();
  fireEvent.click(await button("Edit"));
  expect(document.activeElement).toBe(screen.getByLabelText(/Edit your comment/));
  fireEvent.change(screen.getByLabelText(/Edit your comment/), { target: { value: "New" } });
  fireEvent.click(await button(name));
  const edit = await button("Edit");
  await waitFor(() => expect(document.activeElement).toBe(edit));
  expect(screen.getByText(name === "Save" ? "New" : "Comment 1")).toBeTruthy();
});

// source: team leader 29 Nov 2026 (focus kept after edit): opening the page must not move the focus
test("the list does not take the focus when it loads", async () => {
  backend(USER, { comments: [mine(1)], commentCount: 1 });
  comments();
  await button("Edit");
  expect(document.activeElement).toBe(document.body);
});

// source: Excel BLG-05 rule (non-empty, max 500) also for BLG-07; GEN-02
test.each([
  ["   ", "Write something first."],
  ["x".repeat(501), "Keep it under 500 characters."],
])("a wrong edit is refused at the field without a request (%#)", async (text, message) => {
  backend(USER, { comments: [mine(1)], commentCount: 1 });
  comments();
  await editFirst(text);
  expect(await screen.findByText(message)).toBeTruthy();
  expect(sent("PATCH", "/api/comments")).toHaveLength(0);
});

// source: Excel GEN-02, GEN-16
test("a refused edit keeps the form and shows the backend message", async () => {
  backend(USER, { comments: [mine(1)], commentCount: 1 }, { "PATCH /api/comments/c1": () => error(404, "Comment not found.") });
  comments();
  await editFirst("New");
  expect(await screen.findByText("Comment not found.")).toBeTruthy();
  expect((screen.getByLabelText(/Edit your comment/) as HTMLTextAreaElement).value).toBe("New");
});

// source: Excel BLG-07 + GEN-03 "ask for confirmation before destructive actions"
test("delete asks first, then the list is read again", async () => {
  backend(USER, { comments: [mine(1), comment(2)], commentCount: 2 }, {
    "DELETE /api/comments/c1": () => {
      post = { ...post, comments: [comment(2)], commentCount: 1 };
      return new Response(null, { status: 204 });
    },
  });
  comments();
  fireEvent.click(await button("Delete"));
  expect(sent("DELETE", "/api/comments")).toHaveLength(0);
  fireEvent.click(await button("Delete comment"));
  await waitFor(() => expect(texts()).toEqual(["Comment 2"]));
  expect(screen.getByText("(1)")).toBeTruthy();
  expect(sent("DELETE", "/api/comments/c1")).toHaveLength(1);
});

// source: Excel GEN-05: the last page disappears with its only comment
test("deleting the only comment of page 2 opens page 1", async () => {
  nav.query = "commentsPage=2";
  backend(USER, { comments: [mine(11)], commentCount: 11 }, { "DELETE /api/comments/c11": () => new Response(null, { status: 204 }) });
  comments();
  fireEvent.click(await button("Delete"));
  fireEvent.click(await button("Delete comment"));
  await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/blog/p1#comments"));
});

// source: Excel GEN-03, GEN-16
test("a refused comment delete keeps the dialog and shows the backend message", async () => {
  backend(USER, { comments: [mine(1)], commentCount: 1 }, { "DELETE /api/comments/c1": () => error(404, "Comment not found.") });
  comments();
  fireEvent.click(await button("Delete"));
  fireEvent.click(await button("Delete comment"));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Comment not found."));
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  expect(screen.getByText("Comment 1")).toBeTruthy();
});

// ---------------------------------------------------------------------------------------------------------
// Comments: hidden (GEN-10) and report (GEN-09)

// source: Excel GEN-10; team leader 29 Nov 2026 (`hidden` on every comment: Hidden badge, Unhide instead of Hide)
test("an admin sees the Hidden badge and Unhide on a hidden comment; Unhide takes the badge away", async () => {
  backend(ADMIN, { comments: [comment(1, { hidden: true }), comment(2)], commentCount: 2 }, {
    "PATCH /api/admin/content/comment/c1/unhide": () => json(200, {}),
  });
  comments();
  await screen.findByText("Comment 2");
  const [hidden, visible] = screen.getAllByRole("listitem").map((li) => within(li));
  expect(hidden.queryByText("Hidden")).not.toBeNull();
  expect(hidden.queryByRole("button", { name: "Hide" })).toBeNull();
  expect(visible.queryByText("Hidden")).toBeNull();
  expect(visible.queryByRole("button", { name: "Hide" })).not.toBeNull();
  fireEvent.click(hidden.getByRole("button", { name: "Unhide" }));
  await waitFor(() => expect(hidden.queryByText("Hidden")).toBeNull());
  expect(hidden.queryByRole("button", { name: "Hide" })).not.toBeNull();
});

// source: Excel GEN-10 "hide any ... comment directly"; team leader 29 Nov 2026
test("an admin hides a comment: the Hidden badge appears", async () => {
  backend(ADMIN, { comments: [comment(1)], commentCount: 1 }, { "PATCH /api/admin/content/comment/c1/hide": () => json(200, {}) });
  comments();
  fireEvent.click(await button("Hide"));
  fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "spam" } });
  fireEvent.click(await button("Hide comment"));
  await waitFor(() => expect(sent("PATCH", "/api/admin/content/comment/c1/hide").map((c) => c.body)).toEqual([{ reason: "spam" }]));
  expect(await screen.findByRole("button", { name: "Unhide" })).toBeTruthy();
  expect(screen.queryByText("Hidden")).not.toBeNull();
});

// source: Excel GEN-10 + GEN-03
test("an admin deletes a comment after a confirmation and the list is read again", async () => {
  backend(ADMIN, { comments: [comment(1)], commentCount: 1 }, {
    "DELETE /api/admin/content/comment/c1": () => {
      post = { ...post, comments: [], commentCount: 0 };
      return new Response(null, { status: 204 });
    },
  });
  comments();
  fireEvent.click(await button("Delete"));
  expect(sent("DELETE", "/api/admin")).toHaveLength(0);
  fireEvent.click(await button("Delete comment"));
  expect(await screen.findByText("No comments yet")).toBeTruthy();
});

// source: team leader 29 Nov 2026: "(and the author of the hidden content) see a Hidden badge"
test("the author of a hidden comment sees the Hidden badge, without Unhide", async () => {
  backend(USER, { comments: [mine(1, { hidden: true })], commentCount: 1 });
  comments();
  await screen.findByText("Comment 1");
  expect(screen.queryByText("Hidden")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Unhide" })).toBeNull();
});

// source: Excel GEN-09 "report a ... comment ... with a reason"
test("another user reports a comment", async () => {
  backend(OTHER, { comments: [comment(1)], commentCount: 1 }, { "POST /api/reports": () => json(201, {}) });
  comments();
  fireEvent.click(await button("Report this comment"));
  fireEvent.change(screen.getByLabelText(/What's wrong/), { target: { value: "rude" } });
  fireEvent.click(await button("Send report"));
  expect(await screen.findByText("You reported this comment")).toBeTruthy();
  expect(sent("POST", "/api/reports").map((c) => c.body)).toEqual([{ contentType: "comment", contentId: "c1", reason: "rude" }]);
});

// source: Excel GEN-09 actor Registered User
test("an admin is not offered to report", async () => {
  backend(ADMIN, { comments: [comment(1)], commentCount: 1 });
  comments();
  await screen.findByText("Comment 1");
  expect(screen.queryByRole("button", { name: "Report this comment" })).toBeNull();
});
