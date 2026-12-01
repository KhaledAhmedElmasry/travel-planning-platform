// WriteAboutTripLink
// Part: Lead (foundation)
// Requirements: BLG-13 (Bonus)
// Used by: P-24, P-26, P-28 (owner only)
// "Write about this trip" opens the post editor with this itinerary preselected
// (/my/posts/new?itineraryId=<id>, Khaled decision 1 Dec 2026).
// <WriteAboutTripLink itineraryId={it.id} size="sm" describedBy="itinerary-title-<id>" />
import Link from "next/link";
import { PenLineIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

export function WriteAboutTripLink({ itineraryId, size, describedBy }: {
  itineraryId: string;
  size?: "default" | "sm";
  /** id of the element naming the itinerary, when the same link text repeats on one page (cards). */
  describedBy?: string;
}) {
  return (
    <Button asChild variant="secondary" size={size}>
      <Link href={`/my/posts/new?${new URLSearchParams({ itineraryId })}`} aria-describedby={describedBy}>
        <PenLineIcon aria-hidden="true" />
        Write about this trip
      </Link>
    </Button>
  );
}
