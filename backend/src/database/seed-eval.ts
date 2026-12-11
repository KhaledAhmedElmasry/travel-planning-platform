// Final-evaluation data (the "Seed List" of SP1_Final_Evaluation_Student_Pack.xlsx), run with:
//
//   npm run seed:eval -- --date 2026-12-12              every Seed List row for evaluation date D
//   npm run seed:eval:reset -- --date 2026-12-12 --yes  deletes ALL data except the reference data,
//                                                       the exchange-rate cache and the admin, then
//                                                       seeds again (restores the "Yes - restore" rows)
//   npm run seed:eval:live                              re-applies the rows that expire, right before
//                                                       the slot: U4 lock, S1 idle session, HOLD-F5, FX1
//
// Needs: `npm run seed` first (reference data with official ids, the admin), PLATFORM_CURRENCY=EGP,
// a test STRIPE_SECRET_KEY, the Stripe CLI and EVAL_PASSWORD (or DEMO_PASSWORD) in backend/.env.
// Like seed-demo.ts it starts the application in this process and creates everything through the
// public API, so every validation and business rule applies (GEN-13); bookings are paid with real
// Stripe test PaymentIntents confirmed by the real webhook (STR). The database is written directly
// only where no API can do it: the past (HB1, RV1 stays, F6/FB6), expired holds (FB7, HB3), the
// idle session (S1), "verified" seeded e-mails, and an older date for P13. The output file
// seed-eval-output.md (git-ignored) lists every account, password and row for the evaluator.
import { execFileSync, type ChildProcess } from 'child_process';
import { existsSync, writeFileSync } from 'fs';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { join } from 'path';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { getConnectionToken } from '@nestjs/mongoose';
import { DateTime } from 'luxon';
import { Types, type Connection } from 'mongoose';
import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { FlightBookingLifecycleService } from '../flight-bookings/flight-booking-lifecycle.service';
import { FlightStatusJob } from '../flights/flight-status.job';
import { HotelBookingLifecycleService } from '../hotel-bookings/hotel-booking-lifecycle.service';
import { expectStatus, forwardStripeWebhook, Session } from './seed-demo';
import {
  AIRLINES,
  EMPTY_SEARCH,
  EVAL_PREFIX,
  F4_CHANGED,
  FLIGHTS,
  HOTELS,
  LUXOR_POSTS,
  MODERATORS,
  REVIEWERS,
  ROOMS,
  ROOMS_OPEN,
  TIERS,
  TRAVELLERS,
  emailOf,
} from './seed-eval/data';
import { gradientPng } from './seed-eval/png';

import {
  addDays,
  DAY_MS,
  KEPT_COLLECTIONS,
  parseArgs,
  type Args,
} from './seed-eval/args';
const todayUtc = () => new Date().toISOString().slice(0, 10);
const idOf = (res: { text: string }) =>
  (JSON.parse(res.text) as { id: string }).id;

function png(name: string, seed: number): Blob & { name?: string } {
  const hue = (seed * 47) % 255;
  const bytes = gradientPng(
    480,
    320,
    [40 + (hue % 120), 90, 160],
    [230, 180 + (seed % 60), 120],
  );
  return new File([new Uint8Array(bytes)], name, { type: 'image/png' });
}

export interface EvalOptions {
  baseUrl: string;
  db: Connection;
  adminEmail: string;
  adminPassword: string;
  password: string;
  /** The app's own jobs, run when a row is moved into the past. */
  jobs: {
    expireFlightHolds: () => Promise<unknown>;
    expireHotelHolds: () => Promise<unknown>;
    markDeparted: () => Promise<unknown>;
    completeFlights: () => Promise<unknown>;
    completeStays: () => Promise<unknown>;
  };
}

/** Logs in and returns the browser, or null for a refused login. */
async function logIn(baseUrl: string, email: string, password: string) {
  const s = new Session(baseUrl);
  const res = await s.send('POST', '/api/auth/login', { email, password });
  return res.status === 200 ? s : null;
}

export async function seedEval(
  options: EvalOptions & { date: string },
): Promise<string> {
  const { baseUrl, db, password, date, jobs } = options;
  const d = (n: number) => addDays(date, n);
  const today = todayUtc();
  const log = (line: string) => console.log(line);
  const col = (name: string) => db.collection(name);

  if (process.env.PLATFORM_CURRENCY !== 'EGP') {
    throw new Error(
      'Set PLATFORM_CURRENCY=EGP in backend/.env (Seed List: CFG).',
    );
  }
  if (!(await col('airports').findOne({ _id: 'LXR' as never }))) {
    throw new Error('LXR is missing: run npm run seed first (reference data).');
  }
  if (await col('users').findOne({ email: { $regex: `^${EVAL_PREFIX}` } })) {
    throw new Error(
      'Evaluation data already exists: run npm run seed:eval:reset -- --date YYYY-MM-DD --yes',
    );
  }
  const admin = await logIn(baseUrl, options.adminEmail, options.adminPassword);
  if (!admin)
    throw new Error('The admin cannot log in (ADMIN_EMAIL / ADMIN_PASSWORD).');

  // ---------- Accounts (U1-U7 + t01-t10) ----------
  const as: Record<string, Session> = {};
  const userId: Record<string, Types.ObjectId> = {};
  for (const t of TRAVELLERS) {
    const email = emailOf(t.key);
    expectStatus(
      await new Session(baseUrl).send('POST', '/api/auth/register', {
        name: t.name,
        email,
        password,
        acceptTerms: true,
      }),
      [201],
      `register ${email}`,
    );
    // Seeded accounts are synthetic, so their e-mail counts as verified (ACC-02 bonus).
    await col('users').updateOne({ email }, { $set: { emailVerified: true } });
    as[t.key] = (await logIn(baseUrl, email, password))!;
    userId[t.key] = (await col('users').findOne({ email }))!._id;
    expectStatus(
      await as[t.key].send('PATCH', '/api/users/me', {
        preferredCurrency: 'EGP',
      }),
      [200],
      `${email} preferred currency`,
    );
  }
  log(`accounts: ${TRAVELLERS.length} travellers`);

  // ---------- Providers (AL1, AL2, AL4, H1, H2, H4) ----------
  const providerId: Record<string, string> = {};
  for (const a of AIRLINES) {
    const form = new FormData();
    form.append('name', a.name);
    form.append('code', a.code);
    if (a.logo) form.append('logo', png('lotus-air-logo.png', 1));
    const res = await admin.send('POST', '/api/airlines', undefined, form);
    expectStatus(res, [201], `create airline ${a.name}`);
    providerId[a.key] = String(
      (await col('airlines').findOne({ code: a.code }))!._id,
    );
  }
  for (const h of HOTELS) {
    const form = new FormData();
    form.append('name', h.name);
    form.append('address', h.address);
    form.append('cityId', h.cityId);
    form.append('countryCode', h.countryCode);
    form.append('description', h.description);
    form.append('starRating', String(h.starRating));
    form.append('amenities', h.amenities.join(','));
    for (let i = 1; i <= h.photos; i++)
      form.append('photos', png(`hotel-${i}.png`, 10 + i));
    const res = await admin.send('POST', '/api/hotels', undefined, form);
    expectStatus(res, [201], `create hotel ${h.name}`);
    providerId[h.key] = String(
      (await col('hotels').findOne({ name: h.name }))!._id,
    );
  }

  // ---------- Moderators (M1-M5, m6), created by the admin (ACC-13, audit LOG1) ----------
  const mod: Record<string, Session> = {};
  for (const m of MODERATORS) {
    const email = emailOf(m.key);
    const temporaryPassword = `Tmp${Math.random().toString(36).slice(2, 10)}9`;
    expectStatus(
      await admin.send('POST', '/api/admin/moderators', {
        name: m.name,
        email,
        role: m.role,
        providerId: providerId[m.provider],
        temporaryPassword,
      }),
      [201],
      `create moderator ${email}`,
    );
    const first = (await logIn(baseUrl, email, temporaryPassword))!;
    expectStatus(
      await first.send('PATCH', '/api/auth/change-password', {
        currentPassword: temporaryPassword,
        newPassword: password,
      }),
      [200],
      `set the password of ${email}`,
    );
    mod[m.provider] = (await logIn(baseUrl, email, password))!;
  }
  log('providers and moderators: AL1 AL2 AL4 H1 H2 H4, M1-M5 + m6');

  // ---------- Airline policies and flights ----------
  for (const a of AIRLINES) {
    const id = providerId[a.key];
    expectStatus(
      await mod[a.key].send('PUT', `/api/airlines/${id}/baggage-policy`, {
        extraBagPrice: 20_000, // AL1: extra bag price 200
        maxExtraBagsPerPassenger: 2,
      }),
      [200],
      `${a.key} baggage policy`,
    );
    expectStatus(
      await mod[a.key].send('PUT', `/api/airlines/${id}/cancellation-policy`, {
        tiers: TIERS,
      }),
      [200],
      `${a.key} cancellation tiers`,
    );
  }
  const flightId: Record<string, string> = {};
  for (const f of FLIGHTS) {
    const airline = mod[f.airline];
    expectStatus(
      await airline.send('POST', '/api/flights', {
        flightNumber: f.number,
        departureAirport: f.from,
        arrivalAirport: f.to,
        departureLocal: `${d(f.day)}T${f.dep}`,
        arrivalLocal: `${d(f.day + f.arrDays)}T${f.arr}`,
      }),
      [201],
      `create flight ${f.key} ${f.number}`,
    );
    const id = String(
      (await col('flights').findOne({
        flightNumber: f.number,
        departureDate: d(f.day),
      }))!._id,
    );
    flightId[f.key] = id;
    for (const cabin of f.cabins) {
      expectStatus(
        await airline.send('POST', `/api/flights/${id}/cabins`, cabin),
        [201],
        `${f.key} ${cabin.cabinClass} cabin`,
      );
    }
  }
  log(`flights: ${FLIGHTS.map((f) => f.key).join(' ')}`);

  // ---------- Hotel policies, rooms, availability, R5 block ----------
  const roomId: Record<string, string> = {};
  for (const h of HOTELS) {
    expectStatus(
      await mod[h.key].send(
        'PUT',
        `/api/hotels/${providerId[h.key]}/policies`,
        {
          checkInTime: '14:00',
          checkOutTime: '12:00',
          cancellationTiers: TIERS,
        },
      ),
      [200],
      `${h.key} policies`,
    );
  }
  for (const r of ROOMS) {
    const hotelId = providerId[r.hotel];
    expectStatus(
      await mod[r.hotel].send('POST', `/api/hotels/${hotelId}/rooms`, {
        roomNumber: r.roomNumber,
        type: 'Double',
        beds: 1,
        maxOccupancy: r.maxOccupancy,
        pricePerNight: r.pricePerNight,
      }),
      [201],
      `room ${r.key}`,
    );
    roomId[r.key] = String(
      (await col('rooms').findOne({
        hotelId: new Types.ObjectId(hotelId),
        roomNumber: r.roomNumber,
      }))!._id,
    );
    expectStatus(
      await mod[r.hotel].send(
        'POST',
        `/api/hotels/${hotelId}/rooms/${roomId[r.key]}/availability`,
        { from: d(ROOMS_OPEN.from), to: d(ROOMS_OPEN.to) },
      ),
      [201],
      `room ${r.key} availability`,
    );
  }
  expectStatus(
    await mod.H1.send(
      'PATCH',
      `/api/hotels/${providerId.H1}/rooms/${roomId.R5}/availability`,
      {
        action: 'block',
        from: d(5),
        to: d(8),
      },
    ),
    [200],
    'R5 block D+5 to D+8',
  );
  log('hotels: H1 rooms R1-R8 (R5 blocked D+5..D+8), H2 2 rooms, H4 2 rooms');

  // ---------- Booking helpers (real Stripe test payments) ----------
  async function acceptPolicies(
    s: Session,
    kind: 'flight' | 'hotel',
    id: string,
  ) {
    expectStatus(
      await s.send('POST', `/api/bookings/${kind}/${id}/accept-policies`, {
        accepted: true,
      }),
      [200],
      `accept ${kind} policies`,
    );
  }
  async function pay(s: Session, kind: 'flight' | 'hotel', id: string) {
    await acceptPolicies(s, kind, id);
    expectStatus(
      await s.send('POST', '/api/payments', {
        bookingType: kind,
        bookingId: id,
        paymentMethodId: 'pm_card_visa',
      }),
      [201],
      `pay ${kind} booking`,
    );
    const path = kind === 'flight' ? 'flight-bookings' : 'hotel-bookings';
    for (let i = 0; i < 90; i++) {
      const res = await s.send('GET', `/api/${path}/${id}`);
      if ((JSON.parse(res.text) as { status: string }).status === 'confirmed')
        return id;
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error(
      `${kind} booking ${id} was not confirmed: is the Stripe webhook forwarded?`,
    );
  }
  async function holdFlight(who: string, flight: string) {
    const t = TRAVELLERS.find((x) => x.key === who)!;
    const res = await as[who].send('POST', '/api/flight-bookings/hold', {
      segments: [{ flightId: flightId[flight], cabinClass: 'economy' }],
      passengers: [
        {
          type: 'adult',
          fullName: t.name,
          dateOfBirth: '1994-03-15',
          passportNumber: `A${(10_000_000 + TRAVELLERS.indexOf(t) * 7919).toString().slice(0, 8)}`,
        },
      ],
    });
    expectStatus(res, [201], `hold ${flight} for ${who}`);
    return idOf(res);
  }
  async function bookRoom(who: string, room: string, from: number, to: number) {
    const r = ROOMS.find((x) => x.key === room)!;
    const res = await as[who].send('POST', '/api/hotel-bookings', {
      hotelId: providerId[r.hotel],
      checkIn: d(from),
      checkOut: d(to),
      rooms: [{ roomId: roomId[room], adults: 2 }],
    });
    expectStatus(res, [201], `book ${room} for ${who}`);
    return idOf(res);
  }
  /** Moves a hotel booking and its room-nights so that check-in is `checkIn` (YYYY-MM-DD). */
  async function moveStay(id: string, checkIn: string) {
    const _id = new Types.ObjectId(id);
    const stay = (await col('hotelbookings').findOne({ _id }))!;
    const shiftMs =
      (stay.checkIn as Date).getTime() - Date.parse(`${checkIn}T00:00:00Z`);
    await col('roomnights').updateMany({ bookingId: _id }, [
      { $set: { night: { $subtract: ['$night', shiftMs] } } },
    ]);
    await col('hotelbookings').updateOne({ _id }, [
      {
        $set: {
          checkIn: { $subtract: ['$checkIn', shiftMs] },
          checkOut: { $subtract: ['$checkOut', shiftMs] },
        },
      },
    ]);
  }
  /** A pending hold with a PaymentIntent that is never paid, then expired by the app's own job. */
  async function expiredHold(s: Session, kind: 'flight' | 'hotel', id: string) {
    await acceptPolicies(s, kind, id);
    expectStatus(
      await s.send('POST', '/api/payments', {
        bookingType: kind,
        bookingId: id,
      }),
      [201],
      `start the ${kind} payment`,
    );
    const past = new Date(Date.now() - 11 * 60_000);
    await col(kind === 'flight' ? 'flightbookings' : 'hotelbookings').updateOne(
      { _id: new Types.ObjectId(id) },
      {
        $set: {
          holdExpiresAt: past,
          createdAt: new Date(past.getTime() - 10 * 60_000),
        },
      },
    );
    await (kind === 'flight'
      ? jobs.expireFlightHolds()
      : jobs.expireHotelHolds());
    const b = await col(
      kind === 'flight' ? 'flightbookings' : 'hotelbookings',
    ).findOne({
      _id: new Types.ObjectId(id),
    });
    if (b?.status !== 'expired')
      throw new Error(`The ${kind} hold ${id} did not expire.`);
  }

  // ---------- Flight bookings FB1-FB7 ----------
  const fb: Record<string, string> = {};
  fb.FB1 = await pay(as.u1, 'flight', await holdFlight('u1', 'F4'));
  fb.FB3 = await pay(as.u2, 'flight', await holdFlight('u2', 'F4'));
  fb.FB4 = await pay(as.u6, 'flight', await holdFlight('u6', 'F9'));
  fb.FB5 = await pay(as.u2, 'flight', await holdFlight('u2', 'F5'));
  fb.FB2 = await pay(as.u1, 'flight', await holdFlight('u1', 'F2'));
  expectStatus(
    await as.u1.send('POST', `/api/flight-bookings/${fb.FB2}/cancel`),
    [200],
    'cancel FB2',
  );
  fb.FB6 = await pay(as.u1, 'flight', await holdFlight('u1', 'F6'));
  fb.FB7 = await holdFlight('u2', 'F1');
  await expiredHold(as.u2, 'flight', fb.FB7);
  // F6 departed: flight and FB6 moved to 2 days before today, then the app's jobs mark the flight
  // Departed and the booking Completed (history: Past).
  {
    const f6 = new Types.ObjectId(flightId.F6);
    const flight = (await col('flights').findOne({ _id: f6 }))!;
    const shiftDays =
      (Date.parse(`${flight.departureDate as string}T00:00:00Z`) -
        Date.parse(`${addDays(today, -2)}T00:00:00Z`)) /
      DAY_MS;
    const shiftMs = shiftDays * DAY_MS;
    await col('flights').updateOne({ _id: f6 }, [
      {
        $set: {
          departureAt: { $subtract: ['$departureAt', shiftMs] },
          arrivalAt: { $subtract: ['$arrivalAt', shiftMs] },
          departureDate: addDays(flight.departureDate as string, -shiftDays),
        },
      },
    ]);
    await col('flightbookings').updateOne({ _id: new Types.ObjectId(fb.FB6) }, [
      {
        $set: {
          segments: {
            $map: {
              input: '$segments',
              in: {
                $cond: [
                  { $eq: ['$$this.flightId', f6] },
                  {
                    $mergeObjects: [
                      '$$this',
                      {
                        departureAt: {
                          $subtract: ['$$this.departureAt', shiftMs],
                        },
                        arrivalAt: { $subtract: ['$$this.arrivalAt', shiftMs] },
                      },
                    ],
                  },
                  '$$this',
                ],
              },
            },
          },
        },
      },
    ]);
    await jobs.markDeparted();
    await jobs.completeFlights();
  }
  // NOT1 schedule change: F4 one hour later (U1 and U2 are notified, GEN-01).
  expectStatus(
    await mod.AL1.send('PATCH', `/api/flights/${flightId.F4}`, {
      departureLocal: `${d(5)}T${F4_CHANGED.dep}`,
      arrivalLocal: `${d(5)}T${F4_CHANGED.arr}`,
    }),
    [200],
    'F4 schedule change',
  );
  log(
    'flight bookings: FB1-FB7 (FB2 cancelled + refunded, FB6 past, FB7 expired), F4 changed',
  );

  // ---------- Hotel bookings HB1-HB6 and the RV1 reviews ----------
  const hb: Record<string, string> = {};
  hb.HB2 = await pay(as.u1, 'hotel', await bookRoom('u1', 'R1', 20, 22));
  hb.HB4 = await pay(as.u2, 'hotel', await bookRoom('u2', 'R8', 5, 6));
  hb.HB5 = await pay(as.u2, 'hotel', await bookRoom('u2', 'R4', 6, 7));
  hb.HB6 = await pay(as.u1, 'hotel', await bookRoom('u1', 'R3', 15, 16));
  expectStatus(
    await as.u1.send('POST', `/api/hotel-bookings/${hb.HB6}/cancel`),
    [200],
    'cancel HB6',
  );
  hb.HB3 = await bookRoom('u2', 'R2', 12, 13);
  await expiredHold(as.u2, 'hotel', hb.HB3);
  // HB1: U1's completed stay in R7, checked out 3 days before today, no review.
  hb.HB1 = await pay(as.u1, 'hotel', await bookRoom('u1', 'R7', 27, 28));
  await moveStay(hb.HB1, addDays(today, -4));
  // RV1: one-night stays in R2, each on a different past date, completed by the app's job.
  const reviewId: Record<string, string> = {};
  for (const [i, r] of REVIEWERS.entries()) {
    const id = await pay(as[r.by], 'hotel', await bookRoom(r.by, 'R2', 27, 28));
    await moveStay(id, addDays(today, -(6 + 3 * i)));
    await jobs.completeStays();
    expectStatus(
      await as[r.by].send('POST', `/api/hotel-bookings/${id}/review`, {
        rating: r.rating,
        text: r.text,
      }),
      [201],
      `review by ${r.by}`,
    );
    reviewId[r.by] = String(
      (await col('reviews').findOne({ reservation: new Types.ObjectId(id) }))!
        ._id,
    );
  }
  await jobs.completeStays();
  const hb1 = await col('hotelbookings').findOne({
    _id: new Types.ObjectId(hb.HB1),
  });
  if (hb1?.status !== 'completed')
    throw new Error('HB1 did not become Completed.');
  log(
    'hotel bookings: HB1-HB6 (HB1 completed, HB3 expired, HB6 cancelled), 11 reviews on H1',
  );

  // ---------- Itineraries I1-I7 ----------
  type Act = {
    name: string;
    description: string;
    time?: string;
    cost?: number;
    currency?: string;
    images?: number;
  };
  type Day = {
    city: string;
    notes?: string;
    activities?: Act[];
    budgets?: { category: string; amount: number; currency: string }[];
  };
  async function itinerary(
    who: string,
    it: {
      title: string;
      countries: string[];
      start: number;
      days: Day[];
      transport?: {
        onDay: number;
        mode: string;
        from: string;
        to: string;
        amount: number;
        currency: string;
      };
      public?: boolean;
    },
  ) {
    const s = as[who];
    const created = await s.send('POST', '/api/itineraries', {
      title: it.title,
      countryCodes: it.countries,
      startDate: d(it.start),
    });
    expectStatus(created, [201], `itinerary "${it.title}"`);
    const id = idOf(created);
    const dayIds: string[] = [];
    let image = 0;
    for (const day of it.days) {
      const added = await s.send('POST', `/api/itineraries/${id}/days`, {
        cityId: day.city,
        ...(day.notes ? { notes: day.notes } : {}),
      });
      expectStatus(added, [201], `"${it.title}" day`);
      const dayId = idOf(added);
      dayIds.push(dayId);
      for (const a of day.activities ?? []) {
        const { images = 0, ...body } = a;
        const act = await s.send(
          'POST',
          `/api/itineraries/${id}/days/${dayId}/activities`,
          body,
        );
        expectStatus(act, [201], `"${it.title}" activity ${a.name}`);
        for (let i = 0; i < images; i++) {
          const form = new FormData();
          form.append('image', png(`activity-${++image}.png`, 30 + image));
          expectStatus(
            await s.send(
              'POST',
              `/api/activities/${idOf(act)}/images`,
              undefined,
              form,
            ),
            [201],
            `"${it.title}" activity image`,
          );
        }
      }
      for (const b of day.budgets ?? []) {
        expectStatus(
          await s.send(
            'POST',
            `/api/itineraries/${id}/days/${dayId}/budgets`,
            b,
          ),
          [201],
          `"${it.title}" budget ${b.category}`,
        );
      }
    }
    if (it.transport) {
      const tr = it.transport;
      expectStatus(
        await s.send('POST', `/api/itineraries/${id}/transport-costs`, {
          dayId: dayIds[tr.onDay - 1],
          mode: tr.mode,
          fromCityId: tr.from,
          toCityId: tr.to,
          amount: tr.amount,
          currency: tr.currency,
        }),
        [201],
        `"${it.title}" transport`,
      );
    }
    if (it.public) {
      expectStatus(
        await s.send('PATCH', `/api/itineraries/${id}`, {
          visibility: 'public',
        }),
        [200],
        `"${it.title}" public`,
      );
    }
    return id;
  }
  const visit = (
    name: string,
    description: string,
    extra: Partial<Act> = {},
  ): Act => ({ name, description, ...extra });
  const it: Record<string, string> = {};
  it.I1 = await itinerary('u1', {
    title: 'Cairo and Luxor in four days',
    countries: ['EG'],
    start: 5,
    days: [
      {
        city: 'cairo',
        notes: 'Arrive, check in at the hotel, evening walk on the Corniche.',
        activities: [
          visit(
            'Egyptian Museum',
            'Tutankhamun galleries and the royal mummies.',
            { time: '10:00' },
          ),
        ],
      },
      {
        city: 'cairo',
        notes: 'Early start to beat the heat.',
        activities: [
          visit(
            'Giza Pyramids and Sphinx',
            'Plateau, Great Pyramid and the Sphinx.',
            { time: '08:00' },
          ),
        ],
      },
      {
        city: 'luxor',
        notes: 'Morning flight to Luxor.',
        activities: [
          visit('Karnak Temple', 'Hypostyle hall and the sacred lake.', {
            time: '15:00',
          }),
        ],
      },
      {
        city: 'luxor',
        notes: 'West Bank day, bring cash for tickets.',
        activities: [
          visit(
            'Valley of the Kings',
            'Three tombs with the standard ticket.',
            { time: '07:30' },
          ),
        ],
      },
    ],
  });
  it.I2 = await itinerary('u1', {
    title: 'Nile journey: Cairo to Luxor',
    countries: ['EG'],
    start: 10,
    public: true,
    days: [
      {
        city: 'cairo',
        notes: 'Old Cairo and the Nile.',
        activities: [
          visit('Coptic Cairo', 'Hanging Church and Ben Ezra Synagogue.', {
            images: 1,
          }),
        ],
        budgets: [
          { category: 'food', amount: 400, currency: 'EGP' },
          { category: 'accommodation', amount: 1500, currency: 'EGP' },
        ],
      },
      {
        city: 'cairo',
        activities: [
          visit('Khan el-Khalili', 'Bazaar and dinner at a local restaurant.', {
            images: 1,
          }),
        ],
      },
      {
        city: 'luxor',
        notes: 'Sleeper train arrives in the morning.',
        activities: [
          visit('Luxor Temple', 'Avenue of Sphinxes at sunset.', { images: 1 }),
        ],
      },
      {
        city: 'luxor',
        activities: [
          visit('Felucca on the Nile', 'One-hour sail to Banana Island.'),
        ],
        budgets: [
          { category: 'in_city_transport', amount: 200, currency: 'EGP' },
        ],
      },
      {
        city: 'luxor',
        activities: [visit('Hatshepsut Temple', 'Deir el-Bahari terraces.')],
      },
    ],
    transport: {
      onDay: 3,
      mode: 'train',
      from: 'cairo',
      to: 'luxor',
      amount: 600,
      currency: 'EGP',
    },
  });
  it.I3 = await itinerary('u1', {
    title: 'Sixty days across Egypt',
    countries: ['EG'],
    start: 40,
    public: true,
    days: Array.from({ length: 60 }, (_, i) => ({
      city: i < 30 ? 'cairo' : 'luxor',
    })),
  });
  const cloned = await as.u2.send('POST', `/api/itineraries/${it.I3}/clone`);
  expectStatus(cloned, [201], 'U2 clones I3');
  it.I3c = idOf(cloned);
  // I4: food 500 + accommodation 2,000 + local transport 300 + activity 700 + intercity 1,000 = 4,500 EGP.
  it.I4 = await itinerary('u1', {
    title: 'Budget check: Cairo to Luxor',
    countries: ['EG'],
    start: 14,
    days: [
      {
        city: 'cairo',
        activities: [
          visit('Nile dinner cruise', 'Dinner and a show on the Nile.', {
            cost: 700,
            currency: 'EGP',
          }),
        ],
        budgets: [
          { category: 'food', amount: 500, currency: 'EGP' },
          { category: 'accommodation', amount: 2000, currency: 'EGP' },
          { category: 'in_city_transport', amount: 300, currency: 'EGP' },
        ],
      },
      { city: 'luxor' },
    ],
    transport: {
      onDay: 2,
      mode: 'train',
      from: 'cairo',
      to: 'luxor',
      amount: 1000,
      currency: 'EGP',
    },
  });
  // I5: food 1,000 EGP + one activity of 50 USD.
  it.I5 = await itinerary('u1', {
    title: 'Mixed currencies in Luxor',
    countries: ['EG'],
    start: 18,
    days: [
      {
        city: 'luxor',
        activities: [
          visit('Hot air balloon', 'Sunrise flight over the West Bank.', {
            cost: 50,
            currency: 'USD',
          }),
        ],
        budgets: [{ category: 'food', amount: 1000, currency: 'EGP' }],
      },
    ],
  });
  it.I6 = await itinerary('u5', {
    title: 'A weekend in Cairo',
    countries: ['EG'],
    start: 3,
    public: true,
    days: [
      {
        city: 'cairo',
        activities: [visit('Al-Azhar Park', 'Sunset over the old city.')],
      },
      {
        city: 'cairo',
        activities: [
          visit('Islamic Cairo walk', 'Al-Muizz Street and its mosques.'),
        ],
      },
    ],
  });
  it.I7 = await itinerary('u2', {
    title: 'Dubai stopover',
    countries: ['AE'],
    start: 20,
    public: true,
    days: [
      {
        city: 'dubai',
        activities: [
          visit('Burj Khalifa Observation Deck', 'Book the sunset slot.'),
        ],
      },
      {
        city: 'dubai',
        activities: [visit('Dubai Creek', 'Abra ride and the souks.')],
      },
    ],
  });
  log('itineraries: I1-I7 and I3c (60 days, cloned by U2)');

  // ---------- Posts P1-P16, comments, likes ----------
  async function post(
    who: string,
    p: {
      title: string;
      body: string;
      status: 'draft' | 'published';
      tags: string[];
      images?: number;
    },
  ) {
    const res = await as[who].send('POST', '/api/posts', {
      title: p.title,
      body: p.body,
      status: p.status,
      tags: p.tags,
    });
    expectStatus(res, [201], `post "${p.title}"`);
    const id = idOf(res);
    for (let i = 1; i <= (p.images ?? 0); i++) {
      const form = new FormData();
      form.append('image', png(`post-${i}.png`, 60 + i));
      expectStatus(
        await as[who].send('POST', `/api/posts/${id}/images`, undefined, form),
        [201],
        `"${p.title}" image`,
      );
    }
    return id;
  }
  async function comment(who: string, postId: string, text: string) {
    const res = await as[who].send('POST', `/api/posts/${postId}/comments`, {
      text,
    });
    expectStatus(res, [201], `comment by ${who}`);
    // 201 with no body (openapi.yaml): the newest comment of this person on this post.
    const created = await col('comments').findOne(
      { post: new Types.ObjectId(postId), author: userId[who] },
      { sort: { createdAt: -1 } },
    );
    return String(created!._id);
  }
  async function like(who: string, postId: string) {
    expectStatus(
      await as[who].send('POST', `/api/posts/${postId}/like`),
      [200, 201],
      `like by ${who}`,
    );
  }
  const p: Record<string, string> = {};
  const c: Record<string, string> = {};
  p.P1 = await post('u1', {
    title: 'Packing list for Luxor',
    body: 'Draft: hat, sunscreen, light scarf, cash for tips.',
    status: 'draft',
    tags: ['packing', 'egypt'],
    images: 1,
  });
  p.P2 = await post('u1', {
    title: 'Sailing the Nile from Cairo',
    body: 'Two weeks on and along the Nile: what worked, what to skip, and where to eat.',
    status: 'published',
    tags: ['egypt', 'nile'],
    images: 2,
  });
  c.C1 = await comment(
    'u2',
    p.P2,
    'Great tips, saving this for my trip in March!',
  );
  await like('u2', p.P2);
  c.C2 = await comment(
    't04',
    p.P2,
    'Buy cheap tours from my page, best prices guaranteed!!!',
  );
  c.U5onP2 = await comment(
    'u5',
    p.P2,
    'The felucca part brought back memories.',
  );
  p.P3 = await post('u2', {
    title: 'My first week in Dubai',
    body: 'The metro is easy and the old town is worth a whole day.',
    status: 'published',
    tags: ['dubai'],
  });
  c.C3 = await comment('t05', p.P3, 'Did you try the abra across the creek?');
  const likers = TRAVELLERS.map((t) => t.key).filter(
    (k) => k !== 'u3' && k !== 'u4',
  );
  for (const lp of LUXOR_POSTS) {
    const id = await post(lp.author, {
      title: lp.title,
      body: `${lp.title}. Notes from my last trip to Luxor, with prices from this season.`,
      status: 'published',
      tags: ['luxor'],
    });
    p[lp.key] = id;
    const others = likers.filter((k) => k !== lp.author);
    await comment(others[0], id, 'Thanks, very useful for Luxor.');
    for (const k of others.slice(0, lp.score - 1)) await like(k, id);
  }
  // P13 and P14 have the same score; P13 is older.
  await col('posts').updateOne(
    { _id: new Types.ObjectId(p.P13) },
    { $set: { createdAt: new Date(Date.now() - 3 * DAY_MS) } },
  );
  p.P15 = await post('u5', {
    title: 'Coffee spots in Downtown Cairo',
    body: 'Five small cafes worth the detour.',
    status: 'published',
    tags: ['cairo'],
  });
  p.P16 = await post('u6', {
    title: 'Riyadh in winter',
    body: 'Mild days and cold evenings: pack a jacket.',
    status: 'published',
    tags: ['riyadh'],
  });
  log('posts: P1-P16 with C1/L1, C2, C3 and scores on P4-P14');

  // ---------- Reports REP1-REP4 (by different people) ----------
  const reports = [
    { key: 'REP1', by: 'u2', contentType: 'post', contentId: p.P5 },
    { key: 'REP2', by: 't09', contentType: 'comment', contentId: c.C2 },
    { key: 'REP3', by: 'u7', contentType: 'review', contentId: reviewId.t01 },
    { key: 'REP4', by: 'u1', contentType: 'itinerary', contentId: it.I7 },
  ];
  for (const r of reports) {
    expectStatus(
      await as[r.by].send('POST', '/api/reports', {
        contentType: r.contentType,
        contentId: r.contentId,
        reason: `Please check this ${r.contentType}: it looks like spam or is misleading.`,
      }),
      [201],
      `report ${r.key}`,
    );
  }

  // ---------- U3 suspended (audit LOG1), FX1 rates cached today ----------
  expectStatus(
    await admin.send(
      'PATCH',
      `/api/admin/accounts/${String(userId.u3)}/suspend`,
      {
        reason: 'Repeated spam in comments.',
      },
    ),
    [200],
    'suspend U3',
  );
  expectStatus(
    await as.u1.send(
      'GET',
      `/api/itineraries/${it.I5}/budget-summary?currency=USD`,
    ),
    [200],
    'FX1 budget summary of I5 in USD',
  );

  // U4: the lock expires after 15 minutes, so it is applied by `npm run seed:eval:live`.
  return writeOutput({
    date,
    password,
    providerId,
    flightId,
    roomId,
    fb,
    hb,
    it,
    p,
    c,
    reviewId,
  });
}

/** U4 lock, S1 idle session, HOLD-F5 and FX1 (today's rates): run right before the slot. */
export async function applyLive(options: {
  baseUrl: string;
  db: Connection;
  password: string;
}) {
  const { baseUrl, db, password } = options;
  const col = (name: string) => db.collection(name);
  const lines: string[] = [];
  const u = async (key: string) =>
    (await col('users').findOne({ email: emailOf(key) }))!;
  if (!(await col('users').findOne({ email: emailOf('u1') }))) {
    throw new Error(
      'No evaluation data: run npm run seed:eval -- --date YYYY-MM-DD first.',
    );
  }

  // U4: 5 failed logins through the real API (ACC-S03); the lock lasts 15 minutes.
  const u4 = await u('u4');
  await col('users').updateOne(
    { _id: u4._id },
    { $set: { failedLoginAttempts: 0, lockUntil: null } },
  );
  for (let i = 0; i < 5; i++) {
    await new Session(baseUrl).send('POST', '/api/auth/login', {
      email: emailOf('u4'),
      password: 'Wrong-password-1',
    });
  }
  const locked = await col('users').findOne({ _id: u4._id });
  if (
    !(locked?.lockUntil instanceof Date) ||
    locked.lockUntil.getTime() <= Date.now()
  ) {
    throw new Error('U4 did not get locked.');
  }
  lines.push(`U4 locked until ${locked.lockUntil.toISOString()} (15 minutes)`);

  // HOLD-F5: a Pending Payment hold on F5 by U1 (expires after 10 minutes).
  const u1 = (await logIn(baseUrl, emailOf('u1'), password))!;
  const f5 = (await col('flights').findOne({ flightNumber: 'LTA501' }))!;
  const hold = await u1.send('POST', '/api/flight-bookings/hold', {
    segments: [{ flightId: String(f5._id), cabinClass: 'economy' }],
    passengers: [
      {
        type: 'adult',
        fullName: 'Mona Hassan',
        dateOfBirth: '1994-03-15',
        passportNumber: 'A10000000',
      },
    ],
  });
  expectStatus(hold, [201], 'HOLD-F5');
  lines.push(
    `HOLD-F5: U1 hold ${idOf(hold)} on F5 LTA501 (Pending Payment, 10 minutes)`,
  );

  // FX1: today's rates cached (EGP and USD), through the budget summary of I5.
  const i5 = (await col('itineraries').findOne({
    title: 'Mixed currencies in Luxor',
  }))!;
  expectStatus(
    await u1.send(
      'GET',
      `/api/itineraries/${String(i5._id)}/budget-summary?currency=USD`,
    ),
    [200],
    'FX1',
  );
  const rates = await col('exchangerates').findOne(
    {},
    { sort: { fetchedDate: -1 } },
  );
  lines.push(
    `FX1: rates cached for ${String(rates?.fetchedDate)} (rate date ${String(rates?.rateDate)})`,
  );

  // S1: every U2 session idle for 31 minutes (ACC-S06). Log in as U2 in a browser BEFORE running
  // this; its next request then gets 401 and the login page. The cookie below is a second session.
  const u2 = await u('u2');
  const fresh = (await logIn(baseUrl, emailOf('u2'), password))!;
  const idle = new Date(Date.now() - 31 * 60_000);
  const r = await col('sessions').updateMany(
    { userId: u2._id, revokedAt: null },
    {
      $set: { lastActivityAt: idle, expiresAt: new Date(Date.now() - 60_000) },
    },
  );
  lines.push(
    `S1: ${r.modifiedCount} U2 session(s) idle since ${idle.toISOString()}; ` +
      'their next request gets 401 (MongoDB TTL index removes an expired session within a minute, as for any idle session)',
  );
  lines.push(
    `S1 cookie (idle session, for Swagger/curl): ${fresh.cookieHeader()}`,
  );
  return lines;
}

/** Deletes everything except the reference data, the exchange-rate cache and the admin. */
export async function wipe(db: Connection): Promise<string[]> {
  const lines: string[] = [];
  for (const { name } of await db.db!.listCollections().toArray()) {
    if (KEPT_COLLECTIONS.includes(name) || name.startsWith('system.')) continue;
    const filter = name === 'users' ? { role: { $ne: 'admin' } } : {};
    const res = await db.collection(name).deleteMany(filter);
    if (res.deletedCount) lines.push(`deleted ${name}: ${res.deletedCount}`);
  }
  return lines;
}

function writeOutput(o: {
  date: string;
  password: string;
  providerId: Record<string, string>;
  flightId: Record<string, string>;
  roomId: Record<string, string>;
  fb: Record<string, string>;
  hb: Record<string, string>;
  it: Record<string, string>;
  p: Record<string, string>;
  c: Record<string, string>;
  reviewId: Record<string, string>;
}): string {
  const d = (n: number) => addDays(o.date, n);
  const tz = (iata: string) =>
    ({
      CAI: 'Africa/Cairo',
      LXR: 'Africa/Cairo',
      DXB: 'Asia/Dubai',
      RUH: 'Asia/Riyadh',
      FRA: 'Europe/Berlin',
      LHR: 'Europe/London',
      JFK: 'America/New_York',
    })[iata]!;
  const utc = (local: string, zone: string) =>
    DateTime.fromISO(local, { zone })
      .toUTC()
      .toFormat("yyyy-MM-dd HH:mm 'UTC'");
  const rows = (pairs: [string, string][]) =>
    pairs.map(([k, v]) => `| ${k} | ${v} |`).join('\n');
  const f7 = FLIGHTS.find((f) => f.key === 'F7')!;
  const lines = [
    `# Evaluation seed output (D = ${o.date})`,
    '',
    'Private: accounts and passwords for the evaluator. Do not commit (git-ignored).',
    '',
    `Every account below logs in with the password: \`${o.password}\``,
    '',
    '| Seed ID | Email | Role |',
    '|---|---|---|',
    `| A1 | ${process.env.ADMIN_EMAIL ?? ''} (ADMIN_PASSWORD in backend/.env) | admin |`,
    ...TRAVELLERS.map(
      (t) =>
        `| ${t.key.toUpperCase().startsWith('U') ? t.key.toUpperCase() : '-'} | ${emailOf(t.key)} | ${t.role} |`,
    ),
    ...MODERATORS.map(
      (m) =>
        `| ${m.key === 'm6' ? '-' : m.key.toUpperCase()} | ${emailOf(m.key)} | ${m.name} (${m.provider}) |`,
    ),
    '',
    '## Rows',
    '',
    '| Seed ID | What |',
    '|---|---|',
    rows([
      ...AIRLINES.map((a): [string, string] => [
        a.key,
        `${a.name} (${a.code}) id ${o.providerId[a.key]}`,
      ]),
      ...HOTELS.map((h): [string, string] => [
        h.key,
        `${h.name}, ${h.cityId} id ${o.providerId[h.key]}`,
      ]),
      ...FLIGHTS.map((f): [string, string] => [
        f.key,
        `${f.number} ${f.from}->${f.to} ${f.key === 'F6' ? 'departed 2 days before the seed day' : `${d(f.day)} ${f.key === 'F4' ? F4_CHANGED.dep : f.dep} local`} id ${o.flightId[f.key]}`,
      ]),
      ...ROOMS.filter((r) => r.hotel === 'H1').map((r): [string, string] => [
        r.key,
        `room ${r.roomNumber}, ${r.pricePerNight / 100} EGP/night, id ${o.roomId[r.key]}`,
      ]),
      ...Object.entries(o.fb).map(([k, v]): [string, string] => [
        k,
        `flight booking id ${v}`,
      ]),
      ...Object.entries(o.hb).map(([k, v]): [string, string] => [
        k,
        `hotel booking id ${v}`,
      ]),
      ...Object.entries(o.it).map(([k, v]): [string, string] => [
        k,
        `itinerary id ${v}`,
      ]),
      ...Object.entries(o.p).map(([k, v]): [string, string] => [
        k,
        `post id ${v}`,
      ]),
      ...Object.entries(o.c).map(([k, v]): [string, string] => [
        k,
        `comment id ${v}`,
      ]),
      [
        'RV1',
        `11 reviews on H1; U5's review id ${o.reviewId.u5}; REP3 reports ${o.reviewId.t01}`,
      ],
    ]),
    '',
    '## Notes for the evaluator',
    '',
    `- EMPTY: no flights ${EMPTY_SEARCH.from} -> ${EMPTY_SEARCH.to} on ${d(EMPTY_SEARCH.day)}.`,
    `- F7 ${f7.number} ${f7.from} -> ${f7.to}: departs ${d(f7.day)} ${f7.dep} ${tz(f7.from)} = ${utc(`${d(f7.day)}T${f7.dep}`, tz(f7.from))}; arrives ${d(f7.day + f7.arrDays)} ${f7.arr} ${tz(f7.to)} = ${utc(`${d(f7.day + f7.arrDays)}T${f7.arr}`, tz(f7.to))}.`,
    '- FB3 cancelled on D: refund 500 EGP (3-day tier, 50%). HB4 cancelled on D: refund 450 EGP.',
    '- Luxor (city luxor, airport LXR, Africa/Cairo) was added to the reference data: the official datasets have no Luxor.',
    '- Right before the slot: `npm run seed:eval:live` (U4 lock, S1 idle session, HOLD-F5, FX1).',
    '- After the evaluation: `npm run seed:eval:reset -- --date <next D> --yes`.',
    '',
  ];
  const file = join(__dirname, '..', '..', 'seed-eval-output.md');
  writeFileSync(file, lines.join('\n'));
  return file;
}

// ---------- CLI: starts the application in this process, like seed-demo.ts ----------
if (require.main === module) {
  void (async () => {
    const envFile = join(__dirname, '..', '..', '.env');
    if (existsSync(envFile)) process.loadEnvFile(envFile);
    let args: Args;
    try {
      args = parseArgs(process.argv.slice(2), todayUtc());
    } catch (err) {
      console.error((err as Error).message);
      process.exit(1);
    }
    const password =
      process.env.EVAL_PASSWORD || process.env.DEMO_PASSWORD || '';
    if (!/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(password)) {
      console.error(
        'Set EVAL_PASSWORD (or DEMO_PASSWORD) in backend/.env: at least 8 characters with a letter and a digit.',
      );
      process.exit(1);
    }
    if (args.mode === 'reset' && !args.yes) {
      console.error(
        'The reset deletes ALL data except reference data and the admin. Add --yes to confirm.',
      );
      process.exit(1);
    }
    const stripeKey = process.env.STRIPE_SECRET_KEY ?? '';
    let webhookSecret = '';
    if (args.mode !== 'live') {
      try {
        webhookSecret = execFileSync(
          'stripe',
          ['listen', '--print-secret', '--api-key', stripeKey],
          { encoding: 'utf8' },
        ).trim();
      } catch {
        webhookSecret = '';
      }
      if (!webhookSecret.startsWith('whsec_')) {
        console.error(
          'The Stripe CLI and a test STRIPE_SECRET_KEY are needed (real Stripe payments, STR).',
        );
        process.exit(1);
      }
      process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;
    }
    const app = await NestFactory.create(AppModule, {
      rawBody: true,
      // Errors only: without the website running, every change logs a revalidation warning.
      logger: ['error'],
    });
    configureApp(app);
    if (webhookSecret)
      app.get(ConfigService).set('STRIPE_WEBHOOK_SECRET', webhookSecret);
    await app.listen(0, '127.0.0.1');
    const port = ((app.getHttpServer() as Server).address() as AddressInfo)
      .port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const db = app.get<Connection>(getConnectionToken());
    let listener: ChildProcess | undefined;
    try {
      if (args.mode === 'live') {
        console.log((await applyLive({ baseUrl, db, password })).join('\n'));
        return;
      }
      if (args.mode === 'reset') {
        console.log(`Database ${db.name}:`);
        console.log((await wipe(db)).join('\n') || 'nothing to delete');
      }
      listener = await forwardStripeWebhook(stripeKey, port);
      if (!listener) throw new Error('stripe listen did not start.');
      const flights = app.get(FlightBookingLifecycleService);
      const hotels = app.get(HotelBookingLifecycleService);
      const status = app.get(FlightStatusJob);
      const file = await seedEval({
        baseUrl,
        db,
        adminEmail: process.env.ADMIN_EMAIL ?? '',
        adminPassword: process.env.ADMIN_PASSWORD ?? '',
        password,
        date: args.date!,
        jobs: {
          expireFlightHolds: () => flights.expireHolds(),
          expireHotelHolds: () => hotels.expireHolds(),
          markDeparted: () => status.markDeparted(),
          completeFlights: () => flights.completeDeparted(),
          completeStays: () => hotels.completeStays(),
        },
      });
      console.log(
        `Evaluation data ready for D = ${args.date}. Accounts and ids: ${file}`,
      );
      console.log('Right before the slot run: npm run seed:eval:live');
    } catch (err) {
      console.error((err as Error).message);
      process.exitCode = 1;
    } finally {
      listener?.kill();
      await app.close();
    }
  })();
}
