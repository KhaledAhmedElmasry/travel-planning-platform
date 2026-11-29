// P-30 post content (BLG-02): title, author (opens the author page, BLG-12), date, tags (each opens its tag
// page, BLG-08), images, body and the attached itinerary (BLG-13). No browser code: used by the cached page (ISR) and by the browser
// fallback for drafts and hidden posts (post-fallback.tsx).
import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronLeftIcon } from "lucide-react";
import type { PublicItinerary } from "@/app/itineraries/[id]/public-itinerary";
import { authorHref } from "@/components/app/blog/blog-links";
import type { PostComment } from "@/components/app/blog/comment-item";
import { TagLinks } from "@/components/app/blog/post-card";
import type { Country } from "@/components/app/search/hotel-search-form";
import { ItineraryCard } from "@/components/app/shared/itinerary-card";
import { formatDate } from "@/lib/format";

/** openapi PostDetailResponse (GET /api/posts/{id}) */
export type PostDetail = {
  id: string;
  title: string;
  body: string;
  author: { id: string; name: string };
  date: string;
  tags: string[];
  images: { id: string; url: string }[];
  likeCount: number;
  /** Only when the request carries a session. */
  likedByMe?: boolean;
  status: "draft" | "published";
  /** Hidden by an admin (GEN-10). */
  hidden: boolean;
  /** The attached itinerary (BLG-13). */
  itineraryId: string | null;
  comments: PostComment[];
  commentCount: number;
};

type PostViewProps = {
  post: PostDetail;
  /** The attached itinerary when it is public (BLG-13), and the country list for its names. */
  itinerary?: PublicItinerary | null;
  countries?: Country[];
  /** Badges next to the date (Draft, Hidden). */
  badges?: ReactNode;
  /** Like / report / author / admin buttons, under the header. */
  actions?: ReactNode;
};

export function PostView({ post, itinerary, countries = [], badges, actions }: PostViewProps) {
  return (
    <article className="grid gap-6">
      {/* Same look as the back link of PageHeader. */}
      <Link href="/blog" className="inline-flex w-fit items-center gap-1 rounded-md text-sm font-medium text-link hover:underline">
        <ChevronLeftIcon className="size-4" aria-hidden="true" />
        Back to blog
      </Link>
      <header className="grid gap-3">
        <h1 className="text-3xl font-bold tracking-tight wrap-anywhere sm:text-4xl">{post.title}</h1>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm wrap-anywhere text-muted-foreground">
          <span>
            By{" "}
            <Link href={authorHref(post.author.id)} className="font-medium text-link hover:underline">
              {post.author.name}
            </Link>
          </span>
          <span aria-hidden="true">·</span>
          <time dateTime={post.date}>{formatDate(post.date)}</time>
          {badges}
        </p>
        {post.tags.length > 0 && <TagLinks tags={post.tags} />}
        {actions}
      </header>

      {post.images.length > 0 && (
        <div className={post.images.length === 1 ? "grid" : "grid gap-3 sm:grid-cols-2"}>
          {post.images.map((image, i) => (
            // eslint-disable-next-line @next/next/no-img-element -- uploads are served by the backend (same as the kit's ImageUploader)
            <img
              key={image.id}
              src={image.url}
              alt={`${post.title}, photo ${i + 1}`}
              className="aspect-video w-full rounded-xl border border-border object-cover"
              loading={i === 0 ? "eager" : "lazy"}
            />
          ))}
        </div>
      )}

      <div className="max-w-prose text-base leading-relaxed wrap-anywhere whitespace-pre-line">{post.body}</div>

      {itinerary && (
        <section aria-labelledby="itinerary-title" className="grid gap-3">
          <h2 id="itinerary-title" className="text-xl font-semibold">
            Itinerary
          </h2>
          <ItineraryCard
            itinerary={{ ...itinerary, numberOfDays: itinerary.days.length }}
            countryNames={Object.fromEntries(countries.map((country) => [country.code, country.name]))}
            href={`/itineraries/${itinerary.id}`}
          />
        </section>
      )}
    </article>
  );
}
