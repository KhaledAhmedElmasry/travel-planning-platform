// getBooking(): P-16, P-17, P-21 and P-23 read the booking with GET /api/{flight|hotel}-bookings/{id};
// null makes the page call notFound(). Faked: the network (fetch) and the request cookies; backendFetch() is the real one.
import { afterEach, expect, test, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ toString: () => "" }) }));
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

import { BACKEND_URL } from "@/lib/server/backend";
import { getBooking } from "./booking";

afterEach(() => fetchMock.mockReset());

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// source: Excel FLT-25 / HTL-20 - the user views the details of a booking; openapi GET /api/flight-bookings/{id} 200
test("reads GET /api/flight-bookings/{id} and returns the booking", async () => {
  const booking = { id: "665f1c2a9b1e8a00123400a1", status: "confirmed" };
  fetchMock.mockResolvedValue(json(200, booking));

  expect(await getBooking("flight", "665f1c2a9b1e8a00123400a1")).toEqual(booking);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe(`${BACKEND_URL}/api/flight-bookings/665f1c2a9b1e8a00123400a1`);
});

// source: Excel HTL-20 - the user views the details of a reservation; openapi GET /api/hotel-bookings/{id} 200
test("reads GET /api/hotel-bookings/{id} for a hotel reservation, with the id as one path segment", async () => {
  fetchMock.mockResolvedValue(json(200, { id: "x" }));

  await getBooking("hotel", "a/b?c");
  expect(fetchMock.mock.calls[0][0]).toBe(`${BACKEND_URL}/api/hotel-bookings/a%2Fb%3Fc`);
});

// source: Excel ACC-11 - another user's booking or an unknown one is rejected with 404 (openapi 404)
test("answer 404: null (not found)", async () => {
  fetchMock.mockResolvedValue(json(404, { statusCode: 404, message: "Booking not found, or it belongs to another user." }));

  expect(await getBooking("flight", "665f1c2a9b1e8a00123400a1")).toBeNull();
});

// source: not in source (Q0) - a malformed id answers 400 on every id route (openapi Id parameter), and the
// detail pages show the not-found page for it, as P-13, P-18 and P-25 do (team leader 1 Dec)
test("answer 400 for a malformed id: null (not found)", async () => {
  fetchMock.mockResolvedValue(
    json(400, { statusCode: 400, message: "Invalid ObjectId: 'not-an-id' is not a valid MongoDB ObjectId" }),
  );

  await expect(getBooking("hotel", "not-an-id")).resolves.toBeNull();
});

// source: Excel ACC-11 / openapi 401 and 403 - not logged in or not a registered user: null, as backendJson() does
test.each([401, 403])("answer %i: null", async (status) => {
  fetchMock.mockResolvedValue(json(status, { statusCode: status, message: "No" }));

  expect(await getBooking("flight", "665f1c2a9b1e8a00123400a1")).toBeNull();
});

// source: Excel GEN-16 - errors are understandable: any other failure goes to the error page (src/app/error.tsx)
test("answer 500: throws, so the error page is shown", async () => {
  fetchMock.mockResolvedValue(json(500, { statusCode: 500, message: "Internal server error" }));

  await expect(getBooking("flight", "665f1c2a9b1e8a00123400a1")).rejects.toThrow(
    "GET /api/flight-bookings/665f1c2a9b1e8a00123400a1 failed with 500",
  );
});
