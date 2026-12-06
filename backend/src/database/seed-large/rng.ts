import { createHash } from 'node:crypto';
import { Types } from 'mongoose';

// Deterministic randomness and ids for the large seed (npm run seed:large, GEN-12).
// Everything the seed generates comes from these helpers, so the same slice always produces the same
// documents and a second run can skip what already exists.

// mulberry32: a small seeded generator returning numbers in [0, 1).
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A number made from a text key, used to start one generator per document or per area.
export function hashSeed(key: string): number {
  return createHash('sha1').update(key).digest().readUInt32BE(0);
}

// Every id made by the large seed starts with these 2 bytes ("LG" in ASCII), so its documents are
// recognisable in any collection: { _id: { $gte: <4c47...00>, $lte: <4c47...ff> } }.
export const SEED_ID_PREFIX = '4c47';

// The same key always gives the same ObjectId (2 marker bytes + 10 bytes of the key's SHA-1).
export function seedId(key: string): Types.ObjectId {
  const hash = createHash('sha1').update(`seed-large:${key}`).digest('hex');
  return new Types.ObjectId(SEED_ID_PREFIX + hash.slice(0, 20));
}

export function isSeedId(id: Types.ObjectId): boolean {
  return id.toHexString().startsWith(SEED_ID_PREFIX);
}

export class Rng {
  private readonly next: () => number;

  constructor(key: string) {
    this.next = mulberry32(hashSeed(key));
  }

  float(): number {
    return this.next();
  }

  // Whole number from min to max, both included.
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  chance(probability: number): boolean {
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error('Cannot pick from an empty list.');
    return items[Math.floor(this.next() * items.length)];
  }

  // Picks by weight, e.g. weighted([['a', 70], ['b', 30]]).
  weighted<T>(entries: ReadonlyArray<readonly [T, number]>): T {
    const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
    let point = this.next() * total;
    for (const [value, weight] of entries) {
      point -= weight;
      if (point < 0) return value;
    }
    return entries[entries.length - 1][0];
  }

  // `count` different items (fewer if the list is shorter), in random order.
  sample<T>(items: readonly T[], count: number): T[] {
    const copy = [...items];
    const result: T[] = [];
    while (result.length < count && copy.length > 0) {
      result.push(copy.splice(Math.floor(this.next() * copy.length), 1)[0]);
    }
    return result;
  }
}
