import { Types } from 'mongoose';
import { Rng, seedId } from './rng';
import {
  CITY_LANDMARKS,
  GENERIC_LANDMARKS,
  HOTEL_ADJECTIVES,
  HOTEL_AMENITIES,
  HOTEL_DESCRIPTION_BODIES,
  HOTEL_DESCRIPTION_OPENERS,
  HOTEL_TYPES,
  ROOM_TYPES,
  STREETS,
} from './text';
import { Doc, SliceContext, Tier, addDays } from './types';

// Hotels and rooms of one slice (HTL-01..HTL-06, HTL-09, HTL-10). Rooms are bookable from 150 days
// ago (so completed stays have valid nights) to 365 days ahead; room-night documents are made by the
// bookings generator. Hotels have no photos (nothing is uploaded by the seed).

export interface RoomRef {
  doc: Doc;
  id: Types.ObjectId;
  roomNumber: string;
  type: string;
  beds: number;
  maxOccupancy: number;
  pricePerNight: number;
  active: boolean;
  blocked: Array<{ from: Date; to: Date }>;
}

export interface HotelRef {
  doc: Doc;
  id: Types.ObjectId;
  name: string;
  cancellationTiers: Tier[];
  rooms: RoomRef[];
}

export interface HotelsResult {
  hotels: Doc[];
  rooms: Doc[];
  // Only the hotels created by the seed: they get bookings and reviews, so their rating counters
  // stay consistent. Hotels of existing moderator accounts only receive rooms.
  hotelRefs: HotelRef[];
}

const TIER_SETS: Tier[][] = [
  [
    { daysBefore: 14, refundPercentage: 100 },
    { daysBefore: 7, refundPercentage: 50 },
    { daysBefore: 2, refundPercentage: 25 },
  ],
  [
    { daysBefore: 7, refundPercentage: 100 },
    { daysBefore: 3, refundPercentage: 50 },
  ],
  [
    { daysBefore: 21, refundPercentage: 100 },
    { daysBefore: 7, refundPercentage: 70 },
    { daysBefore: 1, refundPercentage: 20 },
  ],
  [{ daysBefore: 2, refundPercentage: 90 }],
];
const CHECK_IN_OUT: Array<[string, string]> = [
  ['14:00', '11:00'],
  ['15:00', '12:00'],
  ['13:00', '10:00'],
  ['16:00', '11:30'],
];

function makeRooms(
  hotelId: Types.ObjectId,
  hotelKey: string,
  count: number,
  starRating: number,
  slice: number,
  today: Date,
  rng: Rng,
): RoomRef[] {
  const rooms: RoomRef[] = [];
  const from = addDays(today, -150);
  const to = addDays(today, 365);
  for (let j = 0; j < count; j++) {
    const t = rng.pick(ROOM_TYPES);
    const price =
      Math.round(
        ((3500 + starRating * 3000) * t.factor + rng.int(0, 1500)) / 100,
      ) * 100;
    const active = rng.chance(0.97);
    const blocked: Array<{ from: Date; to: Date }> = [];
    if (rng.chance(0.05)) {
      const start = addDays(today, rng.int(10, 100));
      blocked.push({ from: start, to: addDays(start, rng.int(2, 7)) });
    }
    // L<slice+1><nn>: unique inside the hotel and never equal to a number typed by hand.
    const roomNumber = `L${slice + 1}${String(j + 1).padStart(2, '0')}`;
    const id = seedId(`room:${hotelKey}:${j}`);
    const at = addDays(today, -rng.int(10, 120));
    rooms.push({
      id,
      roomNumber,
      type: t.type,
      beds: t.beds,
      maxOccupancy: t.maxOccupancy,
      pricePerNight: price,
      active,
      blocked,
      doc: {
        _id: id,
        hotelId,
        roomNumber,
        type: t.type,
        beds: t.beds,
        maxOccupancy: t.maxOccupancy,
        pricePerNight: price,
        active,
        availableRanges: [{ from, to }],
        blockedRanges: blocked,
        lastReservedAt: null,
        createdAt: at,
        updatedAt: at,
        __v: 0,
      },
    });
  }
  return rooms;
}

export function generateHotels(ctx: SliceContext): HotelsResult {
  const { slice, sizes, ref, owners, today } = ctx;
  const rng = new Rng(`hotels:${slice}`);
  const hotels: Doc[] = [];
  const rooms: Doc[] = [];
  const hotelRefs: HotelRef[] = [];
  if (ref.cities.length === 0) return { hotels, rooms, hotelRefs };

  const usedNames = new Set<string>();
  const baseRooms = Math.floor(sizes.rooms / Math.max(sizes.hotels, 1));
  const extraRooms = sizes.rooms - baseRooms * sizes.hotels;

  for (let i = 0; i < sizes.hotels; i++) {
    const city = ref.cities[i % ref.cities.length];
    const landmarks = CITY_LANDMARKS[city.cityId] ?? GENERIC_LANDMARKS;
    let name = '';
    for (let attempt = 0; attempt < 20; attempt++) {
      name = `${rng.pick(HOTEL_ADJECTIVES)} ${rng.pick(landmarks)} ${rng.pick(HOTEL_TYPES)}`;
      if (!usedNames.has(`${city.cityId}:${name}`)) break;
    }
    // Still taken after 20 tries (small word lists): add the position so every name is unique.
    if (usedNames.has(`${city.cityId}:${name}`)) name = `${name} ${i + 1}`;
    usedNames.add(`${city.cityId}:${name}`);
    const starRating = rng.weighted([
      [2, 10],
      [3, 30],
      [4, 40],
      [5, 20],
    ] as const);
    const amenityCount = Math.min(HOTEL_AMENITIES.length, 3 + starRating * 2);
    const [checkInTime, checkOutTime] = rng.pick(CHECK_IN_OUT);
    const id = seedId(`hotel:${slice}:${i}`);
    const at = addDays(today, -rng.int(30, 300));
    const tiers = rng.pick(TIER_SETS);
    const doc: Doc = {
      _id: id,
      name,
      address: `${rng.int(1, 240)} ${rng.pick(STREETS)}, ${city.name}`,
      cityId: city.cityId,
      countryCode: city.countryCode,
      description: `${rng.pick(HOTEL_DESCRIPTION_OPENERS)} ${city.name}. ${rng.pick(HOTEL_DESCRIPTION_BODIES)} ${rng.pick(HOTEL_DESCRIPTION_BODIES)}`,
      starRating,
      amenities: rng.sample(HOTEL_AMENITIES, amenityCount),
      photos: [],
      checkInTime,
      checkOutTime,
      cancellationTiers: tiers,
      active: rng.chance(0.97),
      averageRating: 0,
      ratingCount: 0,
      createdAt: at,
      updatedAt: at,
      __v: 0,
    };
    const roomRefs = makeRooms(
      id,
      `${slice}:${i}`,
      baseRooms + (i < extraRooms ? 1 : 0),
      starRating,
      slice,
      today,
      rng,
    );
    hotels.push(doc);
    rooms.push(...roomRefs.map((r) => r.doc));
    hotelRefs.push({
      doc,
      id,
      name,
      cancellationTiers: tiers,
      rooms: roomRefs,
    });
  }

  // Hotels of existing moderator accounts only receive rooms.
  const seenHotels = new Set<string>();
  for (const { hotel } of owners.hotelModerators) {
    const key = hotel.id.toHexString();
    if (seenHotels.has(key)) continue;
    seenHotels.add(key);
    const roomRefs = makeRooms(
      hotel.id,
      `existing:${key}:${slice}`,
      sizes.roomsPerExistingHotel,
      3,
      slice,
      today,
      rng,
    );
    rooms.push(...roomRefs.map((r) => r.doc));
  }
  return { hotels, rooms, hotelRefs };
}
