// Pure helpers of seed-eval.ts (kept apart so tests do not load the application).

export const DAY_MS = 86_400_000;
// Collections kept by the reset: official reference data, the exchange-rate cache (FX1/FXF need
// older cached rates) and the admin account (only users with role admin survive).
export const KEPT_COLLECTIONS = [
  'countries',
  'cities',
  'airports',
  'attractions',
  'currencies',
  'exchangerates',
];

export type Mode = 'seed' | 'reset' | 'live';
export interface Args {
  mode: Mode;
  /** D, YYYY-MM-DD (not needed for live). */
  date?: string;
  yes: boolean;
}

/** Reads `seed|reset|live --date YYYY-MM-DD [--yes]`; throws a message for the console. */
export function parseArgs(argv: string[], today: string): Args {
  const mode = argv[0] as Mode;
  if (!['seed', 'reset', 'live'].includes(mode)) {
    throw new Error('Usage: seed-eval.ts seed|reset|live --date YYYY-MM-DD');
  }
  const at = argv.indexOf('--date');
  const date = at >= 0 ? argv[at + 1] : undefined;
  if (mode !== 'live') {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !isRealDate(date)) {
      throw new Error(
        'Give the evaluation date D: npm run seed:eval -- --date YYYY-MM-DD',
      );
    }
    if (date < today) {
      throw new Error(`The evaluation date ${date} is in the past.`);
    }
  }
  return { mode, date, yes: argv.includes('--yes') };
}

function isRealDate(date: string): boolean {
  return new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
}

/** YYYY-MM-DD plus a number of days. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}
