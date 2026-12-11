"use client";

// P-12 (FLT-11, FLT-12, FLT-15, GEN-06): the parts of the flight search that run in the browser.
// The form, the filters and the sort put the criteria in the URL, so the server page searches
// again (Dynamic SSR). Choosing a cabin opens P-14 Book a flight with the choice in its URL;
// P-14 asks a guest to log in first and comes back (ACC-10).
import { useRouter } from "next/navigation";
import { SlidersHorizontalIcon } from "lucide-react";
import { EmptyState } from "@/components/app/empty-state";
import { PaginationBar } from "@/components/app/pagination-bar";
import { FilterPanel, type SearchFilters } from "@/components/app/search/filter-panel";
import { FlightResultCard, type FlightSearchItem } from "@/components/app/search/flight-result-card";
import { FlightSearchForm, type Airport, type CabinClass, type FlightSearchParams } from "@/components/app/search/flight-search-form";
import { RoundTripSelector, type FlightChoice } from "@/components/app/search/round-trip-selector";
import { SortSelect, type SortValue } from "@/components/app/search/sort-select";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { pageQuery, withSearch } from "./search-params";

/** One page of GET /api/flights/search (GEN-05), with the platform currency of its prices (PAY-04). */
export type FlightPage = { items: FlightSearchItem[]; page: number; pageSize: number; total: number; totalPages: number; currency: string };
/** One-way: a page. Round trip: one page of outbound and one of return flights (openapi). */
export type FlightSearchResult = FlightPage | { outbound: FlightPage; return: FlightPage };

/** What the API applies when no sort is sent (openapi GET /api/flights/search: departure_time, asc), so the box shows the real order. */
const DEFAULT_SORT: SortValue = { sortBy: "departure_time", sortOrder: "asc" };

const href = (criteria: Partial<FlightSearchParams>, filters: SearchFilters, sort: SortValue | undefined, page: number, returnPage = 1) => {
  const query = pageQuery(criteria, filters, sort, page, returnPage);
  return query ? `/flights?${query}` : "/flights";
};

/** P-14 with the chosen flight(s), cabin(s) and passengers in the URL; `search` = the P-12 query for the back links (GEN-14). */
export function bookingHref(criteria: FlightSearchParams, outbound: FlightChoice, back?: FlightChoice, search?: string): string {
  const query = new URLSearchParams({
    cabinClass: outbound.cabinClass,
    adults: String(criteria.adults),
    children: String(criteria.children),
    infants: String(criteria.infants),
  });
  if (back) {
    query.set("returnFlightId", back.flight.id);
    query.set("returnCabinClass", back.cabinClass);
  }
  if (search) query.set("search", search);
  return `/flights/${outbound.flight.id}/book?${query}`;
}

type SearchState = {
  initial: Partial<FlightSearchParams>;
  filters: SearchFilters;
  sort?: SortValue;
};

export function FlightSearchBox({ airports, initial, filters, sort }: SearchState & { airports: Airport[] }) {
  const router = useRouter();
  // A new search keeps the price filter and the sort (FLT-15) and starts on page 1.
  return <FlightSearchForm airports={airports} initial={initial} onSearch={(params) => router.push(href(params, filters, sort, 1))} />;
}

export function FlightFilters({ initial, filters, sort, currency }: SearchState & { currency: string }) {
  const router = useRouter();
  // Applying a filter keeps every search criterion (FLT-15) and starts on page 1.
  // GEN-15: the backend filters the cabin fare per person (FLT-15), while a result's large price is the total.
  const panel = (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">Prices are the fare per person.</p>
      <FilterPanel kind="flights" currency={currency} initial={filters} onApply={(next) => router.push(href(initial, next, sort, 1))} />
    </div>
  );
  return (
    <>
      <div className="hidden lg:block">{panel}</div>
      <Sheet>
        <SheetTrigger asChild>
          <Button variant="outline" className="lg:hidden">
            <SlidersHorizontalIcon aria-hidden />
            Filters
          </Button>
        </SheetTrigger>
        <SheetContent side="left" className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Filters</SheetTitle>
          </SheetHeader>
          <div className="px-4 pb-4">{panel}</div>
        </SheetContent>
      </Sheet>
    </>
  );
}

export function FlightResults({
  criteria,
  filters,
  sort,
  result,
}: SearchState & { criteria: FlightSearchParams; result: FlightSearchResult }) {
  const router = useRouter();
  const pageHref = (page: number) => href(criteria, filters, sort, page);
  const sortSelect = (
    <SortSelect kind="flights" value={sort ?? DEFAULT_SORT} onChange={(next) => router.push(href(criteria, filters, next, 1))} />
  );

  if ("outbound" in result) {
    // Round trip (FLT-12): one flight and cabin of each list, booked together.
    const { outbound, return: back } = result;
    if (outbound.total === 0 && back.total === 0) return <NoFlights />;
    const search = pageQuery(criteria, filters, sort, outbound.page, back.page);
    // GEN-05: each list has its own pager; paging one list keeps the other list's page.
    return (
      <div className="grid gap-6">
        {sortSelect}
        <RoundTripSelector
          outbound={outbound.items}
          returns={back.items}
          onContinue={(choice) => router.push(bookingHref(criteria, choice.outbound, choice.return, search))}
          detailsHref={(f) => withSearch(`/flights/${f.id}`, search)}
          outboundPager={
            <PaginationBar
              label="Outbound flights pages"
              page={outbound.page}
              totalPages={outbound.totalPages}
              total={outbound.total}
              pageSize={outbound.pageSize}
              hrefFor={(p) => href(criteria, filters, sort, p, back.page)}
            />
          }
          returnPager={
            <PaginationBar
              label="Return flights pages"
              page={back.page}
              totalPages={back.totalPages}
              total={back.total}
              pageSize={back.pageSize}
              hrefFor={(p) => href(criteria, filters, sort, outbound.page, p)}
            />
          }
        />
      </div>
    );
  }

  if (result.items.length === 0) return <NoFlights />;
  const search = pageQuery(criteria, filters, sort, result.page);
  return (
    <div className="grid gap-6">
      {sortSelect}
      <div className="grid gap-4">
        {result.items.map((flight) => (
          <FlightResultCard
            key={flight.id}
            flight={flight}
            detailsHref={withSearch(`/flights/${flight.id}`, search)}
            onSelect={(f, cabinClass: CabinClass) => router.push(bookingHref(criteria, { flight: f, cabinClass }, undefined, search))}
          />
        ))}
      </div>
      <PaginationBar page={result.page} totalPages={result.totalPages} total={result.total} pageSize={result.pageSize} hrefFor={pageHref} />
    </div>
  );
}

// GEN-04: the handout's empty state for flight search (So3ad shrugging).
function NoFlights() {
  return <EmptyState pose="shrug" title="No flights found" line="Nothing here… try other dates?" />;
}
