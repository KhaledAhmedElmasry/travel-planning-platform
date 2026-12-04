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
  page: number;
  total: number;
};

export function AnalyticsCharts({ items, currency, page, total }: AnalyticsChartsProps) {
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
    </section>
  );
}