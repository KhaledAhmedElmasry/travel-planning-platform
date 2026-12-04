import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CancellationTierDto } from './cancellation-policy.dto';

// FLT-09 (Excel Mandatory): "each with a unique days-before-departure threshold (integer >=0) and a refund
// percentage (0-100%)". Whole percentages only = the team leader's 26 Nov rule already used by the dashboard
// (tiers-editor.tsx); the backend follows it so both sides accept the same tiers (Q0, F-fe-airline-3).
const errorsOf = (refundPercentage: unknown) =>
  validateSync(
    plainToInstance(CancellationTierDto, { daysBefore: 7, refundPercentage }),
  ).flatMap((error) => Object.values(error.constraints ?? {}));

describe('CancellationTierDto refundPercentage', () => {
  it.each([0, 1, 50, 99, 100])('accepts the whole percentage %p', (pct) => {
    expect(errorsOf(pct)).toEqual([]);
  });

  it.each([12.5, 0.5, 99.99])('refuses the decimal percentage %p', (pct) => {
    expect(errorsOf(pct)).toEqual(['refundPercentage must be a whole number']);
  });

  it.each([-1, 101])('still refuses %p outside 0-100', (pct) => {
    expect(errorsOf(pct)).toEqual([
      'refundPercentage must be between 0 and 100',
    ]);
  });
});
