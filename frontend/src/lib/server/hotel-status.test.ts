// hotelIsActive (ACC-15 deactivated hotel; F-fe-hotel-dashboard-6). Only the backend call is faked.
import { afterEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson }));

import { hotelIsActive } from "./hotel-status";

afterEach(() => backendJson.mockReset());

// source: Excel ACC-15 "deactivate and reactivate a hotel"; Q0 (one behavior on every hotel page): the hotel's GET
// answers 404 (backendJson null) when it is deactivated (hotels.service.ts getHotelDetails, read for HOW)
test("a hotel whose GET answers 404 is not active", async () => {
  backendJson.mockResolvedValue(null);
  expect(await hotelIsActive("h1")).toBe(false);
  expect(backendJson.mock.calls).toEqual([["/api/hotels/h1"]]);
});

// source: Excel ACC-15 (reactivated / never deactivated hotel)
test("a hotel whose GET answers its details is active, and the id is encoded in the path", async () => {
  backendJson.mockResolvedValue({ id: "h 1", name: "Nile View" });
  expect(await hotelIsActive("h 1")).toBe(true);
  expect(backendJson.mock.calls).toEqual([["/api/hotels/h%201"]]);
});
