// Phase 7 blog (07-browser/blog.md): public side, i.e. list, tag filter, tag page, search, order, post page, author page,
// a deactivated author, ISR proof and page metadata. Read-only tests use the demo data; tests that need known posts create
// their own through the API with throwaway users (audit.<tag>.<ts>@example.test) and delete them at the end.
// Sources: "WB" = Final_ SP1_Reviewed_Requirements UPDATED.xlsx, "Desc" = Project description updated.md.
import { expect, test, type Page } from "@playwright/test";
import { listPosts } from "./support/blog";
import { PNG_1X1, addComment, createPost, deletePost, desktopOnly, guest, imagePart, newActor, token } from "./support/p7-blog";

const cards = (page: Page) => page.getByRole("main").getByRole("article");
const cardOf = (page: Page, title: string) => cards(page).filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// BL-01. source: WB BLG-02 "browse a paginated list of published posts ... (page size 10, GEN-05)"; "Drafts never appear"
// is checked in BL-15 (a fresh draft is searched for).
test("BL-01 /blog shows the published posts of GET /api/posts, 10 per page, and the next page shows the next ten", async ({ page }) => {
  const first = await listPosts(page.request);
  expect(first.pageSize).toBe(10);
  expect(first.items.length).toBeGreaterThan(0);

  await page.goto("/blog");
  await expect(cards(page)).toHaveCount(Math.min(10, first.items.length));
  await expect(cards(page).getByRole("heading")).toHaveText(first.items.map((p) => p.title));

  if (first.totalPages > 1) {
    const second = await listPosts(page.request, { page: 2 });
    await page.getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/\/blog\?page=2$/);
    await expect(cards(page).getByRole("heading")).toHaveText(second.items.map((p) => p.title));
  }
});

// BL-02. source: WB BLG-02 "paginated list of published posts filterable by tag"
test("BL-02 typing a tag in the Tag filter narrows /blog to the posts GET /api/posts?tag= returns", async ({ page, playwright, baseURL }) => {
  // own tagged post: the first page of /blog fills with other tests' untagged posts, so the demo tags are not always on it
  const author = await newActor(playwright, baseURL!, token("bl02"));
  const tag = token("bl02t");
  const post = await createPost(author.api, { title: `BL-02 post ${token("p")}`, tags: [tag] });
  const expected = await listPosts(page.request, { tag });
  expect(expected.items.map((p) => p.id)).toEqual([post.id]);

  await page.goto("/blog");
  await page.getByRole("textbox", { name: "Tag" }).fill(tag!);
  await page.getByRole("button", { name: "Search" }).click();

  await expect(page).toHaveURL(new RegExp(`/blog\\?tag=${escapeRe(encodeURIComponent(tag!))}`));
  await expect(cards(page).getByRole("heading")).toHaveText(expected.items.map((p) => p.title));
  for (const card of await cards(page).all()) await expect(card.getByRole("link", { name: `#${tag}`, exact: true })).toBeVisible();
});

// BL-03. source: WB BLG-08 "up to 5 tags (max 30 characters each) ... Tags are searchable and clickable to list matching posts";
// BLG-02 scenario 8 "no posts for the tag: friendly empty state (GEN-04)".
test("BL-03 a 30-character tag has a tag page listing its post; an unknown tag shows the empty state", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl03"));
  const tag = token("t").padEnd(30, "a").slice(0, 30);
  const title = `BL-03 post ${token("p")}`;
  const post = await createPost(author.api, { title, tags: [tag] });
  try {
    expect(tag).toHaveLength(30);
    const res = await page.request.get(`/api/tags/${tag}/posts?page=1`);
    expect(res.status()).toBe(200);
    expect(((await res.json()) as { items: { id: string }[] }).items.map((p) => p.id)).toEqual([post.id]);

    await page.goto(`/blog/tags/${tag}`);
    await expect(page.getByRole("heading", { level: 1, name: `#${tag}` })).toBeVisible();
    await expect(cards(page)).toHaveCount(1);
    await expect(cardOf(page, title)).toBeVisible();

    const none = `${token("none")}zz`;
    await page.goto(`/blog/tags/${none}`);
    await expect(page.getByRole("heading", { level: 1, name: `#${none}` })).toBeVisible();
    await expect(page.getByText("No posts with this tag")).toBeVisible();
    await expect(cards(page)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Browse all posts" })).toHaveAttribute("href", "/blog");
  } finally {
    await deletePost(author.api, post.id);
  }
});

// BL-04. source: WB BLG-09 "search published posts by keyword in title, tags or author name, showing title, author, date and
// excerpt, or 'no results'" (the search param is `keyword`; the `?q=` of the plan does not exist).
test("BL-04 a keyword in the title, in a tag or in the author's name finds the post with title, author, date and excerpt; gibberish shows No results", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const nameToken = token("authr");
  const author = await newActor(playwright, baseURL!, nameToken);
  const titleToken = token("ttl");
  const tagToken = token("tg");
  const body = `Excerpt text of the audit post ${token("ex")}`;
  const post = await createPost(author.api, { title: `BL-04 ${titleToken} post`, body, tags: [tagToken] });
  try {
    for (const keyword of [titleToken, tagToken, nameToken]) {
      expect((await listPosts(page.request, { keyword })).items.map((p) => p.id), `API keyword ${keyword}`).toEqual([post.id]);
      await page.goto("/blog");
      await page.getByRole("searchbox", { name: "Search posts" }).fill(keyword);
      await page.getByRole("button", { name: "Search" }).click();
      await expect(page).toHaveURL(new RegExp(`keyword=${escapeRe(keyword)}`));
      await expect(cards(page)).toHaveCount(1);
      const card = cardOf(page, post.title);
      await expect(card.getByRole("link", { name: author.name, exact: true })).toHaveAttribute("href", `/authors/${author.id}`);
      await expect(card.locator("time")).toHaveAttribute("datetime", /.+/);
      await expect(card.getByText(body)).toBeVisible(); // the excerpt
    }
    await page.goto(`/blog?keyword=zzqq${token("nomatch")}`);
    await expect(page.getByText("No results", { exact: true })).toBeVisible();
    await expect(cards(page)).toHaveCount(0);
  } finally {
    await deletePost(author.api, post.id);
  }
});

// BL-05. source: WB BLG-09 "Results are ordered by interaction score (likes + comments) descending, with newest first as a
// tie-breaker". A (created first): 2 likes. B (newer): 1 like + 1 comment -> same score, newer first. C: nothing.
test("BL-05 search results are ordered by likes + comments, newest first on a tie", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl05a"));
  const liker1 = await newActor(playwright, baseURL!, token("bl05b"));
  const liker2 = await newActor(playwright, baseURL!, token("bl05c"));
  const word = token("ord");
  const a = await createPost(author.api, { title: `A ${word} two likes` });
  const b = await createPost(author.api, { title: `B ${word} one like one comment` });
  const c = await createPost(author.api, { title: `C ${word} nothing` });
  try {
    for (const who of [liker1, liker2]) expect((await who.api.post(`/api/posts/${a.id}/like`)).status()).toBe(201);
    expect((await liker1.api.post(`/api/posts/${b.id}/like`)).status()).toBe(201);
    await addComment(liker2.api, b.id, "One comment for the order test");

    expect((await listPosts(page.request, { keyword: word })).items.map((p) => p.id)).toEqual([b.id, a.id, c.id]);
    await page.goto(`/blog?keyword=${word}`);
    await expect(cards(page).getByRole("heading")).toHaveText([b.title, a.title, c.title]);
  } finally {
    for (const p of [a, b, c]) await deletePost(author.api, p.id);
  }
});

// BL-06. source: WB BLG-02 "open a post page showing title, author, date, body, tags, images, like count and comments";
// GEN-08 "served by URL". The page is ISR-cached; the like button and the comments come from the browser.
test("BL-06 a post page shows title, author, date, body, tags, image, like count and comments, for a guest and for a user", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl06a"));
  const reader = await newActor(playwright, baseURL!, token("bl06b"));
  const tag = token("tg");
  const body = `Body line one ${token("b")}.\nBody line two.`;
  const post = await createPost(author.api, { title: `BL-06 ${token("p")}`, body, tags: [tag] });
  try {
    const up = await author.api.post(`/api/posts/${post.id}/images`, { multipart: imagePart("p.png", "image/png", PNG_1X1) });
    expect(up.status()).toBe(201);
    const image = (await up.json()) as { id: string; url: string };
    const commentText = `Comment ${token("c")}`;
    await addComment(reader.api, post.id, commentText);

    await page.goto(`/blog/${post.id}`);
    await expect(page.getByRole("heading", { level: 1, name: post.title })).toBeVisible();
    await expect(page.getByRole("article").getByRole("link", { name: author.name, exact: true })).toHaveAttribute("href", `/authors/${author.id}`);
    await expect(page.getByRole("article").locator("time").first()).toBeVisible();
    await expect(page.getByText("Body line one")).toBeVisible();
    await expect(page.getByRole("link", { name: `#${tag}`, exact: true })).toHaveAttribute("href", `/blog/tags/${tag}`);
    const img = page.getByRole("img", { name: `${post.title}, photo 1` });
    await expect(img).toBeVisible();
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0)).toBe(true);
    expect((await page.request.get(image.url)).status()).toBe(200);
    await expect(page.getByRole("button", { name: "Like this post (0 likes)" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: /^Comments/ })).toContainText("(1)");
    await expect(page.getByText(commentText)).toBeVisible();
    await expect(page.getByRole("link", { name: "Log in to comment" })).toBeVisible(); // guest

    // the same page for a logged-in user: the comment form instead of the login link
    expect((await page.request.post("/api/auth/login", { data: { email: reader.email, password: reader.password } })).status()).toBe(200);
    await page.reload();
    await expect(page.getByRole("textbox", { name: "Add a comment" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Like this post (0 likes)" })).toBeEnabled();
  } finally {
    await deletePost(author.api, post.id);
  }
});

// BL-25. source: WB BLG-12 "public author page showing the author's name, join date, published posts and public itineraries";
// scenarios 2 "Drafts not shown", 6 "Author with no posts/itineraries: empty state (GEN-04)".
test("BL-25 an author page shows the name, join date, the published post only (not the draft) and the empty itinerary state; an author without posts shows the empty state", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl25a"));
  const empty = await newActor(playwright, baseURL!, token("bl25b"));
  const published = await createPost(author.api, { title: `BL-25 published ${token("p")}` });
  const draft = await createPost(author.api, { title: `BL-25 draft ${token("d")}`, status: "draft" });
  try {
    await page.goto(`/authors/${author.id}`);
    await expect(page.getByRole("heading", { level: 1, name: author.name })).toBeVisible();
    await expect(page.getByText("Joined")).toBeVisible();
    await expect(page.getByText("1 published post", { exact: true })).toBeVisible();
    await expect(page.getByText("0 public itineraries", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: published.title, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: draft.title, exact: true })).toHaveCount(0);
    await expect(page.getByText("No public itineraries yet")).toBeVisible();
    const api = (await (await page.request.get(`/api/authors/${author.id}`)).json()) as { posts: { total: number; items: { id: string }[] } };
    expect(api.posts.items.map((p) => p.id)).toEqual([published.id]);

    await page.goto(`/authors/${empty.id}`);
    await expect(page.getByRole("heading", { level: 1, name: empty.name })).toBeVisible();
    await expect(page.getByText("No published posts yet")).toBeVisible();
    await expect(page.getByText("0 published posts", { exact: true })).toBeVisible();
  } finally {
    await deletePost(author.api, published.id);
    await deletePost(author.api, draft.id);
  }
});

// BL-33. source: WB ACC-12 "deactivate their own account ... posts and public itineraries hidden to others; comments and
// reviews show 'Deleted user'" (team leader 23 Nov, quoted in 01a-1).
test("BL-33 after the author deactivates, their post and author page are gone for guests and their comment shows Deleted user", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const leaving = await newActor(playwright, baseURL!, token("bl33a"));
  const host = await newActor(playwright, baseURL!, token("bl33b"));
  const word = token("gone");
  const mine = await createPost(leaving.api, { title: `BL-33 ${word} leaving` });
  const hosted = await createPost(host.api, { title: `BL-33 ${token("h")} host` });
  try {
    const commentText = `Comment of a leaving user ${token("c")}`;
    await addComment(leaving.api, hosted.id, commentText);
    expect((await (await guest(playwright, baseURL!)).get(`/api/posts/${mine.id}`)).status()).toBe(200);
    expect((await leaving.api.delete("/api/users/me")).status()).toBe(204);

    await expect.poll(async () => (await page.request.get(`/api/posts/${mine.id}`)).status()).toBeGreaterThanOrEqual(403);
    expect((await listPosts(page.request, { keyword: word })).items).toHaveLength(0);
    await page.goto(`/blog?keyword=${word}`);
    await expect(page.getByText("No results", { exact: true })).toBeVisible();
    await expect.poll(async () => (await page.request.get(`/blog/${mine.id}`)).status(), { timeout: 40_000 }).toBe(404);
    await expect.poll(async () => (await page.request.get(`/authors/${leaving.id}`)).status(), { timeout: 40_000 }).toBe(404);
    const res = await page.goto(`/authors/${leaving.id}`);
    expect(res?.status()).toBe(404);

    await page.goto(`/blog/${hosted.id}`);
    const comment = page.getByRole("article").filter({ hasText: commentText });
    await expect(comment).toBeVisible();
    await expect(comment.getByText("Deleted user", { exact: true })).toBeVisible();
    await expect(comment.getByRole("link")).toHaveCount(0);
  } finally {
    await deletePost(host.api, hosted.id);
  }
});

// BL-34. source: Desc §9 "Published Blog Post: ISR / Static Rendering", "Public Author Page: ISR", "Blog Listing / Search:
// Dynamic SSR". x-nextjs-cache exists only for ISR responses of the production build (the run uses `next start`).
test("BL-34 /blog/<id> and /authors/<id> are ISR (x-nextjs-cache header) and refresh after an edit; /blog is rendered fresh", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl34"));
  const word = token("isr");
  const post = await createPost(author.api, { title: `BL-34 ${word} first` });
  try {
    await page.request.get(`/blog/${post.id}`); // first visit renders and caches it
    const second = await page.request.get(`/blog/${post.id}`);
    expect(["HIT", "STALE", "MISS"]).toContain(second.headers()["x-nextjs-cache"]);
    const authorPage = await page.request.get(`/authors/${author.id}`);
    expect(authorPage.status()).toBe(200);
    expect(["HIT", "STALE", "MISS"]).toContain(authorPage.headers()["x-nextjs-cache"]);
    expect((await page.request.get("/blog")).headers()["x-nextjs-cache"]).toBeUndefined(); // dynamic SSR

    // the listing is fresh at once; the cached post page refreshes after the edit (the backend revalidates its tag)
    await expect.poll(async () => (await listPosts(page.request, { keyword: word })).total).toBe(1);
    const newTitle = `BL-34 ${word} second`;
    const patched = await author.api.patch(`/api/posts/${post.id}`, { data: { title: newTitle, body: "Edited body", status: "published", tags: [] } });
    expect(patched.status()).toBe(200);
    await expect
      .poll(async () => (await (await page.request.get(`/blog/${post.id}`)).text()).includes(newTitle), { timeout: 70_000 })
      .toBe(true);
    await page.goto(`/blog/${post.id}`);
    await expect(page.getByRole("heading", { level: 1, name: newTitle })).toBeVisible();
  } finally {
    await deletePost(author.api, post.id);
  }
});

// BL-35. source: Desc §9 rows "Published Blog Post" and "Public Author Page" (rendering strategy; the exact <title> text is
// not in the sources: not in source (Q0), the test only requires the page-specific name in <title> and in the description).
test("BL-35 /blog/<id>, /authors/<id> and a public itinerary have their own <title> and meta description", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl35"));
  const post = await createPost(author.api, { title: `BL-35 ${token("p")}`, body: "A short SEO body for the audit." });
  try {
    await page.goto(`/blog/${post.id}`);
    await expect(page).toHaveTitle(new RegExp(escapeRe(post.title)));
    await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /A short SEO body for the audit\./);

    await page.goto(`/authors/${author.id}`);
    await expect(page).toHaveTitle(new RegExp(escapeRe(author.name)));
    await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", new RegExp(escapeRe(author.name)));

    const search = await page.request.get("/api/itineraries/public/search");
    const it = ((await search.json()) as { items: { id: string; title: string }[] }).items[0];
    expect(it, "the demo data needs a public itinerary").toBeDefined();
    await page.goto(`/itineraries/${it.id}`);
    await expect(page).toHaveTitle(new RegExp(escapeRe(it.title)));
    await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", new RegExp(escapeRe(it.title)));
  } finally {
    await deletePost(author.api, post.id);
  }
});
