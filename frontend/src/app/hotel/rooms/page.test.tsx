// P-43 Rooms server page: the deactivated-hotel state (ACC-15, F-fe-hotel-dashboard-6). The session, the backend
// calls, the shell and the rooms table (RoomsManager, tested on its own) are faked.
import { cleanup, render, screen } from "@testing-library/react";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
const hotelIsActive = vi.hoisted(() => vi.fn<(hotelId: string) => Promise<boolean>>(async () => true));
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/lib/server/hotel-status", () => ({ hotelIsActive }));
vi.mock("@/components/layout/dashboard-shell", () => ({
  DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/app/hotel-dashboard/rooms-manager", () => ({
  RoomsManager: ({ rooms }: { rooms: { roomNumber: string }[] }) => (
    <ul aria-label="Rooms">
      {rooms.map((room) => (
        <li key={room.roomNumber}>{room.roomNumber}</li>
      ))}
    </ul>
  ),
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
const ROOMS = { items: [{ id: "r1", roomNumber: "101" }], page: 1, pageSize: 10, total: 1, totalPages: 1 };

type AsyncComponent = (props: Record<string, unknown>) => Promise<ReactElement>;

// The first element in the tree whose component is async (the rooms inside Suspense).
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

async function renderRooms() {
  requireUser.mockResolvedValue(MODERATOR);
  getUnreadCount.mockResolvedValue(0);
  backendJson.mockResolvedValue(ROOMS);
  const tree = await Page({ searchParams: Promise.resolve({}) });
  const list = findAsyncChild(tree);
  if (!list) throw new Error("rooms not found");
  render(await (list.type as AsyncComponent)(list.props));
}

// source: Excel HTL-03/HTL-05 (the moderator's rooms); an active hotel shows its rooms and no deactivated message
test("an active hotel shows its rooms", async () => {
  await renderRooms();
  expect(screen.getByRole("list", { name: "Rooms" }).textContent).toBe("101");
  expect(screen.queryByText("Your hotel is deactivated")).toBeNull();
});

// source: Excel ACC-15 "deactivate ... a hotel"; Q0 "free choice, but consistent" (01-questions Q0): every /hotel/* page
// shows the same deactivated state as P-41/P-42/P-48 (F-fe-hotel-dashboard-6)
test("a deactivated hotel shows the deactivated message instead of the rooms", async () => {
  hotelIsActive.mockResolvedValueOnce(false);
  await renderRooms();
  expect(hotelIsActive.mock.calls).toEqual([["h1"]]);
  expect(screen.queryByRole("heading", { level: 2, name: "Your hotel is deactivated" })).not.toBeNull();
  expect(screen.queryByRole("list", { name: "Rooms" })).toBeNull();
});
