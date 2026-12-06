// lib/format.ts: amountToCents, the amount a moderator types -> integer cents (PAY-04).
// Shared by the room form (HTL-03, HTL-05), the cabins editor (FLT-04, FLT-05) and the baggage policy form (FLT-08).
import { describe, expect, test } from "vitest";
import { amountToCents, formatDuration, noRefundBelowTiers } from "./format";

describe("amountToCents", () => {
  // source: Khaled decision 29 Nov "No raw cents anywhere" (the moderator types the amount, it is sent as integer cents);
  // Excel PAY-04 (money in integer cents); openapi CreateCabinRequest example price 25000 = 250.00
  test.each([
    ["250.00", 25000],
    ["270", 27000],
    ["30.00", 3000],
    ["30", 3000],
  ])("the amount %j is %i cents", (text, cents) => {
    expect(amountToCents(text)).toBe(cents);
  });

  // source: Khaled decision 29 Nov (as the room form: whole amounts, comma, spaces, float-safe)
  test.each([
    ["30,5", 3050],
    [" 12.34 ", 1234],
    ["0.29", 29],
    ["1.15", 115],
  ])("the amount %j is %i cents", (text, cents) => {
    expect(amountToCents(text)).toBe(cents);
  });

  // source: Excel FLT-04 "price (>0)", FLT-08 "price per extra bag (>0)", HTL-03 "price per night (>0)": the smallest amount
  test("the smallest amount 0.01 is 1 cent", () => {
    expect(amountToCents("0.01")).toBe(1);
  });

  // source: the room and baggage form message "Enter an amount above 0, with at most 2 decimals." (Khaled decision 29 Nov);
  // Excel FLT-04, FLT-08, HTL-03 price (>0). null means the form shows that message.
  test.each(["", "0", "0.00", "0.004", "-5", "30.123", "abc", "1e3", "99999999999999999999"])(
    "the text %j is not an amount above 0 with at most 2 decimals",
    (text) => {
      expect(amountToCents(text)).toBeNull();
    },
  );
});

describe("formatDuration", () => {
  // source: Excel GEN-17 (Mandatory row 105) consistent component styling on every page; FLT-17 "duration";
  // the format itself is not in source (Q0): hours and minutes, a zero part left out
  test.each([
    [215, "3h 35m"],
    [180, "3h"],
    [61, "1h 1m"],
    [60, "1h"],
    [59, "59m"],
    [1, "1m"],
  ])("%i minutes -> %s", (minutes, text) => {
    expect(formatDuration(minutes)).toBe(text);
  });
});

describe("noRefundBelowTiers", () => {
  // source: Excel FLT-09 "if no tier applies, the refund is 0%"; with no tiers the pages already say
  // "No refund on cancellation.", so there is no lowest threshold to name
  test("no tiers -> no 'less than' line", () => {
    expect(noRefundBelowTiers([], "check-in")).toBeNull();
  });
});
