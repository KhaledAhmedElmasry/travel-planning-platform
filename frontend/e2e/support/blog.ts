// Reads the seeded blog data through the real API, so the blog e2e specs pick their data instead of hard-coding ids.
// Demo data: npm run seed:demo.
import type { APIRequestContext } from "@playwright/test";

export type BlogPostSummary = {
  id: string;
  title: string;
  author: { id: string; name: string };
  date: string;
  excerpt: string;
  tags: string[];
  likeCount: number;
  commentCount: number;
};
export type BlogPage = { items: BlogPostSummary[]; page: number; pageSize: number; total: number; totalPages: number };

/** GET /api/posts (published, visible posts; the optional keyword / tag / page like the blog page). */
export async function listPosts(request: APIRequestContext, query: Record<string, string | number> = {}): Promise<BlogPage> {
  const params = new URLSearchParams({ page: "1", ...Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)])) });
  const res = await request.get(`/api/posts?${params}`);
  if (res.status() !== 200) throw new Error(`GET /api/posts answered ${res.status()}`);
  return (await res.json()) as BlogPage;
}
