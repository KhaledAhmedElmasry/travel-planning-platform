import { readFileSync } from 'fs';
import { join } from 'path';
import { Types, model } from 'mongoose';
import { AirlineSchema } from '../../airlines/schemas/airline.schema';
import { CommentSchema } from '../../blog/schemas/comment.schema';
import { LikeSchema } from '../../blog/schemas/like.schema';
import { PostSchema } from '../../blog/schemas/post.schema';
import { AuditLogSchema } from '../../audit/schemas/audit-log.schema';
import { FavouriteSchema } from '../../favourites/schemas/favourite.schema';
import { FlightBookingSchema } from '../../flight-bookings/schemas/flight-booking.schema';
import { FlightSchema } from '../../flights/schemas/flight.schema';
import { HotelBookingSchema } from '../../hotel-bookings/schemas/hotel-booking.schema';
import { RoomNightSchema } from '../../hotel-bookings/schemas/room-night.schema';
import { HotelSchema } from '../../hotels/schemas/hotel.schema';
import { RoomSchema } from '../../hotels/schemas/room.schema';
import { ItinerarySchema } from '../../itineraries/schemas/itinerary.schema';
import { NotificationSchema } from '../../notifications/schemas/notification.schema';
import { PaymentSchema } from '../../payments/schemas/payment.schema';
import { RefundSchema } from '../../payments/schemas/refund.schema';
import { ReportSchema } from '../../reports/schemas/report.schema';
import { ReviewSchema } from '../../reviews/schemas/review.schema';
import { databaseNameOf, parseArgs } from './args';
import { buildLargeSeed } from './build';
import { insertMissing, TargetCollection } from './load';
import { Rng, SEED_ID_PREFIX, mulberry32, seedId } from './rng';
import {
  Doc,
  LARGE_SIZES,
  Owners,
  ReferenceData,
  Sizes,
  UserRef,
} from './types';

const DATA_DIR = join(__dirname, '..', 'seed-data');
function csv(file: string): Array<Record<string, string>> {
  const [head, ...lines] = readFileSync(join(DATA_DIR, file), 'utf-8')
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '');
  const keys = head.split(',');
  return lines.map((l) => {
    const cells = l.split(',');
    return Object.fromEntries(keys.map((k, i) => [k, cells[i]]));
  });
}
const REF: ReferenceData = {
  cities: csv('cities.csv').map((r) => ({
    cityId: r.city_id,
    name: r.name,
    countryCode: r.country_code,
  })),
  airports: csv('airports.csv').map((r) => ({
    iataCode: r.iata_code,
    cityId: r.city_id,
    countryCode: r.country_code,
    timeZone: r.time_zone,
  })),
  attractions: csv('attractions.csv').map((r) => ({
    attractionId: r.attraction_id,
    name: r.name,
    cityId: r.city_id,
  })),
  countryCurrency: Object.fromEntries(
    csv('countries.csv').map((r) => [r.code, r.currency]),
  ),
};

// Accounts are fixtures here: the seed only reads them.
function fakeUser(n: number, label: string): UserRef {
  return {
    id: new Types.ObjectId(n.toString(16).padStart(24, 'a')),
    name: `${label} ${n}`,
    email: `${label.toLowerCase()}${n}@example.test`,
    preferredCurrency: 'USD',
  };
}
const OWNERS: Owners = {
  users: Array.from({ length: 40 }, (_, i) => fakeUser(i + 1, 'User')),
  admins: [fakeUser(900, 'Admin')],
  airlineModerators: [
    {
      user: fakeUser(901, 'Airline'),
      airline: {
        id: new Types.ObjectId('bbbbbbbbbbbbbbbbbbbbbbbb'),
        name: 'Demo Air',
        code: 'DA',
        extraBagPrice: 5000,
        maxExtraBagsPerPassenger: 2,
        cancellationTiers: [{ daysBefore: 7, refundPercentage: 50 }],
      },
    },
  ],
  hotelModerators: [
    {
      user: fakeUser(902, 'Hotel'),
      hotel: {
        id: new Types.ObjectId('cccccccccccccccccccccccc'),
        name: 'Demo Hotel Cairo',
        cityId: 'cairo',
        countryCode: 'EG',
      },
    },
  ],
};
const TODAY = new Date('2026-12-06T00:00:00.000Z');
const OPTIONS = { ref: REF, owners: OWNERS, currency: 'USD', today: TODAY };

const SMALL: Sizes = {
  airlines: 4,
  flights: 120,
  hotels: 10,
  rooms: 40,
  itineraries: 20,
  posts: 30,
  comments: 60,
  flightBookings: 50,
  hotelBookings: 40,
  likes: 80,
  reports: 12,
  favourites: 20,
  notifications: 60,
  flightsPerExistingAirline: 5,
  roomsPerExistingHotel: 3,
};

const SCHEMAS = {
  airlines: ['Airline', AirlineSchema],
  flights: ['Flight', FlightSchema],
  hotels: ['Hotel', HotelSchema],
  rooms: ['Room', RoomSchema],
  flightbookings: ['FlightBooking', FlightBookingSchema],
  hotelbookings: ['HotelBooking', HotelBookingSchema],
  roomnights: ['RoomNight', RoomNightSchema],
  payments: ['Payment', PaymentSchema],
  refunds: ['Refund', RefundSchema],
  reviews: ['Review', ReviewSchema],
  itineraries: ['Itinerary', ItinerarySchema],
  posts: ['Post', PostSchema],
  comments: ['Comment', CommentSchema],
  likes: ['Like', LikeSchema],
  reports: ['Report', ReportSchema],
  audit_logs: ['AuditLog', AuditLogSchema],
  favourites: ['Favourite', FavouriteSchema],
  notifications: ['Notification', NotificationSchema],
} as const;

const small = buildLargeSeed({ ...OPTIONS, sizes: SMALL });
const large = buildLargeSeed(OPTIONS);
const byId = (docs: Doc[]) =>
  new Map(docs.map((d) => [d._id.toHexString(), d]));
const sum = (nums: number[]) => nums.reduce((a, b) => a + b, 0);

describe('seed-large generators', () => {
  describe('random helpers', () => {
    it('mulberry32 gives the same numbers for the same seed', () => {
      const a = mulberry32(42);
      const b = mulberry32(42);
      expect([a(), a(), a()]).toEqual([b(), b(), b()]);
      expect(mulberry32(1)()).toBeCloseTo(0.6270739405881613, 12);
    });

    it('seedId is stable, marked with 4c47 and different per key', () => {
      expect(seedId('a').toHexString()).toBe(seedId('a').toHexString());
      expect(seedId('a').toHexString()).not.toBe(seedId('b').toHexString());
      expect(seedId('a').toHexString().startsWith(SEED_ID_PREFIX)).toBe(true);
      expect(seedId('a').toHexString()).toHaveLength(24);
    });

    it('Rng.int stays inside its bounds', () => {
      const rng = new Rng('bounds');
      for (let i = 0; i < 500; i++) {
        const n = rng.int(3, 5);
        expect(n).toBeGreaterThanOrEqual(3);
        expect(n).toBeLessThanOrEqual(5);
      }
    });
  });

  describe('command line', () => {
    it('defaults to scale 1 and no --yes', () => {
      expect(parseArgs([])).toEqual({ yes: false, scale: 1, today: null });
    });
    it('reads --yes and --scale', () => {
      expect(parseArgs(['--yes', '--scale', '3'])).toEqual({
        yes: true,
        scale: 3,
        today: null,
      });
      expect(parseArgs(['--scale=2']).scale).toBe(2);
    });
    it('rejects a bad scale and unknown options', () => {
      expect(() => parseArgs(['--scale', '0'])).toThrow('--scale');
      expect(() => parseArgs(['--scale', 'x'])).toThrow('--scale');
      expect(() => parseArgs(['--drop'])).toThrow('Unknown option');
    });
    it('prints only the database name of a URI', () => {
      expect(
        databaseNameOf(
          'mongodb+srv://user:secret@cluster0.example.net/travel?retryWrites=true',
        ),
      ).toBe('travel');
    });
  });

  describe('volumes at scale 1 (large)', () => {
    it('makes the planned counts', () => {
      expect(large.airlines).toHaveLength(30);
      expect(large.flights).toHaveLength(5000);
      expect(large.hotels).toHaveLength(300);
      // 3000 rooms of the seeded hotels + 10 for the one existing hotel
      expect(large.rooms).toHaveLength(3010);
      expect(large.itineraries).toHaveLength(500);
      expect(large.posts).toHaveLength(1000);
      expect(large.comments).toHaveLength(3000);
      expect(large.likes).toHaveLength(6000);
      expect(
        large.flightbookings.length + large.hotelbookings.length,
      ).toBeGreaterThanOrEqual(1900);
      expect(large.flightbookings.length).toBeLessThanOrEqual(1200);
      expect(large.hotelbookings).toHaveLength(800);
    });

    it('scale 2 adds a second slice and keeps every scale 1 document unchanged', () => {
      const two = buildLargeSeed({ ...OPTIONS, sizes: SMALL, scale: 2 });
      for (const name of Object.keys(small)) {
        expect(two[name].length).toBeGreaterThan(small[name].length);
        const ids = byId(two[name]);
        for (const doc of small[name]) {
          expect(JSON.stringify(ids.get(doc._id.toHexString()))).toBe(
            JSON.stringify(doc),
          );
        }
      }
      expect(two.airlines).toHaveLength(8);
      expect(two.flights).toHaveLength(240);
      expect(two.hotels).toHaveLength(20);
      expect(two.posts).toHaveLength(60);
      expect(two.comments).toHaveLength(120);
    });

    it('rejects a scale that is not a whole number of 1 or more', () => {
      expect(() => buildLargeSeed({ ...OPTIONS, scale: 0 })).toThrow('scale');
      expect(() => buildLargeSeed({ ...OPTIONS, scale: 1.5 })).toThrow('scale');
    });
  });

  describe('determinism and idempotency keys', () => {
    it('gives byte-identical documents for the same input', () => {
      const again = buildLargeSeed({ ...OPTIONS, sizes: SMALL });
      expect(JSON.stringify(again)).toBe(JSON.stringify(small));
    });

    it('has unique ids inside every collection, all marked 4c47', () => {
      for (const [name, docs] of Object.entries(large)) {
        const ids = new Set(docs.map((d) => d._id.toHexString()));
        expect(ids.size).toBe(docs.length);
        // Rooms of existing hotels keep their own marked ids; only parents are not marked.
        for (const id of ids) expect(id.startsWith(SEED_ID_PREFIX)).toBe(true);
        expect(name).toBeDefined();
      }
    });

    it('has unique business keys (airline code, flight number per date, room number, references)', () => {
      expect(new Set(large.airlines.map((a) => a.code)).size).toBe(30);
      const flightKeys = large.flights.map(
        (f) =>
          `${String(f.airlineId)}|${String(f.flightNumber)}|${String(f.departureDate)}`,
      );
      expect(new Set(flightKeys).size).toBe(large.flights.length);
      const roomKeys = large.rooms.map(
        (r) => `${String(r.hotelId)}|${String(r.roomNumber)}`,
      );
      expect(new Set(roomKeys).size).toBe(large.rooms.length);
      for (const name of ['flightbookings', 'hotelbookings']) {
        const refs = large[name].map((b) => b.reference).filter(Boolean);
        expect(new Set(refs).size).toBe(refs.length);
      }
      const intents = large.payments.map((p) => p.stripePaymentIntentId);
      expect(new Set(intents).size).toBe(intents.length);
    });
  });

  describe('accounts', () => {
    it('never produces users, sessions or tokens', () => {
      for (const name of Object.keys(large)) {
        expect([
          'users',
          'sessions',
          'emailtokens',
          'email_tokens',
        ]).not.toContain(name);
      }
      expect(JSON.stringify(large)).not.toContain('passwordHash');
    });

    it('only points at the given accounts', () => {
      const known = new Set(OWNERS.users.map((u) => u.id.toHexString()));
      for (const b of [...large.flightbookings, ...large.hotelbookings]) {
        expect(known.has((b.userId as Types.ObjectId).toHexString())).toBe(
          true,
        );
      }
      for (const p of large.posts)
        expect(known.has((p.author as Types.ObjectId).toHexString())).toBe(
          true,
        );
    });

    it('skips everything that needs registered users when there are none, and never invents accounts', () => {
      const none = buildLargeSeed({
        ...OPTIONS,
        sizes: SMALL,
        owners: { ...OWNERS, users: [], admins: [] },
      });
      for (const name of [
        'flightbookings',
        'hotelbookings',
        'roomnights',
        'payments',
        'refunds',
        'reviews',
        'itineraries',
        'posts',
        'comments',
        'likes',
        'reports',
        'audit_logs',
        'favourites',
        'notifications',
      ]) {
        expect(none[name]).toHaveLength(0);
      }
      expect(none.airlines).toHaveLength(4);
      expect(none.flights).toHaveLength(120);
    });

    it('leaves reports open and writes no audit log without an admin', () => {
      const noAdmin = buildLargeSeed({
        ...OPTIONS,
        sizes: SMALL,
        owners: { ...OWNERS, admins: [] },
      });
      expect(noAdmin.audit_logs).toHaveLength(0);
      expect(noAdmin.reports.length).toBeGreaterThan(0);
      expect(noAdmin.reports.every((r) => r.status === 'open')).toBe(true);
    });
  });

  describe('flights', () => {
    it('use the seeded airports, their time zones and valid flight numbers', () => {
      const airports = new Map(
        REF.airports.map((a) => [a.iataCode, a.timeZone]),
      );
      for (const f of large.flights) {
        expect(airports.get(f.departureAirport as string)).toBe(
          f.departureTimeZone,
        );
        expect(airports.get(f.arrivalAirport as string)).toBe(
          f.arrivalTimeZone,
        );
        expect(f.departureAirport).not.toBe(f.arrivalAirport);
        expect(f.flightNumber).toMatch(/^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/);
        expect((f.arrivalAt as Date).getTime()).toBeGreaterThan(
          (f.departureAt as Date).getTime(),
        );
      }
    });

    it('depart from today on, except the departed ones', () => {
      for (const f of large.flights) {
        if (f.status === 'departed')
          expect((f.departureAt as Date).getTime()).toBeLessThan(
            TODAY.getTime(),
          );
        else
          expect((f.departureAt as Date).getTime()).toBeGreaterThanOrEqual(
            TODAY.getTime(),
          );
      }
      expect(
        large.flights
          .filter((f) => f.status === 'cancelled')
          .every((f) => f.cancelledAt !== null),
      ).toBe(true);
    });

    it('add flights to the airline of an existing moderator, never to a made-up one', () => {
      const existing = large.flights.filter(
        (f) =>
          (f.airlineId as Types.ObjectId).toHexString() ===
          'bbbbbbbbbbbbbbbbbbbbbbbb',
      );
      expect(existing).toHaveLength(20);
      expect(
        existing.every((f) => String(f.flightNumber).startsWith('DA7')),
      ).toBe(true);
    });

    it('keep booked seats equal to the confirmed and completed bookings and never above total', () => {
      const flights = byId(large.flights);
      const seats = new Map<string, number>();
      for (const b of large.flightbookings) {
        if (b.status !== 'confirmed' && b.status !== 'completed') continue;
        for (const s of b.segments as Array<{
          flightId: Types.ObjectId;
          cabinClass: string;
        }>) {
          const key = `${s.flightId.toHexString()}|${s.cabinClass}`;
          seats.set(key, (seats.get(key) ?? 0) + (b.seats as number));
        }
      }
      let counted = 0;
      for (const f of flights.values()) {
        for (const c of f.cabins as Array<{
          cabinClass: string;
          total: number;
          booked: number;
          held: number;
        }>) {
          expect(c.held).toBe(0);
          expect(c.booked).toBeLessThanOrEqual(c.total);
          expect(c.booked).toBe(
            seats.get(`${f._id.toHexString()}|${c.cabinClass}`) ?? 0,
          );
          counted += c.booked;
        }
      }
      expect(counted).toBeGreaterThan(0);
    });
  });

  describe('hotels and reservations', () => {
    it('put every room in a known hotel, with cents prices', () => {
      const hotels = byId(large.hotels);
      for (const r of large.rooms) {
        const hotelId = (r.hotelId as Types.ObjectId).toHexString();
        expect(
          hotels.has(hotelId) || hotelId === 'cccccccccccccccccccccccc',
        ).toBe(true);
        expect(Number.isInteger(r.pricePerNight)).toBe(true);
      }
      expect(
        large.hotels.every((h) =>
          REF.cities.some(
            (c) => c.cityId === h.cityId && c.countryCode === h.countryCode,
          ),
        ),
      ).toBe(true);
    });

    it('makes one booked room-night per room and night of every confirmed or completed stay, with no double booking', () => {
      const expected = sum(
        large.hotelbookings
          .filter((b) => b.status === 'confirmed' || b.status === 'completed')
          .map((b) => (b.nights as number) * (b.rooms as unknown[]).length),
      );
      expect(large.roomnights).toHaveLength(expected);
      const keys = large.roomnights.map(
        (n) => `${String(n.roomId)}|${(n.night as Date).getTime()}`,
      );
      expect(new Set(keys).size).toBe(keys.length);
      expect(
        large.roomnights.every(
          (n) => n.status === 'booked' && n.expiresAt === null,
        ),
      ).toBe(true);
    });

    it('sums rooms into the total and dates into nights', () => {
      for (const b of large.hotelbookings) {
        const rooms = b.rooms as Array<{
          subtotal: number;
          pricePerNight: number;
        }>;
        expect(b.totalAmount).toBe(sum(rooms.map((r) => r.subtotal)));
        const nights = Math.round(
          ((b.checkOut as Date).getTime() - (b.checkIn as Date).getTime()) /
            86_400_000,
        );
        expect(b.nights).toBe(nights);
        for (const r of rooms)
          expect(r.subtotal).toBe(nights * r.pricePerNight);
      }
    });

    it('only reviews completed stays, once each, and keeps the hotel rating in step', () => {
      const bookings = byId(large.hotelbookings);
      const seen = new Set<string>();
      const visible = new Map<string, number[]>();
      for (const r of large.reviews) {
        const booking = bookings.get(
          (r.reservation as Types.ObjectId).toHexString(),
        )!;
        expect(booking.status).toBe('completed');
        expect(seen.has(booking._id.toHexString())).toBe(false);
        seen.add(booking._id.toHexString());
        expect(r.user).toEqual(booking.userId);
        expect(r.hotel).toEqual(booking.hotelId);
        if (!r.hidden)
          visible.set(String(r.hotel), [
            ...(visible.get(String(r.hotel)) ?? []),
            r.rating as number,
          ]);
      }
      expect(large.reviews.length).toBeGreaterThan(0);
      for (const h of large.hotels) {
        const ratings = visible.get(h._id.toHexString()) ?? [];
        expect(h.ratingCount).toBe(ratings.length);
        if (ratings.length > 0)
          expect(h.averageRating).toBeCloseTo(sum(ratings) / ratings.length, 2);
      }
    });
  });

  describe('payments and refunds', () => {
    it('has one succeeded payment for every paid booking and none for expired ones', () => {
      const payments = byId(large.payments);
      const all = [...large.flightbookings, ...large.hotelbookings];
      for (const b of all) {
        if (b.status === 'expired') {
          expect(b.paymentId).toBeNull();
          expect(b.reference).toBeUndefined();
          continue;
        }
        const p = payments.get((b.paymentId as Types.ObjectId).toHexString())!;
        expect(p.amount).toBe(b.totalAmount);
        expect(p.bookingId).toEqual(b._id);
        expect(p.status).toBe('succeeded');
        expect(b.reference).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
      }
      expect(large.payments).toHaveLength(
        all.filter((b) => b.status !== 'expired').length,
      );
    });

    it('refunds only cancelled bookings, by the accepted tier, never more than paid', () => {
      const bookings = byId([...large.flightbookings, ...large.hotelbookings]);
      expect(large.refunds.length).toBeGreaterThan(0);
      for (const r of large.refunds) {
        const b = bookings.get((r.bookingId as Types.ObjectId).toHexString())!;
        expect(b.status).toBe('cancelled');
        expect(r.amount).toBeLessThanOrEqual(b.totalAmount as number);
        expect(r.amount).toBe(
          Math.round(
            ((b.totalAmount as number) * (r.refundPercentage as number)) / 100,
          ),
        );
        expect(r.amount as number).toBeGreaterThanOrEqual(1);
        if (r.status === 'pending') expect(b.pendingRefund).not.toBeNull();
        else expect(b.pendingRefund).toBeNull();
      }
    });

    it('uses integer cents everywhere money appears', () => {
      for (const b of [
        ...large.flightbookings,
        ...large.hotelbookings,
        ...large.payments,
        ...large.refunds,
      ]) {
        expect(Number.isInteger(b.totalAmount ?? b.amount)).toBe(true);
        expect(b.currency).toBe('USD');
      }
    });
  });

  describe('itineraries and blog', () => {
    it('make days with consecutive numbers and dates, official cities and attractions', () => {
      const cities = new Set(REF.cities.map((c) => c.cityId));
      for (const it of large.itineraries) {
        const days = it.days as Array<{
          number: number;
          date: Date;
          cityId: string;
        }>;
        expect(days.length).toBeGreaterThanOrEqual(2);
        days.forEach((d, n) => {
          expect(d.number).toBe(n + 1);
          expect(cities.has(d.cityId)).toBe(true);
          expect(d.date.getTime()).toBe(
            days[0].date.getTime() + n * 86_400_000,
          );
        });
      }
      const attractionNames = new Set(REF.attractions.map((a) => a.name));
      expect(
        large.itineraries.some((it) =>
          (it.days as Array<{ activities: Array<{ name: string }> }>).some(
            (d) => d.activities.some((a) => attractionNames.has(a.name)),
          ),
        ),
      ).toBe(true);
    });

    it('keeps like and comment counters equal to the documents', () => {
      const likes = new Map<string, number>();
      for (const l of large.likes)
        likes.set(String(l.post), (likes.get(String(l.post)) ?? 0) + 1);
      const comments = new Map<string, number>();
      for (const c of large.comments)
        if (!c.hidden)
          comments.set(String(c.post), (comments.get(String(c.post)) ?? 0) + 1);
      for (const p of large.posts) {
        expect(p.likeCount).toBe(likes.get(p._id.toHexString()) ?? 0);
        expect(p.commentCount).toBe(comments.get(p._id.toHexString()) ?? 0);
        expect((p.tags as string[]).length).toBeLessThanOrEqual(5);
      }
      const pairs = large.likes.map(
        (l) => `${String(l.post)}|${String(l.user)}`,
      );
      expect(new Set(pairs).size).toBe(pairs.length);
    });

    it('comments and likes only target published posts', () => {
      const posts = byId(large.posts);
      for (const c of [...large.comments, ...large.likes]) {
        expect(posts.get(String(c.post))!.status).toBe('published');
      }
    });

    it('hides the content of every content_hidden report and has one audit log per resolved report', () => {
      const targets = byId([...large.posts, ...large.comments]);
      const hidden = large.reports.filter((r) => r.status === 'content_hidden');
      expect(hidden.length).toBeGreaterThan(0);
      for (const r of hidden)
        expect(targets.get(String(r.contentId))!.hidden).toBe(true);
      const resolved = large.reports.filter((r) => r.status !== 'open');
      expect(large.audit_logs).toHaveLength(resolved.length);
      const keys = large.reports.map(
        (r) =>
          `${String(r.reporterId)}|${String(r.contentType)}|${String(r.contentId)}`,
      );
      expect(new Set(keys).size).toBe(keys.length);
    });

    it('has unique favourites', () => {
      const keys = large.favourites.map(
        (f) => `${String(f.userId)}|${String(f.type)}|${String(f.targetId)}`,
      );
      expect(new Set(keys).size).toBe(keys.length);
      expect(large.favourites.length).toBeGreaterThan(0);
    });
  });

  describe('schemas', () => {
    it('matches the real Mongoose schemas for every collection', () => {
      for (const [name, [modelName, schema]] of Object.entries(SCHEMAS)) {
        const Model = model(modelName, schema);
        expect(Model.collection.name).toBe(name);
        for (const doc of large[name]) {
          const error = new Model(doc).validateSync();
          if (error)
            throw new Error(
              `${name} ${doc._id.toHexString()}: ${error.message}`,
            );
        }
        expect(large[name].length).toBeGreaterThan(0);
      }
      expect(Object.keys(large).sort()).toEqual(Object.keys(SCHEMAS).sort());
    });
  });

  describe('insertMissing (additive loader)', () => {
    function fakeTarget(
      existing: Types.ObjectId[],
      rejectCodes = new Set<string>(),
    ) {
      const store = new Set(existing.map((i) => i.toHexString()));
      const calls: Array<'insert' | 'update' | 'delete'> = [];
      const target: TargetCollection = {
        findIds: (ids) =>
          Promise.resolve(ids.filter((i) => store.has(i.toHexString()))),
        insertMany: (docs) => {
          calls.push('insert');
          const ok = docs.filter((d) => !rejectCodes.has(String(d.code)));
          ok.forEach((d) => store.add(d._id.toHexString()));
          if (ok.length < docs.length) {
            return Promise.reject(
              Object.assign(new Error('E11000'), {
                code: 11000,
                insertedCount: ok.length,
              }),
            );
          }
          return Promise.resolve(ok.length);
        },
      };
      return { target, store, calls };
    }
    const docs: Doc[] = Array.from({ length: 5 }, (_, i) => ({
      _id: seedId(`d${i}`),
      code: `C${i}`,
    }));

    it('inserts everything the first time and nothing the second time', async () => {
      const { target, store } = fakeTarget([]);
      expect(await insertMissing(target, docs, 2)).toEqual({
        planned: 5,
        inserted: 5,
        existing: 0,
        rejected: 0,
      });
      expect(store.size).toBe(5);
      expect(await insertMissing(target, docs, 2)).toEqual({
        planned: 5,
        inserted: 0,
        existing: 5,
        rejected: 0,
      });
    });

    it('skips what exists and counts documents refused by another unique index', async () => {
      const { target } = fakeTarget([docs[0]._id], new Set(['C3']));
      expect(await insertMissing(target, docs)).toEqual({
        planned: 5,
        inserted: 3,
        existing: 1,
        rejected: 1,
      });
    });

    it('rethrows other errors', async () => {
      const target: TargetCollection = {
        findIds: () => Promise.resolve([]),
        insertMany: () => Promise.reject(new Error('network down')),
      };
      await expect(insertMissing(target, docs)).rejects.toThrow('network down');
    });
  });

  it('gives these exact counts and first documents for the fixed seed', () => {
    expect(
      Object.fromEntries(Object.entries(large).map(([k, v]) => [k, v.length])),
    ).toEqual({
      airlines: 30,
      flights: 5000,
      hotels: 300,
      rooms: 3010,
      flightbookings: 1200,
      hotelbookings: 800,
      roomnights: 2677,
      payments: 1699,
      refunds: 307,
      reviews: 120, // 118 before Luxor was added to the reference data (seed-eval)
      itineraries: 500,
      posts: 1000,
      comments: 3000,
      likes: 6000,
      reports: 150,
      audit_logs: 57,
      favourites: 1500,
      notifications: 3000,
    });
    expect(large.airlines[0].code).toBe('LAA');
    expect(large.airlines[0].name).toBe('Capital Airlines');
    expect(large.flights[0].flightNumber).toBe('DA7000');
    expect(large.hotels[0].name).toBe('Urban Nile Palace');
  });

  it('exposes the large volumes', () => {
    expect(LARGE_SIZES.flights).toBe(5000);
  });
});
