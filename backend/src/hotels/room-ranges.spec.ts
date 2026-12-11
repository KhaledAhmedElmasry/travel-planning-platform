import { BadRequestException } from '@nestjs/common';
import {
  addRange,
  isBookableFor,
  parseNight,
  parseNightRange,
  parseStay,
  subtractRange,
} from './room-ranges';

const d = (text: string) => new Date(`${text}T00:00:00.000Z`);
const r = (from: string, to: string) => ({ from: d(from), to: d(to) });
const iso = (ranges: { from: Date; to: Date }[]) =>
  ranges.map((x) => [
    x.from.toISOString().slice(0, 10),
    x.to.toISOString().slice(0, 10),
  ]);

// Source: Mandatory row 39 (HTL-05) "define non-overlapping date ranges when a room is bookable."
// Inclusive range ends and merging of touching ranges are not in source (Q0): agreed with Area 1,
// see schemas/room.schema.ts.
describe('addRange (HTL-05 non-overlapping bookable ranges)', () => {
  it('joins an overlapping range so no two ranges overlap', () => {
    expect(
      iso(
        addRange(
          [r('2027-03-01', '2027-03-05')],
          r('2027-03-04', '2027-03-09'),
        ),
      ),
    ).toEqual([['2027-03-01', '2027-03-09']]);
  });

  it('keeps a separate range apart, sorted by start (Q0)', () => {
    expect(
      iso(
        addRange(
          [r('2027-03-10', '2027-03-12')],
          r('2027-03-01', '2027-03-03'),
        ),
      ),
    ).toEqual([
      ['2027-03-01', '2027-03-03'],
      ['2027-03-10', '2027-03-12'],
    ]);
  });

  it('joins a range that touches the next day, 1-5 and 6-9 become 1-9 (Q0)', () => {
    expect(
      iso(
        addRange(
          [r('2027-03-01', '2027-03-05')],
          r('2027-03-06', '2027-03-09'),
        ),
      ),
    ).toEqual([['2027-03-01', '2027-03-09']]);
  });

  it('does not join a range with a one-day gap (Q0)', () => {
    expect(
      iso(
        addRange(
          [r('2027-03-01', '2027-03-05')],
          r('2027-03-07', '2027-03-09'),
        ),
      ),
    ).toEqual([
      ['2027-03-01', '2027-03-05'],
      ['2027-03-07', '2027-03-09'],
    ]);
  });
});

// Source: Mandatory row 39/40 (HTL-05) "edit a room's ... availability"; row 41 (HTL-06) "block date
// ranges for a room". Inclusive ends and splitting are Q0.
describe('subtractRange (removing availability / splitting a range)', () => {
  it('splits a range that contains the removed nights in two (Q0)', () => {
    expect(
      iso(
        subtractRange(
          [r('2027-03-01', '2027-03-10')],
          r('2027-03-04', '2027-03-06'),
        ),
      ),
    ).toEqual([
      ['2027-03-01', '2027-03-03'],
      ['2027-03-07', '2027-03-10'],
    ]);
  });

  it('removes a range completely covered by the cut', () => {
    expect(
      subtractRange(
        [r('2027-03-04', '2027-03-06')],
        r('2027-03-01', '2027-03-10'),
      ),
    ).toEqual([]);
  });

  it('leaves a range that does not overlap the cut unchanged', () => {
    expect(
      iso(
        subtractRange(
          [r('2027-03-01', '2027-03-03')],
          r('2027-03-04', '2027-03-06'),
        ),
      ),
    ).toEqual([['2027-03-01', '2027-03-03']]);
  });

  it('cutting the last night of a range keeps the earlier nights (Q0)', () => {
    expect(
      iso(
        subtractRange(
          [r('2027-03-01', '2027-03-05')],
          r('2027-03-05', '2027-03-05'),
        ),
      ),
    ).toEqual([['2027-03-01', '2027-03-04']]);
  });

  it('cutting the first night of a range keeps the later nights (Q0)', () => {
    expect(
      iso(
        subtractRange(
          [r('2027-03-01', '2027-03-05')],
          r('2027-03-01', '2027-03-01'),
        ),
      ),
    ).toEqual([['2027-03-02', '2027-03-05']]);
  });
});

// Source: Q0 (the request's date format and the 400 for an impossible date are not in source).
describe('parseNight / parseNightRange (Q0)', () => {
  it('parses a real date to 00:00 UTC', () => {
    expect(parseNight('2027-03-01', 'from').toISOString()).toBe(
      '2027-03-01T00:00:00.000Z',
    );
  });

  it('rejects 2027-02-30 with 400 naming the field', () => {
    expect(() => parseNight('2027-02-30', 'from')).toThrow(
      new BadRequestException('from is not a valid date: "2027-02-30".'),
    );
  });

  it('accepts a one-night range (from equals to)', () => {
    expect(iso([parseNightRange('2027-03-01', '2027-03-01')])).toEqual([
      ['2027-03-01', '2027-03-01'],
    ]);
  });

  it('rejects to before from with 400', () => {
    expect(() => parseNightRange('2027-03-02', '2027-03-01')).toThrow(
      new BadRequestException('Invalid dates: "to" must not be before "from".'),
    );
  });
});

// Source: Mandatory row 45 (HTL-11) "Check-out must be after check-in, and check-in cannot be in
// the past." and row 50 (HTL-18) "check-out after check-in and check-in not in the past". The
// messages use the plain words of HTL-11 (GEN-16 "understandable error messages"), not field names.
describe('parseStay (HTL-11 / HTL-18 date rules)', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2027-06-15T13:00:00.000Z'));
  });
  afterEach(() => jest.useRealTimers());

  it('rejects check-out equal to check-in', () => {
    expect(() => parseStay('2027-06-20', '2027-06-20')).toThrow(
      new BadRequestException('Check-out must be after check-in.'),
    );
  });

  it('rejects check-out before check-in', () => {
    expect(() => parseStay('2027-06-20', '2027-06-19')).toThrow(
      new BadRequestException('Check-out must be after check-in.'),
    );
  });

  it('rejects a check-in yesterday', () => {
    expect(() => parseStay('2027-06-14', '2027-06-16')).toThrow(
      new BadRequestException('Check-in cannot be in the past.'),
    );
  });

  it('accepts a check-in today and lists the nights check-in up to the day before check-out', () => {
    const stay = parseStay('2027-06-15', '2027-06-18');
    expect(stay.nights.map((n) => n.toISOString().slice(0, 10))).toEqual([
      '2027-06-15',
      '2027-06-16',
      '2027-06-17',
    ]);
  });
});

// Source: Mandatory row 45 (HTL-11) "active hotels that have at least that many rooms free";
// row 41 (HTL-06) "Deactivated rooms are excluded from search"; row 39 (HTL-05) bookable ranges;
// row 50 (HTL-18) "blocked range" rejects.
describe('isBookableFor', () => {
  const nights = [d('2027-03-02'), d('2027-03-03')];
  const open = [r('2027-03-01', '2027-03-10')];

  it('is bookable when active and every night is in an available range', () => {
    expect(isBookableFor({ active: true, availableRanges: open }, nights)).toBe(
      true,
    );
  });

  it('a room with no active flag counts as active', () => {
    expect(isBookableFor({ availableRanges: open }, nights)).toBe(true);
  });

  it('a deactivated room is not bookable', () => {
    expect(
      isBookableFor({ active: false, availableRanges: open }, nights),
    ).toBe(false);
  });

  it('a room with no available ranges is not bookable', () => {
    expect(isBookableFor({ active: true }, nights)).toBe(false);
  });

  it('one night outside the available ranges makes the stay not bookable', () => {
    expect(
      isBookableFor(
        { availableRanges: [r('2027-03-01', '2027-03-02')] },
        nights,
      ),
    ).toBe(false);
  });

  it('one blocked night makes the stay not bookable', () => {
    expect(
      isBookableFor(
        {
          availableRanges: open,
          blockedRanges: [r('2027-03-03', '2027-03-03')],
        },
        nights,
      ),
    ).toBe(false);
  });

  it('a blocked range outside the stay does not matter', () => {
    expect(
      isBookableFor(
        {
          availableRanges: open,
          blockedRanges: [r('2027-03-04', '2027-03-05')],
        },
        nights,
      ),
    ).toBe(true);
  });
});
