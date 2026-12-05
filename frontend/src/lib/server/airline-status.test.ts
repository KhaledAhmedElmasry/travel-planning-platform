// airlineIsActive (ACC-15 deactivated airline; F-fe-airline-2). Only the backend call is faked.
import { afterEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson }));

import { airlineIsActive } from "./airline-status";

afterEach(() => backendJson.mockReset());

// source: Excel ACC-15 "deactivate and reactivate ... an airline"; Q0 (one behavior on every airline page): the airline's
// GET answers 404 (backendJson null) when it is deactivated (airlines.service.ts findPublic, read for HOW)
test("an airline whose GET answers 404 is not active", async () => {
  backendJson.mockResolvedValue(null);
  expect(await airlineIsActive("a1")).toBe(false);
  expect(backendJson.mock.calls).toEqual([["/api/airlines/a1"]]);
});

// source: Excel ACC-15 (reactivated / never deactivated airline)
test("an airline whose GET answers its profile is active, and the id is encoded in the path", async () => {
  backendJson.mockResolvedValue({ id: "a 1", name: "Nile Air" });
  expect(await airlineIsActive("a 1")).toBe(true);
  expect(backendJson.mock.calls).toEqual([["/api/airlines/a%201"]]);
});
