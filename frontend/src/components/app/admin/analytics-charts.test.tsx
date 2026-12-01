// AnalyticsCharts (BON-01): bookings and revenue per provider as bar charts with a table alternative,
// plus the revenue total for the selected period.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { AnalyticsCharts, type AnalyticsChartItem } from "./analytics-charts";

afterEach(cleanup);

// source: openapi ProviderAnalyticsItem example (EgyptAir, airline, 10 bookings, 180000 cents)
const EGYPTAIR: AnalyticsChartItem = {
  providerId: "665f1c2a9b1e8a0012340001", providerName: "EgyptAir", providerType: "airline",
  totalBookings: 10, totalRevenue: 180000,
};
// source: openapi AnalyticsSummary example period 2026-01-01..2026-12-31, totalRevenue 250000 cents, USD
const PERIOD = { from: "2026-01-01", to: "2026-12-31" };

function renderCharts(items: AnalyticsChartItem[]) {
  render(<AnalyticsCharts items={items} currency="USD" period={PERIOD} totalRevenue={250000} page={1} total={items.length} />);
}

const bookingsChart = () => screen.getByRole("figure", { name: /bookings by provider/i });
const revenueChart = () => screen.getByRole("figure", { name: /revenue by provider/i });

// source: Excel Bonus BON-01 "showing bookings and revenue per provider"
test("there is one chart for bookings and one for revenue per provider", () => {
  renderCharts([EGYPTAIR]);
  expect(bookingsChart()).toBeTruthy();
  expect(revenueChart()).toBeTruthy();
});

// source: openapi ProviderAnalyticsItem example totalBookings 10 (single provider boundary)
test("a single provider gets one bookings bar with its booking count", () => {
  renderCharts([EGYPTAIR]);
  const bars = within(bookingsChart()).getAllByRole("listitem");
  expect(bars).toHaveLength(1);
  expect(bars[0].textContent).toContain("EgyptAir");
  expect(bars[0].textContent).toContain("10");
});

// source: openapi ProviderAnalyticsItem.totalRevenue "integer cents" of the platform currency (PAY-04):
// 180000 cents = 1,800.00 USD
test("revenue bars show the provider revenue as money, not raw cents", () => {
  renderCharts([EGYPTAIR]);
  const bars = within(revenueChart()).getAllByRole("listitem");
  expect(bars).toHaveLength(1);
  expect(bars[0].textContent).toContain("$1,800.00 USD");
  expect(bars[0].textContent).not.toContain("180000");
});

// source: GEN-04 "friendly empty states when a list or search has no results"
test("no providers draws no bars", () => {
  renderCharts([]);
  expect(within(bookingsChart()).queryAllByRole("listitem")).toHaveLength(0);
  expect(within(revenueChart()).queryAllByRole("listitem")).toHaveLength(0);
});

// source: spec decision D12 "always with a table alternative"; GEN-16 accessible feedback
test("the revenue chart can be shown as a table with the same numbers", () => {
  renderCharts([EGYPTAIR]);
  fireEvent.click(within(revenueChart()).getByRole("button", { name: "Show as table" }));
  const row = within(within(revenueChart()).getByRole("table")).getAllByRole("row")[1];
  expect(row.textContent).toContain("EgyptAir");
  expect(row.textContent).toContain("$1,800.00 USD");
});

// source: Excel BON-01 "over a selected period"; openapi AnalyticsSummary.period and totalRevenue 250000 cents = 2,500.00 USD
test("the revenue total for the selected period is shown with its dates", () => {
  renderCharts([EGYPTAIR]);
  const table = screen.getByRole("table", { name: /selected period/i });
  const row = within(table).getAllByRole("row")[1];
  expect(row.textContent).toContain("2026-01-01");
  expect(row.textContent).toContain("2026-12-31");
  expect(row.textContent).toContain("$2,500.00 USD");
});

// source: openapi ProviderType enum [hotel, airline]: a hotel and an airline are separate providers,
// so two providers with the same name both get a bar
test("two providers with the same name get two separate bars", () => {
  const hotel: AnalyticsChartItem = { ...EGYPTAIR, providerId: "665f1c2a9b1e8a0012340002", providerType: "hotel", totalBookings: 3 };
  renderCharts([EGYPTAIR, hotel]);
  expect(within(bookingsChart()).getAllByRole("listitem")).toHaveLength(2);
});

// source: Khaled decision 1 Dec 2026: with no from/to date chosen the backend returns `period: {}`,
// and the "Selected period" cell shows exactly "All dates" (not " to ")
test("with no period chosen the selected period cell shows All dates", () => {
  render(<AnalyticsCharts items={[EGYPTAIR]} currency="USD" period={{}} totalRevenue={250000} page={1} total={1} />);
  const table = screen.getByRole("table", { name: /selected period/i });
  const cell = within(within(table).getAllByRole("row")[1]).getAllByRole("cell")[0];
  expect(cell.textContent).toBe("All dates");
});

// source: Khaled decision 1 Dec 2026 "only one date chosen: From 2026-01-01 or Until 2026-12-31"
test("with only a from date the selected period cell shows From and the date", () => {
  render(<AnalyticsCharts items={[EGYPTAIR]} currency="USD" period={{ from: "2026-01-01" }} totalRevenue={250000} page={1} total={1} />);
  const table = screen.getByRole("table", { name: /selected period/i });
  expect(within(within(table).getAllByRole("row")[1]).getAllByRole("cell")[0].textContent).toBe("From 2026-01-01");
});

// source: Khaled decision 1 Dec 2026 "only one date chosen: From 2026-01-01 or Until 2026-12-31"
test("with only a to date the selected period cell shows Until and the date", () => {
  render(<AnalyticsCharts items={[EGYPTAIR]} currency="USD" period={{ to: "2026-12-31" }} totalRevenue={250000} page={1} total={1} />);
  const table = screen.getByRole("table", { name: /selected period/i });
  expect(within(within(table).getAllByRole("row")[1]).getAllByRole("cell")[0].textContent).toBe("Until 2026-12-31");
});

// source: Khaled decision 1 Dec 2026 "both dates keep X to Y"
test("with both dates the selected period cell shows from to to", () => {
  renderCharts([EGYPTAIR]);
  const table = screen.getByRole("table", { name: /selected period/i });
  expect(within(within(table).getAllByRole("row")[1]).getAllByRole("cell")[0].textContent).toBe("2026-01-01 to 2026-12-31");
});
