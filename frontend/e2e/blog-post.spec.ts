// P-30 Blog post (/blog/[id]) against the real backend (BLG-02, BLG-06, ACC-10). The like test changes data on the
// shared db and puts it back (like, then unlike). Needs the demo data (npm run seed:demo).
// The published post page is ISR-cached and asks GET /api/auth/me in the browser: wait for the like button.
import { expect, test, type APIRequestContext } from "@playwright/test";
import { listPosts } from "./support/blog";
import { loginAsDemo } from "./support/login";

type PostDetail = {
  id: string;
  title: string;
  body: string;
  author: { id: string; name: string };
  tags: string[];
  likeCount: number;
  likedByMe?: boolean;
  commentCount: number;
};

const USER = "demo.user@yallaway.local";

async function detail(request: APIRequestContext, id: string): Promise<PostDetail> {
  const res = await request.get(`/api/posts/${id}`);
  expect(res.status()).toBe(200);
  return (await res.json()) as PostDetail;
}

// source: Excel BLG-02 "open a post page showing title, author, date, body, tags, images, like count and comments"
test("a guest opens a post from the list and sees its title, author, tags, like count and comment count", async ({ page }) => {
  const [summary] = (await listPosts(page.request)).items;
  const post = await detail(page.request, summary.id);

  await page.goto("/blog");
  await page.getByRole("link", { name: post.title, exact: true }).first().click();

  await expect(page).toHaveURL(`/blog/${post.id}`);
  await expect(page.getByRole("heading", { level: 1, name: post.title })).toBeVisible();
  await expect(page.getByRole("article").getByRole("link", { name: post.author.name, exact: true })).toHaveAttribute("href", `/authors/${post.author.id}`);
  for (const tag of post.tags) await expect(page.getByRole("link", { name: `#${tag}`, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Like this post \(\d+ likes?\)$/ })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: /^Comments/ })).toBeVisible();
});

// source: Excel BLG-02 "Liking, commenting and reporting require login (ACC-10)"
test("a guest who clicks Like is sent to login and back to the post", async ({ page }) => {
  const [summary] = (await listPosts(page.request)).items;

  await page.goto(`/blog/${summary.id}`);
  await page.getByRole("button", { name: /^Like this post/ }).click();

  await expect(page).toHaveURL(new RegExp(`/login\\?returnTo=${encodeURIComponent(`/blog/${summary.id}`)}`));
});

// source: Excel BLG-06 "like a post once and remove the like, showing the like count"
test("a traveler likes a post (count +1) and removes the like (count back)", async ({ page, isMobile }) => {
  // Changes shared data: desktop only, or both projects would like the same post as the same user at once.
  test.skip(isMobile, "changes shared data; runs in the desktop project only");
  await loginAsDemo(page, USER);
  const me = (await (await page.request.get("/api/auth/me")).json()) as { id: string };
  let target: PostDetail | undefined;
  for (const summary of (await listPosts(page.request)).items) {
    const candidate = await detail(page.request, summary.id);
    if (candidate.author.id !== me.id && candidate.likedByMe === false) {
      target = candidate;
      break;
    }
  }
  expect(target, "needs a published post of someone else that demo.user has not liked").toBeDefined();
  const before = target!.likeCount;

  await page.goto(`/blog/${target!.id}`);
  await page.getByRole("button", { name: `Like this post (${before} ${before === 1 ? "like" : "likes"})` }).click();
  const liked = page.getByRole("button", { name: `Unlike this post (${before + 1} ${before + 1 === 1 ? "like" : "likes"})` });
  await expect(liked).toHaveAttribute("aria-pressed", "true");
  expect((await detail(page.request, target!.id)).likeCount).toBe(before + 1);

  await liked.click();
  await expect(page.getByRole("button", { name: `Like this post (${before} ${before === 1 ? "like" : "likes"})` })).toHaveAttribute("aria-pressed", "false");
  expect((await detail(page.request, target!.id)).likeCount).toBe(before);
});

// source: Excel ACC-11 - unknown resources are rejected with 404; Khaled decision 1 Dec 2026 (real HTTP 404). The id
// is the openapi example id, which no seeded post has.
test("an unknown post id answers 404", async ({ page }) => {
  const id = "665f1c2a9b1e8a00123400a1";
  expect((await page.request.get(`/api/posts/${id}`)).status()).toBe(404);

  const response = await page.goto(`/blog/${id}`);

  expect(response?.status()).toBe(404);
});
