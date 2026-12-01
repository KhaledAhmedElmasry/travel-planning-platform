// getHotel(): P-18 reads the hotel with GET /api/hotels/{id}; null makes the page call notFound().
// Faked: the network (fetch) and the request cookies; backendFetch() is the real one.
import { afterEach, expect, test, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ toString: () => "" }) }));
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

import { BACKEND_URL } from "@/lib/server/backend";
import { getHotel } from "./hotel";

afterEach(() => fetchMock.mockReset());

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// source: Excel HTL-02 - the details page shows the hotel profile; openapi GET /api/hotels/{id} 200
test("reads GET /api/hotels/{id} and returns the hotel", async () => {
  const hotel = { id: "665f1c2a9b1e8a00123400a1", name: "Nile View" };
  fetchMock.mockResolvedValue(json(200, hotel));

  expect(await getHotel("665f1c2a9b1e8a00123400a1")).toEqual(hotel);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe(`${BACKEND_URL}/api/hotels/665f1c2a9b1e8a00123400a1`);
});

// source: Excel HTL-02 - the id comes from the URL; it is sent as one path segment
test("encodes the id as one path segment", async () => {
  fetchMock.mockResolvedValue(json(404, { statusCode: 404, message: "Hotel not found." }));

  await getHotel("a/b?c");
  expect(fetchMock.mock.calls[0][0]).toBe(`${BACKEND_URL}/api/hotels/a%2Fb%3Fc`);
});

// source: Excel ACC-11 - unknown resources are rejected with 404; openapi GET /api/hotels/{id} 404 "Hotel not found"
test("answer 404: null (not found)", async () => {
  fetchMock.mockResolvedValue(json(404, { statusCode: 404, message: "Hotel not found." }));

  expect(await getHotel("665f1c2a9b1e8a00123400a1")).toBeNull();
});

// source: team leader 1 Dec - a malformed id (the backend answers 400 for it) shows the not-found page
test("answer 400 for a malformed id: null (not found)", async () => {
  fetchMock.mockResolvedValue(json(400, { statusCode: 400, message: "Validation failed (ObjectId is expected)" }));

  expect(await getHotel("not-a-hotel")).toBeNull();
});

// source: Excel GEN-16 - errors are understandable: any other failure goes to the error page (src/app/error.tsx)
test("answer 500: throws, so the error page is shown", async () => {
  fetchMock.mockResolvedValue(json(500, { statusCode: 500, message: "Internal server error" }));

  await expect(getHotel("665f1c2a9b1e8a00123400a1")).rejects.toThrow("GET /api/hotels/665f1c2a9b1e8a00123400a1 failed with 500");
});
