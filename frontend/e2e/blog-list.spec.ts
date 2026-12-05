// P-29 Blog list (/blog) and P-31 tag page against the real backend (BLG-02, BLG-08, BLG-09). Read-only.
// Needs the demo data (npm run seed:demo). A guest browses: the blog is public.
import { expect, test, type Page } from "@playwright/test";
import { listPosts } from "./support/blog";

const cards = (page: Page) => page.getByRole("article");

// source: Excel BLG-02 "guest ... browse a paginated list of published posts ... title, author, date ... "
test("a guest sees the first page of published posts, newest first, each with its title and author", async ({ page }) => {
  const first = await listPosts(page.request);
  expect(first.items.length, "the demo data needs published posts (npm run seed:demo)").toBeGreaterThan(0);

  const response = await page.goto("/blog");

  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: "Blog" })).toBeVisible();
  await expect(cards(page)).toHaveCount(first.items.length);
  await expect(page.getByText("Newest first.")).toBeVisible();
  for (const post of first.items) {
    const card = cards(page).filter({ has: page.getByRole("heading", { name: post.title, exact: true }) });
    await expect(card.first().getByRole("link", { name: post.author.name, exact: true }).first()).toHaveAttribute("href", `/authors/${post.author.id}`);
  }
});

// source: Excel BLG-09 "search published posts by keyword in title, tags or author name"; results ordered by
// likes + comments (the backend orders: the page shows the same list as GET /api/posts?keyword=)
test("searching a keyword shows the posts GET /api/posts returns for it, most liked and commented first", async ({ page }) => {
  const all = await listPosts(page.request);
  const word = all.items[0].title.split(/\s+/).find((w) => w.length >= 4) ?? all.items[0].title;
  const expected = await listPosts(page.request, { keyword: word });
  expect(expected.items.length).toBeGreaterThan(0);

  await page.goto("/blog");
  await page.getByRole("searchbox", { name: "Search posts" }).fill(word);
  await page.getByRole("button", { name: "Search" }).click();

  await expect(page).toHaveURL(new RegExp(`/blog\\?keyword=${encodeURIComponent(word)}`));
  await expect(page.getByText("Most liked and commented first.")).toBeVisible();
  await expect(cards(page)).toHaveCount(expected.items.length);
  const titles = await cards(page).getByRole("heading").allTextContents();
  expect(titles).toEqual(expected.items.map((p) => p.title));
});

// source: Excel BLG-09 "... or 'no results'"; GEN-04 friendly empty state
test("a keyword nobody used shows the No results empty state", async ({ page }) => {
  await page.goto("/blog?keyword=zzqqxxnomatch");

  await expect(page.getByText("No results", { exact: true })).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Show all posts" })).toHaveAttribute("href", "/blog");
});

// source: Excel BLG-08 "Tags are searchable and clickable to list matching posts"
test("clicking a tag on a post opens the tag page listing the posts GET /api/tags/{tag}/posts returns", async ({ page }) => {
  const all = await listPosts(page.request);
  const tagged = all.items.find((p) => p.tags.length > 0);
  expect(tagged, "the demo data needs a published post with a tag").toBeDefined();
  const tag = tagged!.tags[0];
  const res = await page.request.get(`/api/tags/${encodeURIComponent(tag)}/posts?page=1`);
  expect(res.status()).toBe(200);
  const expected = (await res.json()) as { items: { title: string }[] };

  await page.goto("/blog");
  await cards(page)
    .filter({ has: page.getByRole("heading", { name: tagged!.title, exact: true }) })
    .first()
    .getByRole("link", { name: `#${tag}`, exact: true })
    .click();

  await expect(page).toHaveURL(`/blog/tags/${encodeURIComponent(tag)}`);
  await expect(page.getByRole("heading", { level: 1, name: `#${tag}` })).toBeVisible();
  // toHaveText waits for the list to render (allTextContents would read it at once)
  await expect(cards(page).getByRole("heading")).toHaveText(expected.items.map((p) => p.title));
});

// source: Excel GEN-05 pagination; Khaled's popup answers 26 Nov ("Empty-page text", "Go to page 1")
test("a page past the last one says it is empty and links back to page 1", async ({ page }) => {
  await page.goto("/blog?page=99");

  await expect(page.getByText("This page is empty")).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to page 1" })).toHaveAttribute("href", "/blog");
});
