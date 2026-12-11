// The airline moderator pages show this when the airline is deactivated: GET /api/airlines/{id} answers 404 (ACC-15).
import { EmptyState } from "@/components/app/empty-state";

export function AirlineDeactivated() {
  return (
    <EmptyState
      title="Your airline is deactivated"
      description="This page is not available while your airline is deactivated. Contact an admin for help."
    />
  );
}
