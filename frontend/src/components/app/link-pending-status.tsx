"use client";

// <Link href="/hotels/1">Nile View Hotel <LinkPendingStatus label="Loading hotel..." /></Link>
// GEN-16 loading state for a link to a dynamic page without a loading.tsx (a detail page keeps a real 404):
// useLinkStatus is true from the click until the new page shows (Next.js 16 docs, useLinkStatus).
// It must sit inside the <Link>. The status element is always there, so screen readers announce the text.
import { useLinkStatus } from "next/link";

export function LinkPendingStatus({ label }: { label: string }) {
  const { pending } = useLinkStatus();
  return (
    <span role="status" className="ms-2 text-sm font-normal text-muted-foreground">
      {pending ? label : ""}
    </span>
  );
}
