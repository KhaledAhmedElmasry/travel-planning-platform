// SERVER ONLY. Whether the hotel moderator's hotel is active (ACC-15: an admin can deactivate a hotel).
// GET /api/hotels/{id} answers 404 for a deactivated hotel, so every /hotel/* page asks it and shows
// <HotelDeactivated /> when it is not active (F-fe-hotel-dashboard-6: one behavior on every hotel page).
import { backendJson } from "@/lib/server/backend";

export async function hotelIsActive(hotelId: string): Promise<boolean> {
  return (await backendJson<{ id: string }>(`/api/hotels/${encodeURIComponent(hotelId)}`)) !== null;
}
