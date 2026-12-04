// SERVER ONLY. Whether the airline moderator's airline is active (ACC-15: an admin can deactivate an airline).
// GET /api/airlines/{id} answers 404 for a deactivated airline, so the /airline/* pages ask it and show
// <AirlineDeactivated /> when it is not active; the bookings page P-39 keeps working with a notice
// (F-fe-airline-2; Khaled decision 2026-12-04 "Block all pages, but keep reservations").
import { backendJson } from "@/lib/server/backend";

export async function airlineIsActive(airlineId: string): Promise<boolean> {
  return (await backendJson<{ id: string }>(`/api/airlines/${encodeURIComponent(airlineId)}`)) !== null;
}
