// P-19 Book a hotel: reads GET /api/hotels/{id}?checkIn&checkOut for the summary before the hold (HTL-16).
import type { BookingHotel } from "@/components/app/hotels/hotel-booking-summary";
import { backendFetch } from "@/lib/server/backend";
import { getHotel } from "../hotel";

/**
 * The hotel with its free rooms, or null when there is none to show (the page then calls notFound()): 401, 403 and
 * 404 as backendJson(), and a 400 that comes from a malformed id. With dates a 400 can also mean "Invalid dates"
 * (openapi), so the hotel is asked again without dates (getHotel(): null only for 400/404 there); a real hotel with
 * bad dates still goes to the error page (Khaled decision 1 Dec 2026).
 */
export async function getBookingHotel(id: string, dates: URLSearchParams): Promise<BookingHotel | null> {
  const path = `/api/hotels/${encodeURIComponent(id)}?${dates}`;
  const res = await backendFetch(path);
  if (res.status === 401 || res.status === 403 || res.status === 404) return null;
  if (res.status === 400 && !(await getHotel(id))) return null;
  if (!res.ok) throw new Error(`GET ${path} failed with ${res.status}`);
  return (await res.json()) as BookingHotel;
}
