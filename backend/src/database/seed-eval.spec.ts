import { addDays, KEPT_COLLECTIONS, parseArgs } from './seed-eval/args';
import { FLIGHTS, LUXOR_POSTS, REVIEWERS, ROOMS } from './seed-eval/data';
import { gradientPng } from './seed-eval/png';
import { checkImage } from '../uploads/image-rule';

// The evaluation seed itself runs against the real app and Stripe (npm run seed:eval); these tests
// cover its pure parts and the Seed List rules that are easy to break when editing data.ts.
describe('seed-eval', () => {
  describe('parseArgs', () => {
    const today = '2026-12-11';

    it('reads the mode, the evaluation date and --yes', () => {
      expect(
        parseArgs(['reset', '--date', '2026-12-12', '--yes'], today),
      ).toEqual({ mode: 'reset', date: '2026-12-12', yes: true });
    });

    it('needs no date for live', () => {
      expect(parseArgs(['live'], today)).toEqual({
        mode: 'live',
        date: undefined,
        yes: false,
      });
    });

    it.each([
      [['seed'], 'Give the evaluation date'],
      [['seed', '--date', '12-12-2026'], 'Give the evaluation date'],
      [['seed', '--date', '2026-02-30'], 'Give the evaluation date'],
      [['seed', '--date', '2026-12-10'], 'is in the past'],
      [['other'], 'Usage'],
    ])('refuses %j', (argv, message) => {
      expect(() => parseArgs(argv, today)).toThrow(message);
    });
  });

  it('adds days across a month and a year end', () => {
    expect(addDays('2026-12-30', 5)).toBe('2027-01-04');
    expect(addDays('2026-12-12', -13)).toBe('2026-11-29');
  });

  it('makes PNG images the upload rule accepts (GEN-08)', () => {
    const buffer = gradientPng(48, 32, [0, 0, 0], [255, 255, 255]);
    expect(
      checkImage(
        { mimetype: 'image/png', size: buffer.length, buffer },
        'The image',
      ),
    ).toBe('png');
  });

  it('keeps the reference data, the rate cache and never lists users (the admin is kept by filter)', () => {
    expect(KEPT_COLLECTIONS).toEqual(
      expect.arrayContaining([
        'countries',
        'cities',
        'airports',
        'attractions',
        'currencies',
        'exchangerates',
      ]),
    );
    expect(KEPT_COLLECTIONS).not.toContain('users');
  });

  describe('Seed List data', () => {
    const flight = (key: string) => FLIGHTS.find((f) => f.key === key)!;

    it('F1: CAI -> LXR on D+5, Economy 1,000 (1 bag, 23 kg) and Business 2,000', () => {
      const f1 = flight('F1');
      expect([f1.from, f1.to, f1.day]).toEqual(['CAI', 'LXR', 5]);
      expect(f1.cabins).toEqual([
        expect.objectContaining({
          cabinClass: 'economy',
          price: 100_000,
          freeBags: 1,
          maxBagWeightKg: 23,
        }),
        expect.objectContaining({ cabinClass: 'business', price: 200_000 }),
      ]);
    });

    it('F3 has exactly one Economy seat; F3, F4 and F5 are off the CAI-LXR route', () => {
      expect(flight('F3').cabins).toEqual([
        expect.objectContaining({ cabinClass: 'economy', seats: 1 }),
      ]);
      for (const key of ['F3', 'F4', 'F5']) {
        expect([flight(key).from, flight(key).to].sort()).not.toEqual([
          'CAI',
          'LXR',
        ]);
      }
    });

    it('F10 flies into CAI on D+5 and F11 back to the same origin on D+8', () => {
      expect([flight('F10').to, flight('F10').day]).toEqual(['CAI', 5]);
      expect([flight('F11').from, flight('F11').to, flight('F11').day]).toEqual(
        ['CAI', flight('F10').from, 8],
      );
    });

    it('H1 room prices match the Seed List (R1 1,000, R2 1,500, R3 1,200, R6/R7 2,000, R8 900)', () => {
      const price = (key: string) =>
        ROOMS.find((r) => r.key === key)!.pricePerNight / 100;
      expect(['R1', 'R2', 'R3', 'R6', 'R7', 'R8'].map(price)).toEqual([
        1000, 1500, 1200, 2000, 2000, 900,
      ]);
    });

    it('P4-P14: 11 authors, scores all different except P13 = P14', () => {
      expect(new Set(LUXOR_POSTS.map((p) => p.author)).size).toBe(11);
      const scores = LUXOR_POSTS.map((p) => p.score);
      expect(new Set(scores.slice(0, 9)).size).toBe(9);
      expect(scores[9]).toBe(scores[10]);
      expect(scores.slice(0, 9)).not.toContain(scores[9]);
    });

    it('RV1: 11 reviews from different people, one of them U5', () => {
      expect(new Set(REVIEWERS.map((r) => r.by)).size).toBe(11);
      expect(REVIEWERS.map((r) => r.by)).toContain('u5');
    });
  });
});
