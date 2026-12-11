import { DateTime } from 'luxon';
import { Types } from 'mongoose';
import { CabinClass } from '../../common/enums';
import { FlightStatus } from '../../flights/schemas/flight.schema';
import { Rng, hashSeed, seedId } from './rng';
import { AIRLINE_PREFIXES, AIRLINE_SUFFIXES } from './text';
import { Doc, SliceContext, Tier, addDays } from './types';

// Airlines and flights of one slice (FLT-01, FLT-03, FLT-04, FLT-30). Flights get the same fields the
// API creates: UTC times, local departure date, time zones copied from the airport, cabins with
// total / booked / held counters (booked and held are filled in later by the bookings generator).

export interface AirlinePolicy {
  id: Types.ObjectId;
  name: string;
  code: string;
  extraBagPrice: number | null;
  maxExtraBagsPerPassenger: number;
  cancellationTiers: Tier[];
}

export interface FlightRef {
  doc: Doc;
  airline: AirlinePolicy;
}

export interface FlightsResult {
  airlines: Doc[];
  flights: Doc[];
  flightRefs: FlightRef[];
}

const TIER_SETS: Tier[][] = [
  [
    { daysBefore: 14, refundPercentage: 100 },
    { daysBefore: 7, refundPercentage: 50 },
    { daysBefore: 2, refundPercentage: 25 },
  ],
  [
    { daysBefore: 30, refundPercentage: 100 },
    { daysBefore: 10, refundPercentage: 60 },
    { daysBefore: 3, refundPercentage: 20 },
  ],
  [
    { daysBefore: 7, refundPercentage: 80 },
    { daysBefore: 1, refundPercentage: 30 },
  ],
  [{ daysBefore: 5, refundPercentage: 70 }],
];

const DEPARTURE_SLOTS = [
  '00:45',
  '02:30',
  '05:15',
  '06:40',
  '08:00',
  '09:25',
  '10:50',
  '12:10',
  '13:35',
  '14:55',
  '16:20',
  '17:45',
  '19:10',
  '20:30',
  '22:05',
  '23:30',
];

const CABIN_DEFAULTS: Record<
  CabinClass,
  { factor: number; freeBags: number; maxBagWeightKg: number }
> = {
  [CabinClass.Economy]: { factor: 1, freeBags: 1, maxBagWeightKg: 23 },
  [CabinClass.PremiumEconomy]: { factor: 1.7, freeBags: 2, maxBagWeightKg: 23 },
  [CabinClass.Business]: { factor: 3.2, freeBags: 2, maxBagWeightKg: 32 },
  [CabinClass.First]: { factor: 5.5, freeBags: 3, maxBagWeightKg: 32 },
};

// Airline codes of the seed: "L" + 2 letters (676 codes). Flight numbers like LAB123 match
// /^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/ (FLT-03).
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export function airlineCode(globalIndex: number): string {
  if (globalIndex >= LETTERS.length * LETTERS.length)
    throw new Error('Too many seeded airlines for the 3-letter code scheme.');
  return (
    'L' +
    LETTERS[Math.floor(globalIndex / LETTERS.length)] +
    LETTERS[globalIndex % LETTERS.length]
  );
}

// The same flying time for A-B and B-A (hours, 1.2 to 11).
export function flyingMinutes(a: string, b: string): number {
  const key = [a, b].sort().join('-');
  return 70 + (hashSeed(`route:${key}`) % 590);
}

export function generateFlights(ctx: SliceContext): FlightsResult {
  const { slice, sizes, ref, owners, today } = ctx;
  const rng = new Rng(`flights:${slice}`);
  const created = (daysAgo: number) => addDays(today, -daysAgo);

  // ----- airlines
  const airlines: Doc[] = [];
  const policies: AirlinePolicy[] = [];
  const usedNames = new Set<string>();
  for (let i = 0; i < sizes.airlines; i++) {
    const global = slice * sizes.airlines + i;
    let name = '';
    do {
      name = `${rng.pick(AIRLINE_PREFIXES)} ${rng.pick(AIRLINE_SUFFIXES)}`;
    } while (usedNames.has(name));
    usedNames.add(name);
    const extraBagPrice = rng.chance(0.85) ? rng.int(3, 12) * 1000 : null;
    const policy: AirlinePolicy = {
      id: seedId(`airline:${global}`),
      name,
      code: airlineCode(global),
      extraBagPrice,
      maxExtraBagsPerPassenger: extraBagPrice === null ? 0 : rng.int(1, 4),
      cancellationTiers: rng.pick(TIER_SETS),
    };
    policies.push(policy);
    const at = created(rng.int(100, 400));
    airlines.push({
      _id: policy.id,
      name: policy.name,
      code: policy.code,
      logoUrl: null,
      extraBagPrice: policy.extraBagPrice,
      maxExtraBagsPerPassenger: policy.maxExtraBagsPerPassenger,
      cancellationTiers: policy.cancellationTiers,
      active: true,
      createdAt: at,
      updatedAt: at,
      __v: 0,
    });
  }

  // Airlines of existing moderator accounts get a few extra flights too (read-only: not changed).
  const existing = owners.airlineModerators.map((m) => ({
    id: m.airline.id,
    name: m.airline.name,
    code: m.airline.code,
    extraBagPrice: m.airline.extraBagPrice,
    maxExtraBagsPerPassenger: m.airline.maxExtraBagsPerPassenger,
    cancellationTiers: m.airline.cancellationTiers,
  }));
  const existingFlights = Math.min(
    sizes.flights,
    existing.length * sizes.flightsPerExistingAirline,
  );

  // ----- flights
  const airports = ref.airports;
  const flights: Doc[] = [];
  const flightRefs: FlightRef[] = [];
  const counters = new Map<string, number>();
  if (airports.length < 2 || (policies.length === 0 && existing.length === 0))
    return { airlines, flights, flightRefs };

  for (let i = 0; i < sizes.flights; i++) {
    const own = i < existingFlights;
    const airline = own
      ? existing[i % existing.length]
      : policies[rng.int(0, policies.length - 1)];
    // Flight number: an own flight of an existing airline uses 7000+ so it does not clash with the
    // numbers its moderator already used; a seeded airline counts up from 100.
    const n = counters.get(airline.code) ?? 0;
    counters.set(airline.code, n + 1);
    const number = own
      ? `${airline.code}${7000 + slice * 100 + n}`
      : `${airline.code}${100 + n}`;

    const [from, to] = rng.sample(airports, 2);
    const minutes = flyingMinutes(from.iataCode, to.iataCode);
    const kind = rng.weighted([
      ['future', 90],
      ['departed', 8],
      ['cancelled', 2],
    ] as const);
    const offset =
      kind === 'departed'
        ? -rng.int(1, 60)
        : rng.int(1, kind === 'future' ? 120 : 90);
    const slot = rng.pick(DEPARTURE_SLOTS);
    const day = addDays(today, offset).toISOString().slice(0, 10);
    const dep = DateTime.fromISO(`${day}T${slot}`, { zone: from.timeZone });
    const departureAt = dep.toUTC().toJSDate();
    const arrivalAt = new Date(departureAt.getTime() + minutes * 60_000);

    const economyFare =
      Math.round((4500 + minutes * 38 + rng.int(0, 4000)) / 100) * 100;
    const classes: CabinClass[] = [CabinClass.Economy];
    if (rng.chance(0.7)) classes.push(CabinClass.PremiumEconomy);
    if (rng.chance(0.8)) classes.push(CabinClass.Business);
    if (rng.chance(0.3)) classes.push(CabinClass.First);
    const flightId = seedId(`flight:${slice}:${i}`);
    const cabins = classes.map((cabinClass) => {
      const d = CABIN_DEFAULTS[cabinClass];
      const total =
        cabinClass === CabinClass.Economy
          ? rng.int(90, 220)
          : cabinClass === CabinClass.PremiumEconomy
            ? rng.int(20, 40)
            : cabinClass === CabinClass.Business
              ? rng.int(8, 30)
              : rng.int(4, 8);
      return {
        _id: seedId(`cabin:${slice}:${i}:${cabinClass}`),
        cabinClass,
        total,
        booked: 0,
        held: 0,
        price: Math.round((economyFare * d.factor) / 100) * 100,
        freeBags: d.freeBags,
        maxBagWeightKg: d.maxBagWeightKg,
      };
    });
    const at = created(rng.int(10, 90));
    const doc: Doc = {
      _id: flightId,
      airlineId: airline.id,
      flightNumber: number,
      departureAirport: from.iataCode,
      arrivalAirport: to.iataCode,
      departureTimeZone: from.timeZone,
      arrivalTimeZone: to.timeZone,
      departureAt,
      arrivalAt,
      departureDate: day,
      status:
        kind === 'departed'
          ? FlightStatus.Departed
          : kind === 'cancelled'
            ? FlightStatus.Cancelled
            : FlightStatus.Scheduled,
      cabins,
      cancelledAt: kind === 'cancelled' ? created(rng.int(1, 5)) : null,
      createdAt: at,
      updatedAt: at,
      __v: 0,
    };
    flights.push(doc);
    flightRefs.push({ doc, airline });
  }
  return { airlines, flights, flightRefs };
}
