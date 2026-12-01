// P-50 Providers: /admin/providers
// Part: T7 Admin dashboard
// Requirements: ACC-15, FLT-01, HTL-01, GEN-12
// Endpoints: PATCH /api/admin/providers/{type}/{id}/deactivate; PATCH /api/admin/providers/{type}/{id}/reactivate; POST /api/airlines; POST /api/hotels; GET /api/countries; GET /api/cities; GET /api/admin/providers
// Rendering: Dynamic SSR + Client Components. Source: .md section 9 "Admin / Moderator Dashboards"; Client Components for the interactive form, as section 9 says "where browser-side interactivity is required".
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-50). Use a shell and kit components (frontend/README.md).
import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import {
  ProvidersTable,
  type City,
  type Country,
  type ProviderFilters,
  type ProviderList,
} from "@/components/app/admin/providers-table";
import { PageHeader } from "@/components/app/page-header";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { allPages } from "@/lib/all-pages";
import { backendFetch } from "@/lib/server/backend";
import { getUnreadCount, requireUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Providers", robots: { index: false } };

type SearchParams = {
  type?: string | string[];
  page?: string | string[];
  search?: string | string[];
  active?: string | string[];
  hasModerator?: string | string[];
};

type PageOf<T> = { items: T[]; totalPages: number };
type ProviderState = { providers: ProviderList | null; error: string | null };
type ReferenceState = { countries: Country[]; cities: City[]; error: string | null };

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function providerFilters(searchParams: SearchParams): ProviderFilters {
  const rawPage = Number(first(searchParams.page));
  const type = first(searchParams.type);
  const active = first(searchParams.active);
  const hasModerator = first(searchParams.hasModerator);
  return {
    type: type === "hotel" ? "hotel" : "airline",
    page: Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1,
    search: first(searchParams.search),
    active: active === "true" || active === "false" ? active : "",
    hasModerator: hasModerator === "true" || hasModerator === "false" ? hasModerator : "",
  };
}

function providerHref(filters: ProviderFilters, page: number): string {
  const params = new URLSearchParams({ type: filters.type, page: String(page) });
  if (filters.search) params.set("search", filters.search);
  if (filters.active) params.set("active", filters.active);
  if (filters.hasModerator) params.set("hasModerator", filters.hasModerator);
  return `/admin/providers?${params.toString()}`;
}

function providersPath(filters: ProviderFilters): string {
  const params = new URLSearchParams({ type: filters.type, page: String(filters.page) });
  if (filters.search) params.set("search", filters.search);
  if (filters.active) params.set("active", filters.active);
  if (filters.hasModerator) params.set("hasModerator", filters.hasModerator);
  return `/api/admin/providers?${params.toString()}`;
}

async function loadProviders(filters: ProviderFilters): Promise<ProviderState> {
  const path = providersPath(filters);
  try {
    const response = await backendFetch(path);
    if (!response.ok) throw new Error(`GET ${path} failed with ${response.status}`);
    return { providers: (await response.json()) as ProviderList, error: null };
  } catch (error) {
    return {
      providers: null,
      error: error instanceof Error ? error.message : "We couldn't load providers. Please try again.",
    };
  }
}

async function loadAll<T>(path: string): Promise<T[]> {
  return allPages(async (page) => {
    const pagePath = `${path}?page=${page}`;
    const response = await backendFetch(pagePath);
    if (!response.ok) throw new Error(`GET ${pagePath} failed with ${response.status}`);
    return (await response.json()) as PageOf<T>;
  });
}

async function loadReferences(): Promise<ReferenceState> {
  try {
    const [countries, cities] = await Promise.all([
      loadAll<Country>("/api/countries"),
      loadAll<City>("/api/cities"),
    ]);
    if (countries.length === 0 || cities.length === 0) {
      throw new Error("The country or city reference list is empty.");
    }
    return { countries, cities, error: null };
  } catch (error) {
    return {
      countries: [],
      cities: [],
      error: error instanceof Error ? error.message : "We couldn't load reference data. Please try again.",
    };
  }
}

async function ProvidersContent({ filters }: { filters: ProviderFilters }) {
  const [providerState, referenceState] = await Promise.all([loadProviders(filters), loadReferences()]);
  return (
    <ProvidersTable
      key={providerHref(filters, filters.page)}
      providers={providerState.providers}
      providerError={providerState.error}
      countries={referenceState.countries}
      cities={referenceState.cities}
      referenceError={referenceState.error}
      filters={filters}
    />
  );
}

function ProvidersLoading() {
  return (
    <div className="grid gap-6" aria-label="Loading providers">
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-80 w-full" />
    </div>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser(["admin"]);
  const params = await searchParams;
  const filters = providerFilters(params);
  const rawType = first(params.type);
  const rawPage = first(params.page);
  const rawActive = first(params.active);
  const rawHasModerator = first(params.hasModerator);
  const validPage = rawPage === "" || (Number.isInteger(Number(rawPage)) && Number(rawPage) > 0);
  const validActive = rawActive === "" || rawActive === "true" || rawActive === "false";
  const validHasModerator = rawHasModerator === "" || rawHasModerator === "true" || rawHasModerator === "false";
  if (
    (rawType !== "airline" && rawType !== "hotel") ||
    !validPage ||
    !validActive ||
    !validHasModerator
  ) {
    redirect(providerHref(filters, filters.page));
  }
  const unread = await getUnreadCount();
  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      <div className="grid gap-6">
        <PageHeader title="Providers" />
        <Suspense fallback={<ProvidersLoading />}>
          <ProvidersContent filters={filters} />
        </Suspense>
      </div>
    </DashboardShell>
  );
}
