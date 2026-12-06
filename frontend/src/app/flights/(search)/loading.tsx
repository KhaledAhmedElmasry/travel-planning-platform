// P-12 (GEN-16): shown while the flight search runs (So3ad scrolling on her phone, handout).
// Only the list: the route group (search) keeps it away from /flights/[id], because a loading.tsx fallback starts
// streaming and fixes the status at 200, so notFound() there could no longer answer 404 (Next.js 16 docs,
// loading.js "Status codes"; team leader 1 Dec).
import { SearchLoading } from "@/components/app/search-loading";

export default function Loading() {
  return <SearchLoading />;
}
