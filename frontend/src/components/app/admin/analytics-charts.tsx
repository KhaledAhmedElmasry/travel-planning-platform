"use client";

// AnalyticsCharts
// Part: T7 Admin dashboard
// Requirements: BON-01 (Bonus)
// Used by: admin/analytics
// Spec: MILESTONE2_FRONTEND_SPEC.md sections 3 and 6. Build it from kit parts (design-system/yallaway/MASTER.md 6.2).
import { BarChart } from "@/components/app/bar-chart";
import { formatCents } from "@/lib/format";

type ProviderType = "airline" | "hotel";

export type AnalyticsChartItem = {
  providerId: string;
  providerName: string;
  providerType: ProviderType;
  totalBookings: number;
  totalRevenue: number;
};

type AnalyticsChartsProps = {
  items: AnalyticsChartItem[];
  currency: string;
  // `{}` when no from/to date was chosen (Khaled decision 1 Dec 2026: shown as "All dates").
  period: { from?: string; to?: string };
  totalRevenue: number;
  page: number;
  total: number;
};

// Khaled decision 1 Dec 2026: "X to Y", "From X", "Until Y", or "All dates" when no date was chosen.
function periodLabel({ from, to }: AnalyticsChartsProps["period"]) {
  if (from && to) return `${from} to ${to}`;
  if (from) return `From ${from}`;
  if (to) return `Until ${to}`;
  return "All dates";
}

export function AnalyticsCharts({ items, currency, period, totalRevenue, page, total }: AnalyticsChartsProps) {
  const formatBookings = (value: number) => value.toLocaleString("en-US");
  const formatRevenue = (cents: number) => `${formatCents(cents, currency)} ${currency}`;
  const providerLabels = items.map((item) => `${item.providerName} (${item.providerType})`);
  const labelCounts = new Map<string, number>();
  providerLabels.forEach((label) => labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1));
  const labelFor = (item: AnalyticsChartItem) => {
    const label = `${item.providerName} (${item.providerType})`;
    return labelCounts.get(label) === 1 ? label : `${label} ${item.providerId}`;
  };
  const pageSummary = `Showing ${items.length} provider${items.length === 1 ? "" : "s"} on page ${page}; ${total} total providers match. This chart shows only the current page.`;

  return (
    <section className="grid gap-4" aria-label="Analytics charts">
      <BarChart
        title="Bookings by provider (current page)"
        summary={pageSummary}
        data={items.map((item) => ({ label: labelFor(item), value: item.totalBookings }))}
        format={formatBookings}
      />
      <BarChart
        title="Revenue by provider (current page)"
        summary={pageSummary}
        data={items.map((item) => ({ label: labelFor(item), value: item.totalRevenue }))}
        format={formatRevenue}
      />
      <section className="grid gap-3 rounded-xl border border-border bg-card p-5" aria-labelledby="revenue-over-time-title">
        <div>
          <h2 id="revenue-over-time-title" className="font-semibold">Revenue over time</h2>
          <p role="status" className="text-sm text-muted-foreground">
            A line chart cannot be produced from this endpoint: it returns a period total, not revenue values by date.
          </p>
        </div>
        <table className="w-full text-sm">
          <caption className="sr-only">Revenue total for the selected period</caption>
          <thead>
            <tr className="text-left text-xs font-semibold tracking-wide text-subtle-foreground uppercase">
              <th scope="col" className="py-2">Selected period</th>
              <th scope="col" className="py-2 text-right">Revenue total</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-border">
              <td className="py-2">{periodLabel(period)}</td>
              <td className="tabular py-2 text-right">{formatRevenue(totalRevenue)}</td>
            </tr>
          </tbody>
        </table>
      </section>
    </section>
  );
}