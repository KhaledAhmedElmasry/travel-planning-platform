import { Types } from 'mongoose';
import { Collections, Doc } from './types';

// Writes the generated documents. Additive only: it never updates or deletes. A document whose
// _id already exists (an earlier run) is skipped; a document that would break another unique
// index (e.g. an airline code already in use) is skipped too, by insertMany({ ordered: false }).

// The few driver calls used, so a test can pass a fake.
export interface TargetCollection {
  findIds(ids: Types.ObjectId[]): Promise<Types.ObjectId[]>;
  insertMany(docs: Doc[], options: { ordered: false }): Promise<number>;
}

// Parents first, so a reader never sees a booking without its flight or hotel.
export const INSERT_ORDER = [
  'airlines',
  'flights',
  'hotels',
  'rooms',
  'itineraries',
  'posts',
  'comments',
  'likes',
  'flightbookings',
  'hotelbookings',
  'roomnights',
  'payments',
  'refunds',
  'reviews',
  'reports',
  'audit_logs',
  'favourites',
  'notifications',
];

export interface LoadResult {
  planned: number;
  inserted: number;
  existing: number;
  rejected: number;
}

export async function insertMissing(
  target: TargetCollection,
  docs: Doc[],
  batchSize = 1000,
): Promise<LoadResult> {
  const result: LoadResult = {
    planned: docs.length,
    inserted: 0,
    existing: 0,
    rejected: 0,
  };
  for (let from = 0; from < docs.length; from += batchSize) {
    const batch = docs.slice(from, from + batchSize);
    const present = new Set(
      (await target.findIds(batch.map((d) => d._id))).map((id) =>
        id.toHexString(),
      ),
    );
    const fresh = batch.filter((d) => !present.has(d._id.toHexString()));
    result.existing += batch.length - fresh.length;
    if (fresh.length === 0) continue;
    try {
      result.inserted += await target.insertMany(fresh, { ordered: false });
    } catch (error) {
      // 11000 = duplicate key on another unique index: the rest of the batch was still inserted.
      const e = error as { code?: number; insertedCount?: number };
      if (e.code !== 11000) throw error;
      const inserted = e.insertedCount ?? 0;
      result.inserted += inserted;
      result.rejected += fresh.length - inserted;
    }
  }
  return result;
}

export function plannedCounts(all: Collections): Array<[string, number]> {
  return INSERT_ORDER.map((name) => [name, all[name]?.length ?? 0]);
}
