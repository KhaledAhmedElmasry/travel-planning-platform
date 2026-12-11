// P-44 Room availability: /hotel/rooms/[roomId]
// Part: T6 Hotel dashboard
// Requirements: HTL-04, HTL-05, HTL-06
// Endpoints: POST, PATCH /api/hotels/{id}/rooms/{roomId}/availability; GET /api/hotels/{id}/rooms
// Rendering: Dynamic SSR + Client Components. Source: .md section 9 "Admin / Moderator Dashboards"; Client Components for the interactive form, as section 9 says "where browser-side interactivity is required".
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-44). Use a shell and kit components (frontend/README.md).
// Built (27 Nov): the server page finds the room in GET /api/hotels/{id}/rooms (all pages; there is no single-room GET,
// spec section 8) and shows its bookable and blocked ranges; the Client Component AvailabilityRangesEditor adds, removes,
// blocks and unblocks dates. A room that is not in this hotel shows the not-found page with a real HTTP 404: the rooms
// are read before anything streams (Khaled decision 1 Dec 2026), so the page has no loading skeleton any more.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/app/page-header";
import { StatusBadge } from "@/components/app/status-badge";
import { HotelDeactivated } from "@/components/app/hotel-dashboard/hotel-deactivated";
import { AvailabilityRangesEditor, type RoomWithRanges } from "@/components/app/hotel-dashboard/availability-ranges-editor";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { allPages } from "@/lib/all-pages";
import { backendJson } from "@/lib/server/backend";
import { hotelIsActive } from "@/lib/server/hotel-status";
import { getUnreadCount, requireUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Room availability", robots: { index: false } };

type RoomPage = { items: RoomWithRanges[]; totalPages: number };

/** The room from the hotel's list (there is no single-room GET); undefined when it is not in this hotel. */
async function loadRoom(hotelId: string, roomId: string): Promise<RoomWithRanges | undefined> {
  const hotel = `/api/hotels/${encodeURIComponent(hotelId)}`;
  const rooms = await allPages((page) => backendJson<RoomPage>(`${hotel}/rooms?page=${page}`));
  return rooms.find((item) => item.id === roomId);
}

function RoomAvailability({ hotelId, room }: { hotelId: string; room: RoomWithRanges }) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title={`Room ${room.roomNumber}`}
        description={`${room.type}. Choose when guests can book this room and block nights you don't want to sell.`}
        back={{ href: "/hotel/rooms", label: "Rooms" }}
        actions={<StatusBadge kind="provider" status={room.active ? "active" : "inactive"} />}
      />
      <AvailabilityRangesEditor hotelId={hotelId} room={room} />
    </div>
  );
}

export default async function Page({ params }: { params: Promise<{ roomId: string }> }) {
  const user = await requireUser(["hotel_moderator"]);
  if (!user.hotelId) throw new Error("This moderator account has no hotel");
  const { roomId } = await params;
  // Before anything streams, so notFound() answers HTTP 404 (Next.js 16 docs, streaming guide "The HTTP contract").
  const [room, unread, active] = await Promise.all([
    loadRoom(user.hotelId, roomId),
    getUnreadCount(),
    hotelIsActive(user.hotelId),
  ]);
  // A deactivated hotel's rooms are refused (403 since #469), so the deactivated state is shown instead of a 404.
  if (active && !room) notFound();

  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      {active && room ? (
        // The key resets the editor when another room opens, as the Suspense key did.
        <RoomAvailability key={roomId} hotelId={user.hotelId} room={room} />
      ) : (
        <div className="grid gap-6">
          <PageHeader title="Room availability" back={{ href: "/hotel/rooms", label: "Rooms" }} />
          <HotelDeactivated />
        </div>
      )}
    </DashboardShell>
  );
}
