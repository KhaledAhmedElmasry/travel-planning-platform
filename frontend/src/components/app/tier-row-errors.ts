// Errors of the TiersEditor rows (FLT-09 cancellation-policy-form.tsx, HTL-10 policies-form.tsx).
import type { Tier } from "@/components/app/tiers-editor";

/** After a change: every error stays with its own tier; a changed or removed tier loses its error. */
export function keepRowErrors(rows: Record<number, string>, before: Tier[], after: Tier[]) {
  const kept: Record<number, string> = {};
  for (const [row, message] of Object.entries(rows)) {
    const index = after.indexOf(before[Number(row)]);
    if (index >= 0) kept[index] = message;
  }
  return kept;
}
