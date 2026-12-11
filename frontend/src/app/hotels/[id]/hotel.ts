// P-18 Hotel details: reads GET /api/hotels/{id} for the page and its metadata (HTL-02).
import { backendFetch } from "@/lib/server/backend";

/** GET /api/hotels/{id} (openapi), without dates. */
export type HotelDetails = {
  id: string;
  name: string;
  address: string;
  cityId: string;
  countryCode: string;
  description: string;
  starRating: number;
  photos: { id: string; url: string }[];
  amenities: string[];
  checkInTime: string;
  checkOutTime: string;
  cancellationTiers: { daysBefore: number; refundPercentage: number }[];
  averageRating: number;
  ratingCount: number;
};

/**
 * The hotel, or null when there is none to show (the page then calls notFound()): 404 for an unknown hotel, and 400,
 * which this call (no dates) only gets for a malformed id (team leader 1 Dec). Anything else goes to the error page.
 */
export async function getHotel(id: string): Promise<HotelDetails | null> {
  const path = `/api/hotels/${encodeURIComponent(id)}`;
  const res = await backendFetch(path);
  if (res.status === 400 || res.status === 404) return null;
  if (!res.ok) throw new Error(`GET ${path} failed with ${res.status}`);
  return (await res.json()) as HotelDetails;
}
