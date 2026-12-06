"use client";

// P-28 (ITN-18, ITN-21): the budget in the logged-in viewer's preferred currency (Q33 answer).
// The page is cached for every visitor (ISR) and fetched WITHOUT cookies, so its budget is as entered.
// This block asks GET /api/itineraries/public/{id} again in the browser, WITH the session cookie: the
// backend then converts the budget to the viewer's preferred currency. A guest gets convertedTotal
// null and sees nothing extra (Q-fe-ITN-2 answer "ISR + client block"; docs/RENDERING.md).
// Booking prices are never converted (PAY-04): the public view has none.
import { useEffect, useState } from "react";
import { BudgetAmount } from "@/components/app/budget-amount";
import { apiFetch } from "@/lib/api";
import { formatDay } from "@/lib/dates";
import { CATEGORY, type Category } from "./public-itinerary";

type Totals = Record<string, number>;
/** backend ConvertedBudgetSummary (only the fields this block shows). */
type Converted = {
  currency: string;
  rateDate: string;
  ratesNotice: string | null;
  totalsByCategory: Record<Category, Totals>;
  intercityTransport: Totals;
  grandTotal: Totals;
};

function Amounts({ totals }: { totals: Totals }) {
  return (
    <span className="flex flex-wrap justify-end gap-x-3">
      {Object.entries(totals).map(([currency, amount]) => (
        <BudgetAmount key={currency} amount={amount} currency={currency} />
      ))}
    </span>
  );
}

export function ViewerBudget({ itineraryId }: { itineraryId: string }) {
  const [converted, setConverted] = useState<Converted | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ budget: { convertedTotal: Converted | null } }>(
      `/api/itineraries/public/${encodeURIComponent(itineraryId)}`,
      { redirectOnAuthFail: false },
    )
      .then((it) => {
        if (!cancelled) setConverted(it.budget.convertedTotal);
      })
      .catch(() => {
        // The budget as entered is already on the page.
      });
    return () => {
      cancelled = true;
    };
  }, [itineraryId]);

  if (!converted || Object.keys(converted.grandTotal).length === 0) return null;
  const rows: [string, Totals][] = [
    ...(Object.keys(CATEGORY) as Category[]).map((c): [string, Totals] => [CATEGORY[c], converted.totalsByCategory[c] ?? {}]),
    ["Intercity transport", converted.intercityTransport] as [string, Totals],
  ].filter(([, t]) => Object.keys(t).length > 0);

  return (
    <section className="grid gap-2 border-t border-border pt-3">
      <h3 className="font-semibold">Converted to {converted.currency}</h3>
      <p className="text-sm text-muted-foreground">Exchange rates from {formatDay(converted.rateDate)}</p>
      {converted.ratesNotice && <p role="status" className="text-sm">{converted.ratesNotice}</p>}
      <table className="w-full text-sm">
        <thead className="sr-only">
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, t]) => (
            <tr key={label} className="border-t border-border">
              <th scope="row" className="py-2 text-left font-normal text-muted-foreground">{label}</th>
              <td className="py-2 text-right"><Amounts totals={t} /></td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-border font-semibold">
            <th scope="row" className="py-2 text-left">Grand total</th>
            <td className="py-2 text-right"><Amounts totals={converted.grandTotal} /></td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}
