// - (Bonus) Analytics: /admin/analytics
// Part: T7 Admin dashboard
// Requirements: BON-01
// Endpoints: GET /api/admin/analytics; GET /api/admin/providers, GET /api/countries, GET /api/cities (provider select)
// Rendering: Dynamic SSR. Source: .md section 9 "Admin / Moderator Dashboards".
// Spec: MILESTONE2_FRONTEND_SPEC.md (page - (Bonus)). Use a shell and kit components (frontend/README.md).
import type { Metadata } from "next";
import { Suspense } from "react";
import { AnalyticsCharts, type AnalyticsChartItem } from "@/components/app/admin/analytics-charts";
import { DataTable } from "@/components/app/data-table";
import { EmptyState } from "@/components/app/empty-state";
import { FormField } from "@/components/app/form-field";
import { PageHeader } from "@/components/app/page-header";
import { PaginationBar } from "@/components/app/pagination-bar";
import type { City, Country } from "@/components/app/search/hotel-search-form";
import { Price } from "@/components/app/price";
import { StatCard } from "@/components/app/stat-card";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { allPages } from "@/lib/all-pages";
import { isApiError } from "@/lib/api-error";
import { formatCents } from "@/lib/format";
import { backendFetch, backendJson } from "@/lib/server/backend";
import { getUnreadCount, requireUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Analytics", robots: { index: false } };

const providerTypes = ["hotel", "airline"] as const;
const statuses = ["pending_payment", "confirmed", "completed", "expired", "cancelled"] as const;
type ProviderType = typeof providerTypes[number];
type BookingStatus = typeof statuses[number];
type SearchParams = {
  type?: string | string[];
  providerId?: string | string[];
  status?: string | string[];
  from?: string | string[];
  to?: string | string[];
  dateBy?: string | string[];
  page?: string | string[];
};
type Filters = {
  type: "" | ProviderType;
  providerId: string;
  status: "" | BookingStatus;
  from: string;
  to: string;
  dateBy: "created" | "travel";
  page: number;
};
type ProviderOption = { id: string; label: string };
// GET /api/admin/providers item (openapi ProviderListItem): code for airlines, cityId/countryCode for hotels.
type Provider =
  | { id: string; type: "airline"; name: string; code: string; active: boolean }
  | { id: string; type: "hotel"; name: string; cityId: string; countryCode: string; active: boolean };
type LocationNames = { countryNames: Record<string, string>; cityNames: Record<string, string> };

// Same label as the Create Moderator provider select (Khaled decision 1 Dec 2026): "Name (code)" or
// "Name (City, Country)", "(inactive)" when deactivated; a name missing from the lists shows the raw id.
function providerLabel(provider: Provider, { countryNames, cityNames }: LocationNames): string {
  const details =
    provider.type === "airline"
      ? provider.code
      : `${cityNames[provider.cityId] ?? provider.cityId}, ${countryNames[provider.countryCode] ?? provider.countryCode}`;
  return `${provider.name} (${details})${provider.active ? "" : " (inactive)"}`;
}
type ProviderAnalyticsItem = AnalyticsChartItem & {
  confirmedBookings: number;
  completedBookings: number;
  cancelledBookings: number;
  pendingBookings: number;
  currency: string;
};
type AnalyticsData = {
  summary: {
    totalBookings: number;
    confirmedBookings: number;
    completedBookings: number;
    cancelledBookings: number;
    pendingBookings: number;
    totalRevenue: number;
    currency: string;
    period: { from?: string; to?: string };
  };
  items: ProviderAnalyticsItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

const dateRangeError = "From date must not be after to date";

function first(value?: string | string[]) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function filtersFrom(search: SearchParams): Filters {
  const typeValue = first(search.type);
  const statusValue = first(search.status);
  const dateByValue = first(search.dateBy);
  const rawPage = Number(first(search.page));
  const date = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "");

  return {
    type: providerTypes.find((type) => type === typeValue) ?? "",
    // "all" is the "All providers" option of the select: no providerId (Khaled decision 1 Dec 2026).
    providerId: first(search.providerId).trim().replace(/^all$/, ""),
    status: statuses.find((status) => status === statusValue) ?? "",
    from: date(first(search.from)),
    to: date(first(search.to)),
    dateBy: dateByValue === "travel" ? "travel" : "created",
    page: Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1,
  };
}

function query(filters: Filters, page = filters.page) {
  const params = new URLSearchParams();
  if (filters.type) params.set("type", filters.type);
  if (filters.providerId) params.set("providerId", filters.providerId);
  if (filters.status) params.set("status", filters.status);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  params.set("dateBy", filters.dateBy);
  params.set("page", String(page));
  return params.toString();
}

// Every provider for the select, all pages (GEN-05), only of the chosen Type when one is set;
// GET /api/admin/providers requires a type, so "All" loads airlines and hotels as one A-to-Z list.
// Labels as on Create Moderator (Khaled decision 1 Dec 2026); a failed list leaves only "All providers" (null).
async function loadProviders(type: Filters["type"]): Promise<ProviderOption[] | null> {
  const [lists, countries, cities] = await Promise.all([
    Promise.all(
      (type ? [type] : providerTypes).map((providerType) =>
        allPages(async (page) => {
          const path = `/api/admin/providers?type=${providerType}&page=${page}`;
          const res = await backendFetch(path);
          if (!res.ok) throw new Error(`GET ${path} failed with ${res.status}`);
          return (await res.json()) as { items: Provider[]; totalPages: number };
        }),
      ),
    ).catch(() => null),
    // A failed name list leaves the raw ids, as on Create Moderator.
    allPages((p) => backendJson<{ items: Country[]; totalPages: number }>(`/api/countries?page=${p}`)).catch(() => []),
    allPages((p) => backendJson<{ items: City[]; totalPages: number }>(`/api/cities?page=${p}`)).catch(() => []),
  ]);
  if (!lists) return null;
  const names = {
    countryNames: Object.fromEntries(countries.map((c) => [c.code, c.name])),
    cityNames: Object.fromEntries(cities.map((c) => [c.cityId, c.name])),
  };
  return lists
    .flat()
    .map((provider) => ({ id: provider.id, label: providerLabel(provider, names) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

function Loading() {
  return (
    <div className="grid gap-4" aria-label="Loading analytics">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-24 w-full" />)}
      </div>
      <Skeleton className="h-80 w-full" />
      <Skeleton className="h-80 w-full" />
      <Skeleton className="h-48 w-full" />
      <Skeleton className="h-80 w-full" />
    </div>
  );
}

async function Content({ filters, reversed }: { filters: Filters; reversed: boolean }) {
  if (reversed) return <p role="alert" className="text-sm text-error">{dateRangeError}</p>;

  const res = await backendFetch(`/api/admin/analytics?${query(filters)}`);
  if (res.status === 400) {
    // GEN-02/GEN-16: a filter the backend rejects (e.g. a malformed provider ID) is shown, the form stays usable.
    const body: unknown = await res.json().catch(() => null);
    const messages = isApiError(body) ? body.fieldErrors?.flatMap((f) => f.messages) ?? [body.message] : [];
    return <p role="alert" className="text-sm text-error">{messages.join(" ")}</p>;
  }
  if (!res.ok) throw new Error(`Could not load analytics (${res.status})`);
  const data = (await res.json()) as AnalyticsData;

  const filtered = Boolean(filters.type || filters.providerId || filters.status || filters.from || filters.to || filters.dateBy !== "created");
  return (
    <>
      <section aria-label="Booking and revenue summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard label="Total bookings" value={data.summary.totalBookings} />
        <StatCard label="Confirmed bookings" value={data.summary.confirmedBookings} />
        <StatCard label="Completed bookings" value={data.summary.completedBookings} />
        <StatCard label="Cancelled bookings" value={data.summary.cancelledBookings} />
        <StatCard label="Pending bookings" value={data.summary.pendingBookings} />
        <StatCard
          label="Total revenue"
          value={`${formatCents(data.summary.totalRevenue, data.summary.currency)} ${data.summary.currency}`}
        />
      </section>
      <AnalyticsCharts
        items={data.items}
        currency={data.summary.currency}
        period={data.summary.period}
        totalRevenue={data.summary.totalRevenue}
        page={data.page}
        total={data.total}
      />
      <DataTable
        caption="Analytics by provider"
        rows={data.items}
        rowKey={(item) => item.providerId}
        empty={<EmptyState title={filtered ? "No providers match these filters" : "No provider analytics yet"} />}
        columns={[
          { header: "Provider", cell: (item) => item.providerName },
          { header: "Type", cell: (item) => item.providerType, hideOnMobile: true },
          { header: "Bookings", cell: (item) => item.totalBookings, align: "end" },
          { header: "Confirmed", cell: (item) => item.confirmedBookings, align: "end", hideOnMobile: true },
          { header: "Completed", cell: (item) => item.completedBookings, align: "end", hideOnMobile: true },
          { header: "Cancelled", cell: (item) => item.cancelledBookings, align: "end", hideOnMobile: true },
          { header: "Pending", cell: (item) => item.pendingBookings, align: "end", hideOnMobile: true },
          { header: "Revenue", cell: (item) => <Price cents={item.totalRevenue} currency={item.currency} size="sm" />, align: "end" },
        ]}
      />
      <PaginationBar
        page={data.page}
        totalPages={data.totalPages}
        total={data.total}
        pageSize={10}
        hrefFor={(page) => `/admin/analytics?${query(filters, page)}`}
      />
    </>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser(["admin"]);
  const filters = filtersFrom(await searchParams);
  const [unread, providers] = await Promise.all([getUnreadCount(), loadProviders(filters.type)]);
  const reversed = Boolean(filters.from && filters.to && filters.from > filters.to);

  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      <div className="grid gap-6">
        <PageHeader title="Analytics" description="Bookings and revenue by provider for a selected period." />
        <form
          key={`${filters.type}-${filters.providerId}-${filters.status}-${filters.from}-${filters.to}-${filters.dateBy}`}
          method="get"
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <FormField label="Type" name="type">
            <Select name="type" defaultValue={filters.type || "all"}>
              <SelectTrigger aria-label="Type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                {providerTypes.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Provider" name="providerId" hint={providers ? undefined : "We couldn't load the provider list."}>
            <Select name="providerId" defaultValue={filters.providerId || "all"}>
              <SelectTrigger aria-label="Provider"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All providers</SelectItem>
                {providers?.map((provider) => <SelectItem key={provider.id} value={provider.id}>{provider.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Status" name="status">
            <Select name="status" defaultValue={filters.status || "all"}>
              <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                {statuses.map((status) => <SelectItem key={status} value={status}>{status.replaceAll("_", " ")}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="From" name="from">
            <Input type="date" name="from" defaultValue={filters.from} />
          </FormField>
          <FormField label="To" name="to" error={reversed ? dateRangeError : undefined}>
            <Input type="date" name="to" defaultValue={filters.to} />
          </FormField>
          <FormField label="Date by" name="dateBy">
            <Select name="dateBy" defaultValue={filters.dateBy}>
              <SelectTrigger aria-label="Date by"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="created">Created</SelectItem>
                <SelectItem value="travel">Travel</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <div className="flex items-end gap-2">
            <Button type="submit">Apply</Button>
            <Button variant="outline" asChild><a href="/admin/analytics">Clear filters</a></Button>
          </div>
        </form>
        <Suspense fallback={<Loading />}>
          <Content filters={filters} reversed={reversed} />
        </Suspense>
      </div>
    </DashboardShell>
  );
}