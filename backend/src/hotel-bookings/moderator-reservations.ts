// Area: Hotels & Rooms (hotel moderator's reservations)
// Requirements: HTL-22 + Q21 (export, cancel, edit) + Q24 (edit = guest name / contact only)

// One row of the CSV export of a hotel's reservations.
export interface ReservationExportRow {
  reference: string | null;
  guest: { name: string; email: string; phone: string | null };
  rooms: { roomNumber: string }[];
  checkIn: string;
  checkOut: string;
  status: string;
}

// Q24: the only reservation fields a hotel moderator may change.
export const GUEST_FIELDS = ['guestName', 'guestEmail', 'guestPhone'] as const;

const HEADER =
  'reference,guestName,guestEmail,guestPhone,rooms,checkIn,checkOut,status';

// Same quoting as the FLT-29 passenger CSV (flights.service.ts).
function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

// Q21 export: one line per reservation; rooms as "101; 102".
export function reservationsCsv(rows: ReservationExportRow[]): string {
  const lines = rows.map((row) =>
    [
      row.reference ?? '',
      row.guest.name,
      row.guest.email,
      row.guest.phone ?? '',
      row.rooms.map((room) => room.roomNumber).join('; '),
      row.checkIn,
      row.checkOut,
      row.status,
    ]
      .map(csvCell)
      .join(','),
  );
  return `${[HEADER, ...lines].join('\n')}\n`;
}

// Q24: the sent body fields that are not guest name / contact (the ValidationPipe would only
// strip them; the edit refuses them with 400 instead, so dates, rooms or status are never
// silently ignored).
export function disallowedGuestFields(body: unknown): string[] {
  if (typeof body !== 'object' || body === null) return [];
  return Object.keys(body).filter(
    (key) => !(GUEST_FIELDS as readonly string[]).includes(key),
  );
}
