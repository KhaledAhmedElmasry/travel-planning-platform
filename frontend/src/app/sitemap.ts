// /sitemap.xml (.md section 9 SEO): the public pages search engines should find, with absolute URLs.
// Static public pages, plus every public itinerary (P-28, ISR), every published post (P-30, ISR) and
// the author page of each of their authors (P-32, ISR; C18, finding F-fe-shell-auth-5). Not listed:
// private pages and the noindex pages (forgot/reset password, verify email, /kit).
import type { MetadataRoute } from "next";
import { allPages } from "@/lib/all-pages";
import { ISR_REVALIDATE_SECONDS } from "@/lib/cache-tags";
import { BACKEND_URL } from "@/lib/server/backend";
import { absoluteUrl } from "@/lib/site-url";

export const revalidate = 60; // = ISR_REVALIDATE_SECONDS (Next.js needs a literal here)

const STATIC_PUBLIC_ROUTES = ["/", "/flights", "/hotels", "/itineraries", "/blog", "/login", "/signup", "/terms"];

type Page<T> = { items: T[]; totalPages: number };

/** One page of a public list, without cookies (public data), or null when the backend can't answer. */
async function publicPage<T>(path: string, page: number): Promise<Page<T> | null> {
  try {
    const res = await fetch(`${BACKEND_URL}${path}?page=${page}`, { next: { revalidate: ISR_REVALIDATE_SECONDS } });
    return res.ok ? ((await res.json()) as Page<T>) : null;
  } catch {
    return null;
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // shortcut: reads every page of the search (10 per page); fine for the project's data size.
  const itineraries = await allPages((page) => publicPage<{ id: string }>("/api/itineraries/public/search", page));
  // GET /api/posts lists only published posts of active authors (ACC-12), so their author pages exist too.
  const posts = await allPages((page) => publicPage<{ id: string; author: { id: string } }>("/api/posts", page));
  const authorIds = [...new Set(posts.map((post) => post.author.id))];
  return [
    ...STATIC_PUBLIC_ROUTES.map((path) => ({ url: absoluteUrl(path) })),
    ...itineraries.map((it) => ({ url: absoluteUrl(`/itineraries/${it.id}`) })),
    ...posts.map((post) => ({ url: absoluteUrl(`/blog/${post.id}`) })),
    ...authorIds.map((id) => ({ url: absoluteUrl(`/authors/${id}`) })),
  ];
}
