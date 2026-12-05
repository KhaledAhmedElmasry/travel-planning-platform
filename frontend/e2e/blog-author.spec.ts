// P-32 Public author page (/authors/[id]) against the real backend (BLG-12). Read-only. Needs the demo data.
import { expect, test } from "@playwright/test";
import { listPosts } from "./support/blog";

type AuthorPage = {
  author: { id: string; name: string; createdAt: string };
  posts: { total: number; items: { title: string }[] };
  itineraries: { total: number };
};

// source: Excel BLG-12 "a public author page showing the author's name, join date, published posts and public itineraries"
test("a guest opens an author from a post and sees the name, join date, counts and published posts", async ({ page }) => {
  const [summary] = (await listPosts(page.request)).items;
  const res = await page.request.get(`/api/authors/${summary.author.id}`);
  expect(res.status()).toBe(200);
  const data = (await res.json()) as AuthorPage;

  await page.goto("/blog");
  await page.getByRole("article").first().getByRole("link", { name: summary.author.name, exact: true }).click();

  await expect(page).toHaveURL(`/authors/${summary.author.id}`);
  await expect(page.getByRole("heading", { level: 1, name: data.author.name })).toBeVisible();
  await expect(page.getByText("Joined")).toBeVisible();
  const posts = `${data.posts.total} ${data.posts.total === 1 ? "published post" : "published posts"}`;
  await expect(page.getByText(posts, { exact: true })).toBeVisible();
  const itineraries = `${data.itineraries.total} ${data.itineraries.total === 1 ? "public itinerary" : "public itineraries"}`;
  await expect(page.getByText(itineraries, { exact: true })).toBeVisible();
  for (const post of data.posts.items) {
    await expect(page.getByRole("heading", { name: post.title, exact: true })).toBeVisible();
  }
});

// source: Excel ACC-11 - unknown resources are rejected with 404; Khaled decision 1 Dec 2026 (real HTTP 404)
test("an unknown author id answers 404 with the not-found page", async ({ page }) => {
  const id = "665f1c2a9b1e8a00123400a1";
  expect((await page.request.get(`/api/authors/${id}`)).status()).toBe(404);

  const response = await page.goto(`/authors/${id}`);

  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "We can’t find that page" })).toBeVisible();
});

// source: Excel ACC-11; a malformed id (the backend answers 400) shows the not-found page with a real HTTP 404
test("a malformed author id answers 404 with the not-found page", async ({ page }) => {
  expect((await page.request.get("/api/authors/not-an-author")).status()).toBe(400);

  const response = await page.goto("/authors/not-an-author");

  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "We can’t find that page" })).toBeVisible();
});
