// SERVER ONLY. GET /api/{flight|hotel}-bookings/{id} with the visitor's session, for P-16, P-17, P-21 and P-23.
import { backendFetch } from "./backend";

/**
 * The booking, or null when there is none to show (the page then calls notFound()): 401/403 as backendJson(),
 * 404 for an unknown booking or another user's (ACC-11), and 400, which this call (no query) only gets for a
 * malformed id. Anything else goes to the error page.
 */
export async function getBooking<T>(type: "flight" | "hotel", id: string): Promise<T | null> {
  const path = `/api/${type}-bookings/${encodeURIComponent(id)}`;
  const res = await backendFetch(path);
  if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404) return null;
  if (!res.ok) throw new Error(`GET ${path} failed with ${res.status}`);
  return (await res.json()) as T;
}
