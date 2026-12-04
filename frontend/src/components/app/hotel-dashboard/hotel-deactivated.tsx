// The hotel moderator pages show this when the hotel is deactivated (ACC-15): GET /api/hotels/{id} and its reviews
// answer 404. Every /hotel/* page shows it (F-fe-hotel-dashboard-6); pages without those calls ask hotelIsActive().
import { EmptyState } from "@/components/app/empty-state";

export function HotelDeactivated() {
  return (
    <EmptyState
      title="Your hotel is deactivated"
      description="This page is not available while your hotel is deactivated. Contact an admin for help."
    />
  );
}
