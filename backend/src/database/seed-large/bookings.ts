import { Types } from 'mongoose';
import {
  BookingStatus,
  BookingType,
  CabinClass,
  PassengerType,
} from '../../common/enums';
import { pickRefundTier } from '../../common/utils';
import { FlightStatus } from '../../flights/schemas/flight.schema';
import { calculatePassengerPricing } from '../../flights/utils/passenger-pricing';
import {
  dateOnly,
  daysBetween,
  stayNights,
} from '../../hotel-bookings/stay-dates';
import { RoomNightStatus } from '../../hotel-bookings/schemas/room-night.schema';
import {
  RefundReason,
  RefundStatus,
} from '../../payments/schemas/refund.schema';
import { PaymentStatus } from '../../payments/schemas/payment.schema';
import { FlightRef } from './flights';
import { HotelRef, RoomRef } from './hotels';
import { Rng, seedId } from './rng';
import {
  FIRST_NAMES,
  LAST_NAMES,
  REVIEW_TEXTS_BAD,
  REVIEW_TEXTS_GOOD,
  REVIEW_TEXTS_MIXED,
} from './text';
import {
  DAY_MS,
  Doc,
  HOUR_MS,
  MINUTE_MS,
  SliceContext,
  Tier,
  UserRef,
  addDays,
} from './types';

// Flight and hotel bookings of one slice, with their payments, refunds, room nights, seat counters,
// reviews and the notification events they cause. Statuses follow GEN-11:
//   confirmed (paid, upcoming), completed (paid, in the past), cancelled (paid, then refunded by the
//   cancellation tiers the user accepted, PAY-03), expired (hold ran out, never paid).
// pending_payment is not seeded: it would expire on its own within minutes.
// The stripe ids are fake (pi_seed..., re_seed...): a seeded confirmed booking cannot be refunded by
// Stripe, everything else (lists, tickets, reviews, admin views) works as with real data.

export interface Notice {
  userId: Types.ObjectId;
  kind: 'confirmed' | 'cancelled' | 'refunded' | 'completed' | 'reminder';
  at: Date;
  link: string;
}

export interface BookingsResult {
  flightBookings: Doc[];
  hotelBookings: Doc[];
  roomNights: Doc[];
  payments: Doc[];
  refunds: Doc[];
  reviews: ReviewRef[];
  notices: Notice[];
}

export interface ReviewRef {
  doc: Doc;
  hotelId: Types.ObjectId;
}

// Same alphabet as payments/booking-reference.ts, but drawn from the seeded generator.
const REFERENCE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function reference(rng: Rng, used: Set<string>): string {
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 6; i++) code += rng.pick([...REFERENCE_ALPHABET]);
  } while (used.has(code));
  used.add(code);
  return code;
}

// A date a given number of days (and some hours) before `today`, never after it.
function before(today: Date, days: number, rng: Rng): Date {
  return new Date(today.getTime() - days * DAY_MS - rng.int(1, 20) * HOUR_MS);
}

function fakeName(rng: Rng): string {
  return `${rng.pick(FIRST_NAMES)} ${rng.pick(LAST_NAMES)}`;
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function paymentFor(
  type: BookingType,
  bookingId: Types.ObjectId,
  user: UserRef,
  amount: number,
  currency: string,
  at: Date,
): Doc {
  const id = seedId(`payment:${bookingId.toHexString()}`);
  return {
    _id: id,
    bookingType: type,
    bookingId,
    userId: user.id,
    stripePaymentIntentId: `pi_seed${id.toHexString()}`,
    amount,
    currency,
    status: PaymentStatus.Succeeded,
    createdAt: at,
    updatedAt: at,
    __v: 0,
  };
}

function refundFor(
  rng: Rng,
  type: BookingType,
  booking: { id: Types.ObjectId; user: UserRef },
  payment: Doc,
  total: number,
  tiers: Tier[],
  daysBeforeStart: number,
  currency: string,
  at: Date,
): {
  refund: Doc | null;
  status: RefundStatus | null;
  pending: Record<string, unknown> | null;
} {
  const tier = pickRefundTier(tiers, daysBeforeStart);
  const amount = Math.round((total * tier.refundPercentage) / 100);
  if (amount < 1) return { refund: null, status: null, pending: null };
  const status = rng.chance(0.92)
    ? RefundStatus.Refunded
    : RefundStatus.Pending;
  const id = seedId(`refund:${booking.id.toHexString()}`);
  const done = new Date(at.getTime() + rng.int(2, 30) * MINUTE_MS);
  return {
    status,
    pending:
      status === RefundStatus.Pending
        ? {
            refundPercentage: tier.refundPercentage,
            tierDaysBefore: tier.tierDaysBefore,
            reason: RefundReason.UserCancellation,
          }
        : null,
    refund: {
      _id: id,
      bookingType: type,
      bookingId: booking.id,
      userId: booking.user.id,
      paymentId: payment._id,
      amount,
      currency,
      refundPercentage: tier.refundPercentage,
      tierDaysBefore: tier.tierDaysBefore,
      reason: RefundReason.UserCancellation,
      ...(status === RefundStatus.Refunded
        ? { stripeRefundId: `re_seed${id.toHexString()}` }
        : {}),
      status,
      notified: [],
      createdAt: at,
      updatedAt: status === RefundStatus.Refunded ? done : at,
      __v: 0,
    },
  };
}

// ----------------------------------------------------------------------------- hotel bookings

function roomIsFree(
  room: RoomRef,
  taken: Map<string, Set<number>>,
  nights: Date[],
): boolean {
  if (!room.active) return false;
  const set = taken.get(room.id.toHexString());
  return nights.every(
    (night) =>
      !set?.has(night.getTime()) &&
      !room.blocked.some(
        (b) =>
          night.getTime() >= b.from.getTime() &&
          night.getTime() <= b.to.getTime(),
      ),
  );
}

function hotelBookings(
  ctx: SliceContext,
  hotelRefs: HotelRef[],
  out: BookingsResult,
  usedReferences: Set<string>,
): void {
  const { slice, sizes, owners, today, currency } = ctx;
  const hotels = hotelRefs.filter(
    (h) => h.doc.active === true && h.rooms.some((r) => r.active),
  );
  if (hotels.length === 0 || owners.users.length === 0) return;
  const taken = new Map<string, Set<number>>();
  const reviewed = new Map<string, number[]>();

  for (let i = 0; i < sizes.hotelBookings; i++) {
    const rng = new Rng(`hbooking:${slice}:${i}`);
    const user = rng.pick(owners.users);
    const hotel = rng.pick(hotels);
    const activeRooms = hotel.rooms.filter((r) => r.active);
    const chosen = rng.sample(activeRooms, rng.chance(0.3) ? 2 : 1);
    let status = rng.weighted([
      [BookingStatus.Completed, 30],
      [BookingStatus.Confirmed, 38],
      [BookingStatus.Cancelled, 17],
      [BookingStatus.Expired, 15],
    ] as const);

    const nightsCount = rng.int(1, 7);
    let checkIn = dateOnly(isoDate(addDays(today, rng.int(5, 150))));
    if (status === BookingStatus.Completed) {
      // The stay ended at least 2 days ago.
      const start = -rng.int(2 + nightsCount, 120);
      checkIn = dateOnly(isoDate(addDays(today, start)));
    } else if (
      status === BookingStatus.Cancelled ||
      status === BookingStatus.Expired
    ) {
      checkIn = dateOnly(isoDate(addDays(today, rng.int(5, 120))));
    }
    let nights = stayNights(
      checkIn,
      new Date(checkIn.getTime() + nightsCount * DAY_MS),
    );

    if (
      status === BookingStatus.Confirmed ||
      status === BookingStatus.Completed
    ) {
      // Find free nights for every room (the unique room-night index forbids double booking).
      let attempts = 0;
      while (
        !chosen.every((r) => roomIsFree(r, taken, nights)) &&
        attempts < 8
      ) {
        attempts++;
        const shift =
          status === BookingStatus.Completed
            ? -rng.int(2 + nightsCount, 120)
            : rng.int(5, 150);
        checkIn = dateOnly(isoDate(addDays(today, shift)));
        nights = stayNights(
          checkIn,
          new Date(checkIn.getTime() + nightsCount * DAY_MS),
        );
      }
      if (!chosen.every((r) => roomIsFree(r, taken, nights)))
        status = BookingStatus.Expired;
    }
    const checkOut = new Date(checkIn.getTime() + nightsCount * DAY_MS);

    const rooms = chosen.map((room) => {
      const adults = rng.int(1, room.maxOccupancy);
      const childrenAges =
        room.maxOccupancy - adults > 0 && rng.chance(0.25)
          ? [rng.int(0, 17)]
          : [];
      return {
        roomId: room.id,
        roomNumber: room.roomNumber,
        type: room.type,
        beds: room.beds,
        maxOccupancy: room.maxOccupancy,
        adults,
        childrenAges,
        pricePerNight: room.pricePerNight,
        subtotal: nightsCount * room.pricePerNight,
      };
    });
    const total = rooms.reduce((sum, r) => sum + r.subtotal, 0);
    const id = seedId(`hbooking:${slice}:${i}`);

    const createdAt =
      status === BookingStatus.Completed
        ? new Date(checkIn.getTime() - rng.int(7, 60) * DAY_MS)
        : before(today, rng.int(2, 50), rng);
    const holdExpiresAt = new Date(createdAt.getTime() + 10 * MINUTE_MS);
    const paid = status !== BookingStatus.Expired;
    const confirmedAt = paid
      ? new Date(createdAt.getTime() + rng.int(2, 9) * MINUTE_MS)
      : null;

    let payment: Doc | null = null;
    let cancelledAt: Date | null = null;
    let completedAt: Date | null = null;
    let pendingRefund: Record<string, unknown> | null = null;
    if (paid) {
      payment = paymentFor(
        BookingType.Hotel,
        id,
        user,
        total,
        currency,
        confirmedAt!,
      );
      out.payments.push(payment);
    }
    if (status === BookingStatus.Completed) {
      completedAt = new Date(checkOut.getTime() + DAY_MS + 3 * HOUR_MS);
    }
    if (status === BookingStatus.Cancelled) {
      cancelledAt = new Date(
        Math.min(
          confirmedAt!.getTime() + rng.int(1, 72) * HOUR_MS,
          today.getTime() - HOUR_MS,
        ),
      );
      const refund = refundFor(
        rng,
        BookingType.Hotel,
        { id, user },
        payment!,
        total,
        hotel.cancellationTiers,
        daysBetween(
          new Date(
            Date.UTC(
              cancelledAt.getUTCFullYear(),
              cancelledAt.getUTCMonth(),
              cancelledAt.getUTCDate(),
            ),
          ),
          checkIn,
        ),
        currency,
        cancelledAt,
      );
      if (refund.refund) out.refunds.push(refund.refund);
      pendingRefund = refund.pending;
    }

    const doc: Doc = {
      _id: id,
      userId: user.id,
      hotelId: hotel.id,
      hotelName: hotel.name,
      checkIn,
      checkOut,
      nights: nightsCount,
      rooms,
      totalAmount: total,
      currency,
      status,
      holdExpiresAt,
      policiesAcceptedAt: createdAt,
      acceptedCancellationTiers: hotel.cancellationTiers,
      paymentId: payment ? payment._id : null,
      ...(paid ? { reference: reference(rng, usedReferences) } : {}),
      confirmedAt,
      expiredAt: status === BookingStatus.Expired ? holdExpiresAt : null,
      cancelledAt,
      completedAt,
      pendingRefund,
      createdAt,
      updatedAt: completedAt ?? cancelledAt ?? confirmedAt ?? holdExpiresAt,
      __v: 0,
    };
    out.hotelBookings.push(doc);
    const link = `/reservations/${id.toHexString()}`;

    if (
      status === BookingStatus.Confirmed ||
      status === BookingStatus.Completed
    ) {
      for (const room of chosen) {
        const set = taken.get(room.id.toHexString()) ?? new Set<number>();
        for (const night of nights) {
          set.add(night.getTime());
          out.roomNights.push({
            _id: seedId(`night:${room.id.toHexString()}:${night.getTime()}`),
            roomId: room.id,
            hotelId: hotel.id,
            night,
            bookingId: id,
            status: RoomNightStatus.Booked,
            expiresAt: null,
            createdAt: confirmedAt,
            updatedAt: confirmedAt,
            __v: 0,
          });
        }
        taken.set(room.id.toHexString(), set);
        room.doc.lastReservedAt = confirmedAt;
      }
    }
    if (paid)
      out.notices.push({
        userId: user.id,
        kind: 'confirmed',
        at: confirmedAt!,
        link,
      });
    if (status === BookingStatus.Cancelled)
      out.notices.push({
        userId: user.id,
        kind: 'cancelled',
        at: cancelledAt!,
        link,
      });
    if (status === BookingStatus.Completed) {
      out.notices.push({
        userId: user.id,
        kind: 'completed',
        at: completedAt!,
        link,
      });
      // HTL-23: a review only after a Completed stay, one per reservation.
      if (rng.chance(0.5)) {
        const rating = rng.weighted([
          [5, 40],
          [4, 30],
          [3, 15],
          [2, 10],
          [1, 5],
        ] as const);
        const text = rng.chance(0.8)
          ? rng.pick(
              rating >= 4
                ? REVIEW_TEXTS_GOOD
                : rating === 3
                  ? REVIEW_TEXTS_MIXED
                  : REVIEW_TEXTS_BAD,
            )
          : undefined;
        const at = new Date(completedAt!.getTime() + rng.int(1, 120) * HOUR_MS);
        const hidden = rng.chance(0.03);
        out.reviews.push({
          hotelId: hotel.id,
          doc: {
            _id: seedId(`review:${slice}:${i}`),
            reservation: id,
            user: user.id,
            hotel: hotel.id,
            rating,
            ...(text ? { text } : {}),
            hidden,
            createdAt: at,
            updatedAt: at,
            __v: 0,
          },
        });
        if (!hidden) {
          const list = reviewed.get(hotel.id.toHexString()) ?? [];
          list.push(rating);
          reviewed.set(hotel.id.toHexString(), list);
        }
      }
    }
  }

  // Keep the hotel's rating counters in step with its visible reviews (HTL-12, HTL-24).
  for (const hotel of hotels) {
    const ratings = reviewed.get(hotel.id.toHexString()) ?? [];
    if (ratings.length === 0) continue;
    hotel.doc.ratingCount = ratings.length;
    hotel.doc.averageRating =
      Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 100) /
      100;
  }
}

// ----------------------------------------------------------------------------- flight bookings

function cabinOf(flight: Doc, cabinClass: CabinClass) {
  return (flight.cabins as Array<Record<string, unknown>>).find(
    (c) => c.cabinClass === cabinClass,
  ) as
    | {
        total: number;
        booked: number;
        held: number;
        price: number;
        freeBags: number;
        maxBagWeightKg: number;
      }
    | undefined;
}

function birthDate(rng: Rng, type: PassengerType, flightAt: Date): string {
  const years =
    type === PassengerType.Adult
      ? rng.int(19, 70)
      : type === PassengerType.Child
        ? rng.int(2, 11)
        : 0;
  const date = new Date(
    flightAt.getTime() - years * 365.25 * DAY_MS - rng.int(1, 300) * DAY_MS,
  );
  return isoDate(date);
}

function flightBookings(
  ctx: SliceContext,
  flights: FlightRef[],
  out: BookingsResult,
  usedReferences: Set<string>,
): void {
  const { slice, sizes, owners, today, currency } = ctx;
  if (owners.users.length === 0 || flights.length === 0) return;
  const doneBy = new Date(today.getTime() - 3 * HOUR_MS);
  const future = flights.filter(
    (f) =>
      f.doc.status === FlightStatus.Scheduled &&
      (f.doc.departureAt as Date).getTime() > today.getTime() + DAY_MS,
  );
  const past = flights.filter(
    (f) =>
      f.doc.status === FlightStatus.Departed &&
      (f.doc.arrivalAt as Date).getTime() <= doneBy.getTime(),
  );
  const routeIndex = (pool: FlightRef[]) => {
    const index = new Map<string, FlightRef[]>();
    for (const f of pool) {
      const key = `${String(f.doc.departureAirport)}>${String(f.doc.arrivalAirport)}`;
      index.set(key, [...(index.get(key) ?? []), f]);
    }
    return index;
  };
  const futureRoutes = routeIndex(future);
  const pastRoutes = routeIndex(past);

  for (let i = 0; i < sizes.flightBookings; i++) {
    const rng = new Rng(`fbooking:${slice}:${i}`);
    const user = rng.pick(owners.users);
    let status = rng.weighted([
      [BookingStatus.Completed, 30],
      [BookingStatus.Confirmed, 40],
      [BookingStatus.Cancelled, 15],
      [BookingStatus.Expired, 15],
    ] as const);
    const pool = status === BookingStatus.Completed ? past : future;
    const routes =
      status === BookingStatus.Completed ? pastRoutes : futureRoutes;
    if (pool.length === 0) status = BookingStatus.Expired;
    const usePool = status === BookingStatus.Completed ? past : future;
    if (usePool.length === 0) continue;
    const outbound = rng.pick(usePool);

    // Passengers (FLT-12): at least one adult, infants not more than adults, infants take no seat.
    const adults = rng.weighted([
      [1, 45],
      [2, 35],
      [3, 20],
    ] as const);
    const children = rng.chance(0.3) ? rng.int(1, 2) : 0;
    const infants = rng.chance(0.1) ? 1 : 0;
    const seats = adults + children;

    // One cabin class with free seats on every segment.
    const classes = (
      outbound.doc.cabins as Array<{ cabinClass: CabinClass }>
    ).map((c) => c.cabinClass);
    let returning: FlightRef | undefined;
    if (rng.chance(0.35)) {
      const back = (
        routes.get(
          `${String(outbound.doc.arrivalAirport)}>${String(outbound.doc.departureAirport)}`,
        ) ?? []
      ).filter(
        (f) =>
          (f.doc.departureAt as Date).getTime() >
          (outbound.doc.arrivalAt as Date).getTime() + 2 * DAY_MS,
      );
      if (back.length > 0) returning = rng.pick(back);
    }
    const segmentsRefs = returning ? [outbound, returning] : [outbound];
    const wanted = rng.weighted([
      [CabinClass.Economy, 70],
      [CabinClass.PremiumEconomy, 12],
      [CabinClass.Business, 14],
      [CabinClass.First, 4],
    ] as const);
    const usable = [wanted, ...classes].filter((cls) =>
      segmentsRefs.every((f) => {
        const cabin = cabinOf(f.doc, cls);
        return (
          cabin !== undefined &&
          cabin.total - cabin.booked - cabin.held >= seats
        );
      }),
    );
    const cabinClass = usable[0];
    if (cabinClass === undefined) continue;

    const types: PassengerType[] = [
      ...Array<PassengerType>(adults).fill(PassengerType.Adult),
      ...Array<PassengerType>(children).fill(PassengerType.Child),
      ...Array<PassengerType>(infants).fill(PassengerType.Infant),
    ];
    const airline = outbound.airline;
    const passengers = types.map((type) => {
      const bagCount =
        type === PassengerType.Adult &&
        airline.extraBagPrice !== null &&
        rng.chance(0.2)
          ? rng.int(
              1,
              Math.max(1, Math.min(2, airline.maxExtraBagsPerPassenger)),
            )
          : 0;
      const bags =
        airline.extraBagPrice === null
          ? 0
          : Math.min(bagCount, airline.maxExtraBagsPerPassenger);
      const fare = segmentsRefs.reduce(
        (sum, f) =>
          sum +
          calculatePassengerPricing(cabinOf(f.doc, cabinClass)!.price, {
            adults: type === PassengerType.Adult ? 1 : 0,
            children: type === PassengerType.Child ? 1 : 0,
            infants: type === PassengerType.Infant ? 1 : 0,
            seatsRequired: type === PassengerType.Infant ? 0 : 1,
          }).totalPrice,
        0,
      );
      return {
        type,
        fullName: fakeName(rng),
        dateOfBirth: birthDate(rng, type, outbound.doc.departureAt as Date),
        passportNumber: `P${rng.int(1000000, 9999999)}`,
        extraBags: Array.from({ length: bags }, () => ({
          weightKg: cabinOf(outbound.doc, cabinClass)!.maxBagWeightKg,
        })),
        fare,
        baggageFee: segmentsRefs.length * bags * (airline.extraBagPrice ?? 0),
      };
    });
    const total = passengers.reduce((sum, p) => sum + p.fare + p.baggageFee, 0);
    const id = seedId(`fbooking:${slice}:${i}`);

    const firstDeparture = outbound.doc.departureAt as Date;
    const createdAt =
      status === BookingStatus.Completed
        ? new Date(firstDeparture.getTime() - rng.int(10, 60) * DAY_MS)
        : before(today, rng.int(2, 40), rng);
    const holdExpiresAt = new Date(createdAt.getTime() + 10 * MINUTE_MS);
    const paid = status !== BookingStatus.Expired;
    const confirmedAt = paid
      ? new Date(createdAt.getTime() + rng.int(2, 9) * MINUTE_MS)
      : null;
    const segments = segmentsRefs.map((f) => {
      const cabin = cabinOf(f.doc, cabinClass)!;
      return {
        flightId: f.doc._id,
        flightNumber: f.doc.flightNumber,
        airlineId: f.airline.id,
        airlineName: f.airline.name,
        cabinClass,
        departureAirport: {
          code: f.doc.departureAirport,
          timeZone: f.doc.departureTimeZone,
        },
        arrivalAirport: {
          code: f.doc.arrivalAirport,
          timeZone: f.doc.arrivalTimeZone,
        },
        departureAt: f.doc.departureAt,
        arrivalAt: f.doc.arrivalAt,
        fare: cabin.price,
        freeBags: cabin.freeBags,
        maxBagWeightKg: cabin.maxBagWeightKg,
      };
    });

    let payment: Doc | null = null;
    let cancelledAt: Date | null = null;
    let completedAt: Date | null = null;
    let pendingRefund: Record<string, unknown> | null = null;
    if (paid) {
      payment = paymentFor(
        BookingType.Flight,
        id,
        user,
        total,
        currency,
        confirmedAt!,
      );
      out.payments.push(payment);
    }
    if (status === BookingStatus.Completed) {
      completedAt = new Date(
        (
          segmentsRefs[segmentsRefs.length - 1].doc.arrivalAt as Date
        ).getTime() +
          2 * HOUR_MS,
      );
    }
    if (status === BookingStatus.Cancelled) {
      cancelledAt = new Date(
        Math.min(
          confirmedAt!.getTime() + rng.int(1, 72) * HOUR_MS,
          today.getTime() - HOUR_MS,
        ),
      );
      const refund = refundFor(
        rng,
        BookingType.Flight,
        { id, user },
        payment!,
        total,
        airline.cancellationTiers,
        Math.floor((firstDeparture.getTime() - cancelledAt.getTime()) / DAY_MS),
        currency,
        cancelledAt,
      );
      if (refund.refund) out.refunds.push(refund.refund);
      pendingRefund = refund.pending;
    }

    out.flightBookings.push({
      _id: id,
      userId: user.id,
      status,
      segments,
      passengers,
      seats,
      totalAmount: total,
      currency,
      holdExpiresAt,
      policiesAcceptedAt: createdAt,
      acceptedCancellationTiers: airline.cancellationTiers,
      paymentId: payment ? payment._id : null,
      ...(paid ? { reference: reference(rng, usedReferences) } : {}),
      confirmedAt,
      expiredAt: status === BookingStatus.Expired ? holdExpiresAt : null,
      cancelledAt,
      completedAt,
      pendingRefund,
      notified: [],
      changes: [],
      createdAt,
      updatedAt: completedAt ?? cancelledAt ?? confirmedAt ?? holdExpiresAt,
      __v: 0,
    });
    if (
      status === BookingStatus.Confirmed ||
      status === BookingStatus.Completed
    ) {
      for (const f of segmentsRefs) cabinOf(f.doc, cabinClass)!.booked += seats;
    }
    const link = `/bookings/${id.toHexString()}`;
    if (paid)
      out.notices.push({
        userId: user.id,
        kind: 'confirmed',
        at: confirmedAt!,
        link,
      });
    if (status === BookingStatus.Cancelled)
      out.notices.push({
        userId: user.id,
        kind: 'cancelled',
        at: cancelledAt!,
        link,
      });
    if (status === BookingStatus.Confirmed)
      out.notices.push({
        userId: user.id,
        kind: 'reminder',
        at: new Date(
          Math.min(
            firstDeparture.getTime() - 2 * DAY_MS,
            today.getTime() - HOUR_MS,
          ),
        ),
        link,
      });
  }
}

export function generateBookings(
  ctx: SliceContext,
  flights: FlightRef[],
  hotelRefs: HotelRef[],
): BookingsResult {
  const out: BookingsResult = {
    flightBookings: [],
    hotelBookings: [],
    roomNights: [],
    payments: [],
    refunds: [],
    reviews: [],
    notices: [],
  };
  const flightReferences = new Set<string>();
  const hotelReferences = new Set<string>();
  flightBookings(ctx, flights, out, flightReferences);
  hotelBookings(ctx, hotelRefs, out, hotelReferences);
  return out;
}
