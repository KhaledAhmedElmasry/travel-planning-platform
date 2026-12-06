// P-44 server page (HTL-04, HTL-05, HTL-06). The session, the backend call and the shell are faked; an async
// component in the returned tree, if any, is found and awaited here.
import { cleanup, render, screen } from "@testing-library/react";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
const hotelIsActive = vi.hoisted(() => vi.fn<(hotelId: string) => Promise<boolean>>(async () => true));
vi.mock("@/lib/server/hotel-status", () => ({ hotelIsActive }));
vi.mock("@/components/layout/dashboard-shell", () => ({
  DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

import Page from "./page";

afterEach(() => {
  cleanup();
  backendJson.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
  hotelIsActive.mockClear();
});

const MODERATOR = { id: "m1", name: "Hotel Mod", email: "m@x.io", role: "hotel_moderator", hotelId: "h1", mustChangePassword: false };
const room = (id: string, roomNumber: string) => ({
  id,
  roomNumber,
  type: "Deluxe double",
  active: true,
  availableRanges: [{ from: "2027-03-01", to: "2027-03-10" }],
  blockedRanges: [],
});

type AsyncComponent = (props: Record<string, unknown>) => Promise<ReactElement>;

function findAsyncChild(node: ReactNode): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findAsyncChild(child);
      if (found) return found;
    }
    return undefined;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  if (typeof node.type === "function" && node.type.constructor.name === "AsyncFunction") return node;
  return findAsyncChild(node.props.children as ReactNode);
}

async function renderRoom(roomId: string) {
  requireUser.mockResolvedValue(MODERATOR);
  getUnreadCount.mockResolvedValue(0);
  const tree = await Page({ params: Promise.resolve({ roomId }) });
  const child = findAsyncChild(tree);
  render(child ? await (child.type as AsyncComponent)(child.props) : tree);
}

// source: Excel HTL-04 actor "Hotel Moderator"
test("only hotel moderators open the page", async () => {
  backendJson.mockResolvedValue({ items: [room("r1", "101")], totalPages: 1 });
  await renderRoom("r1");
  expect(requireUser).toHaveBeenCalledWith(["hotel_moderator"]);
});

// source: PDF section 3 "Hotel Moderator: manages exactly one assigned hotel, including its ... rooms, availability"; Excel HTL-04
test("shows the ranges of the chosen room, also when it is on the second page of the hotel's rooms", async () => {
  backendJson.mockImplementation(async (url: string) =>
    url === "/api/hotels/h1/rooms?page=2"
      ? { items: [room("r11", "111")], totalPages: 2 }
      : { items: [room("r1", "101")], totalPages: 2 },
  );
  await renderRoom("r11");
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Room 111");
  expect(screen.getByRole("listitem").textContent).toContain("Mon, 1 Mar 2027 – Wed, 10 Mar 2027 · 10 nights");
});

// source: PDF section 3 "manages exactly one assigned hotel": a room of another hotel is not in this hotel's list
test("a room that is not in the moderator's hotel shows the not-found page", async () => {
  backendJson.mockResolvedValue({ items: [room("r1", "101")], totalPages: 1 });
  await expect(renderRoom("other")).rejects.toThrow("NOT_FOUND");
});

// source: Excel ACC-11 - unknown resources are rejected with 404; Khaled decision 1 Dec 2026: a real HTTP 404, so the
// page itself calls notFound() before any Suspense boundary (Next.js 16 docs, streaming guide "The HTTP contract")
test.each(["665f1c2a9b1e8a00123400a1", "not-a-room"])("an unknown or malformed room id (%s) makes the page itself call notFound()", async (roomId) => {
  requireUser.mockResolvedValue(MODERATOR);
  getUnreadCount.mockResolvedValue(0);
  backendJson.mockResolvedValue({ items: [room("r1", "101")], totalPages: 1 });
  await expect(Page({ params: Promise.resolve({ roomId }) })).rejects.toThrow("NOT_FOUND");
});

// source: Excel ACC-15 "deactivate ... a hotel"; Q0 "free choice, but consistent" (01-questions Q0): every /hotel/* page
// shows the same deactivated state as P-41/P-42/P-48 (F-fe-hotel-dashboard-6)
test("a deactivated hotel shows the deactivated message instead of the room's dates", async () => {
  hotelIsActive.mockResolvedValueOnce(false);
  backendJson.mockResolvedValue({ items: [room("r1", "101")], totalPages: 1 });
  await renderRoom("r1");
  expect(hotelIsActive.mock.calls).toEqual([["h1"]]);
  expect(screen.queryByRole("heading", { level: 2, name: "Your hotel is deactivated" })).not.toBeNull();
  expect(screen.queryByRole("heading", { name: "Bookable dates" })).toBeNull();
});

// source: Excel ACC-15 "deactivate ... a hotel"; Khaled 4 Dec 2026 "Block all pages, but keep reservations" (#469): the
// backend now answers 403 on GET /api/hotels/{id}/rooms for a deactivated hotel, which backendJson turns into null. The
// page must still show the deactivated state of every /hotel/* page (Q0 consistency), not the not-found page. The room
// number is refused too, so the header uses the page's own title "Room availability" (its metadata title; Q0).
test("a deactivated hotel whose rooms are refused (403) still shows the deactivated message, not the not-found page", async () => {
  hotelIsActive.mockResolvedValueOnce(false);
  backendJson.mockResolvedValue(null);
  await expect(renderRoom("r1")).resolves.toBeUndefined();
  expect(screen.queryByRole("heading", { level: 2, name: "Your hotel is deactivated" })).not.toBeNull();
  expect(screen.queryByRole("heading", { level: 1, name: "Room availability" })).not.toBeNull();
  expect(screen.queryByRole("heading", { name: "Bookable dates" })).toBeNull();
});
