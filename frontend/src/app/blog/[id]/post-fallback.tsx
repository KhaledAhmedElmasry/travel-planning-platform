"use client";

// P-30 404 boundary, browser part (GEN-10: "Hidden content is visible only to its author and admins"; same
// pattern as P-28). The post page is cached for everyone and read WITHOUT cookies, so a draft or a hidden post
// is a 404 there. Here the browser asks GET /api/posts/{id} again WITH the session: the backend answers the
// author (drafts and hidden posts) and admins (hidden posts); everyone else keeps the 404.
// A draft shows a "Draft" badge with Edit / Delete; a hidden post a "Hidden" badge (PostActions), the comments
// without the form, and Unhide / Delete for admins. The attached itinerary is shown when it can be read (BLG-13).
import { Suspense, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import type { PublicItinerary } from "@/app/itineraries/[id]/public-itinerary";
import { NotFoundMessage } from "@/components/app/not-found-message";
import type { Country } from "@/components/app/search/hotel-search-form";
import { StatusBadge } from "@/components/app/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { allPages } from "@/lib/all-pages";
import { apiFetch } from "@/lib/api";
import { PostActions, PostComments, PostViewerProvider, useViewer } from "./post-interactions";
import { PostView, type PostDetail } from "./post-view";

const get = <T,>(path: string) => apiFetch<T>(path, { redirectOnAuthFail: false }).catch(() => null);

export function PostFallback({ postId }: { postId: string }) {
  const [post, setPost] = useState<PostDetail | null | undefined>(undefined);
  const [attached, setAttached] = useState<{ itinerary: PublicItinerary; countries: Country[] } | null>(null);
  const itineraryId = post?.itineraryId;

  useEffect(() => {
    let cancelled = false;
    apiFetch<PostDetail>(`/api/posts/${encodeURIComponent(postId)}`, { redirectOnAuthFail: false })
      .then((found) => !cancelled && setPost(found))
      // 404 (or 400 for a bad id): not visible to this viewer.
      .catch(() => !cancelled && setPost(null));
    return () => {
      cancelled = true;
    };
  }, [postId]);

  useEffect(() => {
    if (!itineraryId) return;
    let cancelled = false;
    (async () => {
      const itinerary = await get<PublicItinerary>(`/api/itineraries/public/${encodeURIComponent(itineraryId)}`);
      if (!itinerary) return; // 404: not public any more, no card
      const countries = await allPages((page) => get<{ items: Country[]; totalPages: number }>(`/api/countries?page=${page}`));
      if (!cancelled) setAttached({ itinerary, countries });
    })();
    return () => {
      cancelled = true;
    };
  }, [itineraryId]);

  if (post === undefined) {
    return (
      <div className="mx-auto grid max-w-3xl gap-4" aria-busy="true" aria-label="Loading">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-5 w-1/3" />
        <Skeleton className="h-48" />
      </div>
    );
  }
  if (post === null) return <NotFoundMessage />;

  const draft = post.status === "draft";
  return (
    <PostViewerProvider>
      <div className="mx-auto grid max-w-3xl gap-10">
        <Notice post={post} />
        <PostView
          post={post}
          {...attached}
          badges={draft && <StatusBadge kind="post" status="draft" />}
          actions={
            <PostActions
              postId={post.id}
              authorId={post.author.id}
              likeCount={post.likeCount}
              status={post.status}
              hidden={post.hidden}
              onHiddenChange={(hidden) => setPost({ ...post, hidden })}
            />
          }
        />
        {!draft && (
          <Suspense fallback={<Skeleton className="h-40 w-full rounded-xl" />}>
            <PostComments postId={post.id} canComment={!post.hidden} />
          </Suspense>
        )}
      </div>
    </PostViewerProvider>
  );
}

/** Who can see this post: a draft's author reads "Only you"; an admin doesn't (team leader 29 Nov). */
function Notice({ post }: { post: PostDetail }) {
  const { known, viewer } = useViewer();
  if (!known || (!post.hidden && post.status === "published")) return null;
  return (
    <p role="status" className="rounded-lg border border-border bg-muted px-4 py-2 text-sm">
      {post.hidden
        ? "This post is hidden. Only its author and admins can see it."
        : viewer?.id === post.author.id
          ? "This post is a draft. Only you can see it."
          : "This post is a draft. Only its author and admins can see it."}
    </p>
  );
}

/** The not-found file gets no params: the id is the last part of /blog/{id}. */
export function PostFallbackFromUrl() {
  const id = usePathname()?.split("/").pop() ?? "";
  return <PostFallback postId={id} />;
}
