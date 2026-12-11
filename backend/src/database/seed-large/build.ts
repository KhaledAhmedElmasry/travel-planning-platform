import { generateBookings } from './bookings';
import { generateCommunity } from './community';
import { generateFlights } from './flights';
import { generateHotels } from './hotels';
import { generateItineraries } from './itineraries';
import {
  Collections,
  LARGE_SIZES,
  Owners,
  ReferenceData,
  SliceContext,
  Sizes,
} from './types';

// Builds the documents of the large seed (no database). The volume is made of "slices": slice k is a
// complete, self-contained set (airlines, flights, hotels, rooms, bookings, blog ...) whose ids and
// content depend only on k. So `--scale n` = slices 0..n-1, and running again with a bigger scale only
// adds the new slices. Nothing in a slice points at another slice, so every counter stays correct.

export interface BuildOptions {
  ref: ReferenceData;
  owners: Owners;
  currency: string;
  today: Date;
  scale?: number;
  sizes?: Sizes;
}

export function buildSlice(
  slice: number,
  options: Omit<BuildOptions, 'scale'>,
): Collections {
  const ctx: SliceContext = {
    slice,
    sizes: options.sizes ?? LARGE_SIZES,
    ref: options.ref,
    owners: options.owners,
    today: options.today,
    currency: options.currency,
  };
  const { airlines, flights, flightRefs } = generateFlights(ctx);
  const { hotels, rooms, hotelRefs } = generateHotels(ctx);
  const bookings = generateBookings(ctx, flightRefs, hotelRefs);
  const itineraries = generateItineraries(ctx);
  const community = generateCommunity(
    ctx,
    itineraries,
    hotelRefs,
    bookings.reviews,
    bookings.notices,
  );
  return {
    airlines,
    flights,
    hotels,
    rooms,
    flightbookings: bookings.flightBookings,
    hotelbookings: bookings.hotelBookings,
    roomnights: bookings.roomNights,
    payments: bookings.payments,
    refunds: bookings.refunds,
    reviews: bookings.reviews.map((r) => r.doc),
    itineraries: itineraries.map((i) => i.doc),
    posts: community.posts,
    comments: community.comments,
    likes: community.likes,
    reports: community.reports,
    audit_logs: community.auditLogs,
    favourites: community.favourites,
    notifications: community.notifications,
  };
}

export function buildLargeSeed(options: BuildOptions): Collections {
  const scale = options.scale ?? 1;
  if (!Number.isInteger(scale) || scale < 1)
    throw new Error('scale must be a whole number of 1 or more.');
  const all: Collections = {};
  for (let slice = 0; slice < scale; slice++) {
    const part = buildSlice(slice, options);
    for (const [name, docs] of Object.entries(part)) {
      all[name] = (all[name] ?? []).concat(docs);
    }
  }
  return all;
}
