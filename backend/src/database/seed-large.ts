// Large additive seed, run with: npm run seed:large -- --yes [--scale 2]
//
// Adds a lot of realistic data for performance checks and demos: airlines, flights, hotels, rooms,
// flight and hotel bookings with their payments, refunds and room nights, reviews, itineraries, blog
// posts, comments, likes, reports, audit logs, favourites and notifications. Related: GEN-12.
//
// Rules:
//   - It creates NO accounts and only READS the users collection. Run `npm run seed` and
//     `npm run seed:demo` first, so there are registered users (and moderators) to attach data to.
//   - It is additive: it never updates or deletes a document. Every id it makes starts with the bytes
//     4c47 ("LG"), so its documents are recognisable in every collection.
//   - It is idempotent: ids are derived from fixed keys, so running it again inserts only what is
//     missing. `--scale n` builds n "slices" (scale 1 = large, 10 = huge); a bigger scale later adds
//     only the new slices.
//   - It refuses to run without --yes, and prints only the database name, never the URI.
// Without --yes nothing is read or written (no connection is made).

import { existsSync } from 'fs';
import { join } from 'path';
import { connect, connection, disconnect, Types } from 'mongoose';
import { todayUtc } from '../hotel-bookings/stay-dates';
import { databaseNameOf, parseArgs } from './seed-large/args';
import { buildLargeSeed } from './seed-large/build';
import {
  INSERT_ORDER,
  TargetCollection,
  insertMissing,
  plannedCounts,
} from './seed-large/load';
import {
  ExistingAirline,
  ExistingHotel,
  LARGE_SIZES,
  Owners,
  ReferenceData,
  Tier,
  UserRef,
} from './seed-large/types';

const ENV_FILE = join(__dirname, '..', '..', '.env');
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set in backend/.env`);
  return value;
}

type Row = Record<string, unknown>;

async function readAll(name: string, filter: Row = {}): Promise<Row[]> {
  return connection
    .db!.collection(name)
    .find(filter)
    .sort({ _id: 1 })
    .toArray();
}

async function readReference(): Promise<ReferenceData> {
  const [cities, airports, attractions, countries] = await Promise.all([
    readAll('cities'),
    readAll('airports'),
    readAll('attractions'),
    readAll('countries'),
  ]);
  return {
    cities: cities.map((c) => ({
      cityId: String(c.cityId),
      name: String(c.name),
      countryCode: String(c.countryCode),
    })),
    airports: airports.map((a) => ({
      iataCode: String(a.iataCode),
      cityId: String(a.cityId),
      countryCode: String(a.countryCode),
      timeZone: String(a.timeZone),
    })),
    attractions: attractions.map((a) => ({
      attractionId: String(a.attractionId),
      name: String(a.name),
      cityId: String(a.cityId),
    })),
    countryCurrency: Object.fromEntries(
      countries.map((c) => [String(c.code), String(c.currency)]),
    ),
  };
}

function userRef(row: Row, fallbackCurrency: string): UserRef {
  return {
    id: row._id as Types.ObjectId,
    name: String(row.name),
    email: String(row.email),
    preferredCurrency:
      typeof row.preferredCurrency === 'string'
        ? row.preferredCurrency
        : fallbackCurrency,
  };
}

// Reads the accounts that already exist. Never writes to the users collection.
async function readOwners(currency: string): Promise<Owners> {
  const active = { status: 'active' };
  const users = (await readAll('users', { ...active, role: 'user' })).map((r) =>
    userRef(r, currency),
  );
  const admins = (await readAll('users', { ...active, role: 'admin' })).map(
    (r) => userRef(r, currency),
  );
  const airlineMods = await readAll('users', {
    ...active,
    role: 'airline_moderator',
    airlineId: { $ne: null },
  });
  const hotelMods = await readAll('users', {
    ...active,
    role: 'hotel_moderator',
    hotelId: { $ne: null },
  });
  const airlines = new Map(
    (
      await readAll('airlines', {
        _id: { $in: airlineMods.map((m) => m.airlineId) },
      })
    ).map((a) => [String(a._id), a]),
  );
  const hotels = new Map(
    (
      await readAll('hotels', { _id: { $in: hotelMods.map((m) => m.hotelId) } })
    ).map((h) => [String(h._id), h]),
  );
  return {
    users,
    admins,
    airlineModerators: airlineMods.flatMap((m) => {
      const a = airlines.get(String(m.airlineId));
      if (!a) return [];
      const airline: ExistingAirline = {
        id: a._id as Types.ObjectId,
        name: String(a.name),
        code: String(a.code),
        extraBagPrice: (a.extraBagPrice as number | null) ?? null,
        maxExtraBagsPerPassenger: Number(a.maxExtraBagsPerPassenger ?? 0),
        cancellationTiers: (a.cancellationTiers as Tier[] | undefined) ?? [],
      };
      return [{ user: userRef(m, currency), airline }];
    }),
    hotelModerators: hotelMods.flatMap((m) => {
      const h = hotels.get(String(m.hotelId));
      if (!h) return [];
      const hotel: ExistingHotel = {
        id: h._id as Types.ObjectId,
        name: String(h.name),
        cityId: String(h.cityId),
        countryCode: String(h.countryCode),
      };
      return [{ user: userRef(m, currency), hotel }];
    }),
  };
}

function target(name: string): TargetCollection {
  const collection = connection.db!.collection(name);
  return {
    async findIds(ids) {
      const found = await collection
        .find({ _id: { $in: ids } }, { projection: { _id: 1 } })
        .toArray();
      return found.map((d) => d._id);
    },
    async insertMany(docs, options) {
      const result = await collection.insertMany(docs, options);
      return result.insertedCount;
    },
  };
}

function table(rows: Array<[string, ...Array<string | number>]>): void {
  for (const [name, ...cells] of rows)
    console.log(
      `  ${name.padEnd(16)}${cells.map((c) => String(c).padStart(9)).join('')}`,
    );
}

async function seedLarge(): Promise<boolean> {
  const args = parseArgs(process.argv.slice(2));
  const uri = requireEnv('MONGODB_URI');
  const dbName = databaseNameOf(uri);
  console.log(`Target database: "${dbName}"   scale: ${args.scale}`);
  console.log(
    'Planned at most (per collection, before skipping what already exists):',
  );
  table(
    Object.entries({
      airlines: LARGE_SIZES.airlines,
      flights: LARGE_SIZES.flights,
      hotels: LARGE_SIZES.hotels,
      rooms: LARGE_SIZES.rooms,
      flightbookings: LARGE_SIZES.flightBookings,
      hotelbookings: LARGE_SIZES.hotelBookings,
      itineraries: LARGE_SIZES.itineraries,
      posts: LARGE_SIZES.posts,
      comments: LARGE_SIZES.comments,
      likes: LARGE_SIZES.likes,
      reports: LARGE_SIZES.reports,
      favourites: LARGE_SIZES.favourites,
      notifications: LARGE_SIZES.notifications,
    }).map(([name, count]) => [name, count * args.scale]),
  );
  console.log(
    'Plus payments, refunds, room nights, reviews and audit logs that follow from the bookings.',
  );
  if (!args.yes) {
    console.log(
      '\nNothing was done. Add --yes to run it: npm run seed:large -- --yes',
    );
    process.exitCode = 1;
    return false;
  }

  await connect(uri);
  if (connection.db!.databaseName !== dbName)
    throw new Error('The connected database does not match the planned one.');
  const currency = process.env.PLATFORM_CURRENCY || 'USD';
  const ref = await readReference();
  if (ref.cities.length === 0 || ref.airports.length < 2) {
    console.log(
      'No reference data found. Run `npm run seed` first. Nothing was added.',
    );
    return false;
  }
  const owners = await readOwners(currency);
  console.log(
    `Existing accounts: ${owners.users.length} users, ${owners.admins.length} admins, ` +
      `${owners.airlineModerators.length} airline moderators, ${owners.hotelModerators.length} hotel moderators.`,
  );
  if (owners.users.length === 0)
    console.log(
      'No registered users found (run `npm run seed:demo`): bookings, itineraries, blog, reviews, favourites and notifications are skipped. No accounts are created.',
    );
  if (owners.admins.length === 0)
    console.log(
      'No admin found (run `npm run seed`): reports are all left open and no audit logs are added.',
    );
  if (owners.airlineModerators.length === 0)
    console.log(
      'No airline moderator found: the seeded airlines have no moderator account.',
    );
  if (owners.hotelModerators.length === 0)
    console.log(
      'No hotel moderator found: the seeded hotels have no moderator account.',
    );

  const today = args.today
    ? new Date(`${args.today}T00:00:00.000Z`)
    : todayUtc();
  const all = buildLargeSeed({
    ref,
    owners,
    currency,
    today,
    scale: args.scale,
  });
  console.log(
    '\nInserting (existing documents are skipped, nothing is updated or deleted):',
  );
  const rows: Array<[string, ...Array<string | number>]> = [
    ['collection', 'planned', 'inserted', 'existing', 'rejected'],
  ];
  const planned = Object.fromEntries(plannedCounts(all));
  for (const name of INSERT_ORDER) {
    if ((planned[name] ?? 0) === 0) {
      rows.push([name, 0, 0, 0, 0]);
      continue;
    }
    const r = await insertMissing(target(name), all[name]);
    rows.push([name, r.planned, r.inserted, r.existing, r.rejected]);
    console.log(
      `  ${name}: ${r.inserted} inserted, ${r.existing} already there, ${r.rejected} rejected`,
    );
  }
  console.log('\nSummary');
  table(rows);
  return true;
}

seedLarge()
  .then((ran) =>
    console.log(ran ? 'Seed large finished.' : 'Seed large did not run.'),
  )
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => disconnect());
