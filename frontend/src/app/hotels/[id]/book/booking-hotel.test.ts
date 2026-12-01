// getBookingHotel(): P-19 reads the hotel with its free rooms for the dates; null makes the page call notFound().
// Faked: the network (fetch) and the request cookies; backendFetch() and getHotel() are the real ones.
import { afterEach, expect, test, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ toString: () => "" }) }));
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

import { BACKEND_URL } from "@/lib/server/backend";
import { getBookingHotel } from "./booking-hotel";

afterEach(() => fetchMock.mockReset());

const ID = "665f1c2a9b1e8a00123400a1";
const DATES = new URLSearchParams({ checkIn: "2027-03-01", checkOut: "2027-03-03" });
const url = (path: string) => `${BACKEND_URL}${path}`;
function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
/** Answers the dated call with `dated` and the call without dates with `plain`. */
function backend(dated: Response, plain?: Response) {
  fetchMock.mockImplementation(async (input: string) => (input.includes("?") ? dated : plain ?? json(500, {})));
}

// source: Excel HTL-16 - the booking page shows the chosen rooms; openapi GET /api/hotels/{id} with checkIn and checkOut
test("reads GET /api/hotels/{id} with the dates and returns the hotel", async () => {
  const hotel = { id: ID, name: "Nile View", availableRooms: [] };
  backend(json(200, hotel));

  expect(await getBookingHotel(ID, DATES)).toEqual(hotel);
  expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([url(`/api/hotels/${ID}?checkIn=2027-03-01&checkOut=2027-03-03`)]);
});

// source: Excel ACC-11 - unknown resources are rejected with 404; openapi GET /api/hotels/{id} 404 "Hotel not found"
test("answer 404: null (not found), without a second call", async () => {
  backend(json(404, { statusCode: 404, message: "Hotel not found." }));

  expect(await getBookingHotel(ID, DATES)).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

// source: Excel ACC-11; Khaled decision 1 Dec 2026 - a malformed id shows the not-found page. With dates a 400 can also
// mean "Invalid dates" (openapi GET /api/hotels/{id} 400), so the hotel is asked again without dates (getHotel)
test("answer 400 for a malformed id: null (not found), checked by the call without dates", async () => {
  backend(
    json(400, { statusCode: 400, message: "Validation failed (ObjectId is expected)" }),
    json(400, { statusCode: 400, message: "Validation failed (ObjectId is expected)" }),
  );

  expect(await getBookingHotel("not-a-hotel", DATES)).toBeNull();
  expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([
    url("/api/hotels/not-a-hotel?checkIn=2027-03-01&checkOut=2027-03-03"),
    url("/api/hotels/not-a-hotel"),
  ]);
});

// source: openapi GET /api/hotels/{id} 400 "Invalid dates"; Excel GEN-16 - any other failure goes to the error page
// (src/app/error.tsx), as before
test("answer 400 for invalid dates of a real hotel: throws, so the error page is shown", async () => {
  backend(json(400, { statusCode: 400, message: "Invalid dates." }), json(200, { id: ID, name: "Nile View" }));

  await expect(getBookingHotel(ID, DATES)).rejects.toThrow(
    `GET /api/hotels/${ID}?checkIn=2027-03-01&checkOut=2027-03-03 failed with 400`,
  );
});

// source: Excel GEN-16 - errors are understandable: any other failure goes to the error page (src/app/error.tsx)
test("answer 500: throws, so the error page is shown", async () => {
  backend(json(500, { statusCode: 500, message: "Internal server error" }));

  await expect(getBookingHotel(ID, DATES)).rejects.toThrow(
    `GET /api/hotels/${ID}?checkIn=2027-03-01&checkOut=2027-03-03 failed with 500`,
  );
});

// source: lib/server/backend.ts backendJson() contract, which the page used before (401/403/404 -> null): auth
// behaviour is unchanged (Khaled decision 1 Dec 2026)
test.each([401, 403])("answer %i: null, as backendJson() gave, without a second call", async (status) => {
  backend(json(status, { statusCode: status }));

  expect(await getBookingHotel(ID, DATES)).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
