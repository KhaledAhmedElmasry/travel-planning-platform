// P-33 My posts and P-34 New post (GEN-16): shown while the page loads. The route group (skeleton) keeps it away
// from /my/posts/[id]/edit, because a loading.tsx fallback starts streaming and fixes the status at 200, so notFound()
// there could no longer answer 404 (Next.js 16 docs, loading.js "Status codes"; Khaled decision 1 Dec 2026).
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <main className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-8 sm:px-6 lg:px-8">
      <Skeleton className="h-10 w-48" />
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-32 w-full rounded-xl" />
    </main>
  );
}
