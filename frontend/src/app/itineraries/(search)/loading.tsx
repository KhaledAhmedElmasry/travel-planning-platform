// P-27 Explore itineraries (GEN-16): shown while the search runs. The route group (search) keeps it away from
// /itineraries/[id], because a loading.tsx fallback starts streaming and fixes the status at 200, so notFound()
// there could no longer answer 404 (Next.js 16 docs, loading.js "Status codes").
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <main className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-8 sm:px-6 lg:px-8" role="status" aria-label="Loading itineraries">
      <Skeleton className="h-10 w-48" />
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-32 w-full rounded-xl" />
    </main>
  );
}
