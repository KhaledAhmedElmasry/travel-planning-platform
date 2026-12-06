// Formatting helpers used by the kit components. Pages should use the components
// (<Price>, <BudgetAmount>, <LocalTime>) instead of calling these directly.

/**
 * Booking money from the backend is an integer number of cents in the platform
 * currency (PAY-04, openapi). 12000 + "USD" -> "$120.00".
 */
export function formatCents(cents: number, currency: string): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
  }).format(cents / 100);
}

/**
 * The amount a moderator types -> integer cents (PAY-04), as the room and baggage forms do.
 * "30.5" -> 3050, "30,5" -> 3050; null unless it is above 0 with at most 2 decimals.
 */
export function amountToCents(value: string): number | null {
  const text = value.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return cents > 0 && Number.isSafeInteger(cents) ? cents : null;
}

/**
 * Itinerary budgets are decimals in any supported currency (ITN-14, ITN-18).
 * 1234.5 + "EGP" -> "EGP 1,234.50".
 */
export function formatAmount(amount: number, currency: string): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    currencyDisplay: "code",
  }).format(amount);
}

/**
 * A moment stored in UTC shown in an airport's own time zone (GEN-06, FLT-17).
 * ("2027-03-01T06:40:00Z", "Africa/Cairo") -> { time: "08:40", date: "Mon, 1 Mar", zone: "GMT+2" }
 */
export function formatLocal(iso: string, timeZone: string) {
  const date = new Date(iso);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(date);
  const zone =
    new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "shortOffset" })
      .formatToParts(date)
      .find((part) => part.type === "timeZoneName")?.value ?? timeZone;
  return { time, date: day, zone };
}

/** "2026-11-12T10:00:00Z" -> "12 Nov 2026" (dates in lists and tables), in the runtime's time zone unless one is given. */
export function formatDate(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  }).format(new Date(iso));
}

/** Flight duration, one format on every page (GEN-17): 215 -> "3h 35m", 180 -> "3h", 45 -> "45m". */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** 754 seconds -> "12:34" (hold countdown). */
export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

/**
 * FLT-09 / HTL-10: below the lowest tier threshold no tier applies, so the refund is 0%.
 * [{daysBefore: 7}, {daysBefore: 2}] + "check-in" -> "Less than 2 days before check-in: no refund";
 * null with no tiers or a 0-day tier (some tier then always applies).
 */
export function noRefundBelowTiers(tiers: { daysBefore: number }[], until: string): string | null {
  if (tiers.length === 0) return null;
  const lowest = Math.min(...tiers.map((t) => t.daysBefore));
  return lowest > 0 ? `Less than ${lowest} days before ${until}: no refund` : null;
}
