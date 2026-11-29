// The hotel moderator pages show this when the hotel is deactivated: GET /api/hotels/{id} and its reviews answer 404 (ACC-15).
import { EmptyState } from "@/components/app/empty-state";

export function HotelDeactivated() {
  return (
    <EmptyState
      title="Your hotel is deactivated"
      description="This page is not available while your hotel is deactivated. Contact an admin for help."
    />
  );
}
