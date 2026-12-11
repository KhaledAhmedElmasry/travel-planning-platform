// FLT-09 / HTL-10: the refund % of the tier with the highest threshold that does not exceed the days left; 0 when none applies.
export function pickTier(tiers: { daysBefore: number; refundPercentage: number }[], days: number): number {
  const fit = tiers.filter((t) => t.daysBefore <= days).sort((a, b) => b.daysBefore - a.daysBefore)[0];
  return fit ? fit.refundPercentage : 0;
}
