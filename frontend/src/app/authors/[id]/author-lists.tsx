"use client";

// P-32 lists (BLG-12): the author's published posts and public itineraries, each paginated on its own
// (GEN-05, GET /api/authors/{id}?postsPage=&itinerariesPage=). The page is cached (ISR) with page 1 of both
// lists; another page is in the URL (?postsPage=2) and is read here, in the browser, so the cached page
// stays the same for every visitor. Paging one list leaves the other as it is and keeps the keyboard focus
// (team leader, 29 Nov). A page past the end links back to page 1 (GEN-16). Empty lists show an empty state (GEN-04); a failed load shows an
// error with "Try again" (GEN-16).
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { PostCard, type PostSummary } from "@/components/app/blog/post-card";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { PaginationBar } from "@/components/app/pagination-bar";
import { ItineraryCard, type ItinerarySummary } from "@/components/app/shared/itinerary-card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, apiFetch } from "@/lib/api";

type Paginated<T> = { items: T[]; page: number; pageSize: number; total: number; totalPages: number };
export type AuthorLists = { posts: Paginated<PostSummary>; itineraries: Paginated<ItinerarySummary> };

/** Past the end of every list, and small enough for the backend (it skips page x 10 items). */
const MAX_PAGE = 1_000_000;

/** A whole number >= 1 from the URL (?postsPage=1e21 is MAX_PAGE), else 1. */
function pageFrom(value: string | null): number {
  const n = Math.min(Number(value), MAX_PAGE);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

type ListsProps = {
  authorId: string;
  /** Page 1 of both lists, from the cached page. */
  initial: AuthorLists;
  countryNames: Record<string, string>;
  /** The server's time zone, so the dates are the same as on the /blog cards. */
  timeZone: string;
};

/** The lists at the pages in the URL (?postsPage=, ?itinerariesPage=), read in the browser. */
export function AuthorListsView(props: ListsProps) {
  const searchParams = useSearchParams();
  return (
    <AuthorListsContent
      {...props}
      postsPage={pageFrom(searchParams.get("postsPage"))}
      itinerariesPage={pageFrom(searchParams.get("itinerariesPage"))}
    />
  );
}

/** Page 1 of both lists when no page is given: what the cached HTML holds (the page's Suspense fallback). */
export function AuthorListsContent({ authorId, initial, countryNames, timeZone, postsPage = 1, itinerariesPage = 1 }: ListsProps & { postsPage?: number; itinerariesPage?: number }) {
  const pathname = usePathname();

  const href = (posts: number, itineraries: number) => {
    const query = new URLSearchParams();
    if (posts > 1) query.set("postsPage", String(posts));
    if (itineraries > 1) query.set("itinerariesPage", String(itineraries));
    const qs = query.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };

  return (
    <div className="grid gap-10">
      <ListSection
        authorId={authorId}
        list="posts"
        title="Posts"
        emptyTitle="No published posts yet"
        page={postsPage}
        first={initial.posts}
        hrefFor={(p) => href(p, itinerariesPage)}
      >
        {(items) => (
          <div className="grid gap-4">
            {items.map((post) => (
              <PostCard key={post.id} post={post} showAuthor={false} heading="h3" timeZone={timeZone} />
            ))}
          </div>
        )}
      </ListSection>
      <ListSection
        authorId={authorId}
        list="itineraries"
        title="Public itineraries"
        emptyTitle="No public itineraries yet"
        page={itinerariesPage}
        first={initial.itineraries}
        hrefFor={(p) => href(postsPage, p)}
      >
        {(items) => (
          <div className="grid gap-4 md:grid-cols-2">
            {items.map((it) => (
              <ItineraryCard key={it.id} itinerary={it} countryNames={countryNames} href={`/itineraries/${encodeURIComponent(it.id)}`} />
            ))}
          </div>
        )}
      </ListSection>
    </div>
  );
}

type ListSectionProps<K extends keyof AuthorLists> = {
  authorId: string;
  list: K;
  title: string;
  emptyTitle: string;
  page: number;
  /** Page 1, from the cached page. */
  first: AuthorLists[K];
  hrefFor: (page: number) => string;
  children: (items: AuthorLists[K]["items"]) => ReactNode;
};

/** One list with its own page, loading state, error and pager, so paging it leaves the other list alone. */
function ListSection<K extends keyof AuthorLists>({ authorId, list, title, emptyTitle, page, first, hrefFor, children }: ListSectionProps<K>) {
  const [result, setResult] = useState<{ key: string; data?: AuthorLists[K]; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${page}-${attempt}`;

  useEffect(() => {
    if (page === 1) return;
    let cancelled = false;
    apiFetch<AuthorLists>(`/api/authors/${encodeURIComponent(authorId)}?${list}Page=${page}`, { redirectOnAuthFail: false })
      .then((lists) => !cancelled && setResult({ key, data: lists[list] }))
      .catch((error: unknown) => {
        if (cancelled) return;
        setResult({ key, error: error instanceof ApiError ? error.message : "We couldn't load this page. Check your connection and try again." });
      });
    return () => {
      cancelled = true;
    };
  }, [authorId, list, page, key]);

  const loaded = result?.key === key ? result : null;
  const data = page === 1 ? first : loaded?.data;
  const loading = !data && !loaded;

  // The link or button used in the list can disappear (Next on the last page, Go to page 1, Try again): the
  // keyboard focus then stays in this list instead of being lost. Not after a browser Back.
  const section = useRef<HTMLElement>(null);
  const used = useRef(false);
  useEffect(() => {
    if (!used.current) return;
    if (!loading) used.current = false;
    if (document.activeElement !== document.body) return;
    const target = section.current?.querySelector<HTMLElement>('[aria-current="page"]') ?? section.current?.querySelector("h2");
    target?.focus({ preventScroll: true });
  }, [key, loading]);

  // The pager stays while another page loads, with the last totals known.
  const { total, totalPages, pageSize } = data ?? result?.data ?? first;

  return (
    <section ref={section} onClick={() => (used.current = true)} aria-labelledby={`author-${list}`} className="grid gap-4">
      <h2 id={`author-${list}`} tabIndex={-1} className="text-xl font-semibold">
        {title}
      </h2>
      {data ? (
        data.items.length > 0 ? (
          children(data.items)
        ) : total > 0 ? (
          <EmptyState compact title="This page is empty" action={<Button asChild><Link href={hrefFor(1)}>Go to page 1</Link></Button>} />
        ) : (
          <EmptyState compact title={emptyTitle} />
        )
      ) : loaded?.error ? (
        <ErrorState message={loaded.error} onRetry={() => setAttempt((n) => n + 1)} />
      ) : (
        <div className="grid gap-4" role="status" aria-label={`Loading ${title.toLowerCase()}`}>
          <Skeleton className="h-36 w-full rounded-xl" />
          <Skeleton className="h-36 w-full rounded-xl" />
        </div>
      )}
      {page <= totalPages && <PaginationBar page={page} totalPages={totalPages} total={total} pageSize={pageSize} hrefFor={hrefFor} label={`${title} pagination`} />}
    </section>
  );
}
