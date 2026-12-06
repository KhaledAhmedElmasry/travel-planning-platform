"use client";

// RoundTripSelector
// Part: Lead (foundation)
// Requirements: FLT-12
// Used by: P-12, P-26
// Spec: MILESTONE2_FRONTEND_SPEC.md sections 3 and 6. Build it from kit parts (design-system/yallaway/MASTER.md 6.2).
//
// <RoundTripSelector outbound={res.outbound.items} returns={res.return.items} onContinue={({ outbound, return: back }) => ...} />
// FLT-12 (a): a round-trip search returns outbound and return options; the user picks one flight
// and cabin of each (spec P-12), and they become one booking with two segments. Each list is the
// current page of its paginated result; the page passes a PaginationBar for each list (GEN-05),
// shown under that list, so each list pages on its own.
import { useState, type ReactNode } from "react";
import { EmptyState } from "@/components/app/empty-state";
import { Button } from "@/components/ui/button";
import type { CabinClass } from "./flight-search-form";
import { FlightResultCard, type FlightSearchItem } from "./flight-result-card";

export type FlightChoice = { flight: FlightSearchItem; cabinClass: CabinClass };

type Props = {
  outbound: FlightSearchItem[];
  returns: FlightSearchItem[];
  onContinue: (choice: { outbound: FlightChoice; return: FlightChoice }) => void;
  /** Where each card's "View details" goes (default /flights/{id}). */
  detailsHref?: (flight: FlightSearchItem) => string;
  /** Shown under the outbound list (its pager). */
  outboundPager?: ReactNode;
  /** Shown under the return list (its pager). */
  returnPager?: ReactNode;
};

function Group({
  title,
  flights,
  choice,
  onChoose,
  pager,
  detailsHref,
}: {
  title: string;
  flights: FlightSearchItem[];
  choice: FlightChoice | undefined;
  onChoose: (choice: FlightChoice) => void;
  pager?: ReactNode;
  detailsHref?: (flight: FlightSearchItem) => string;
}) {
  const headingId = `round-trip-${title.toLowerCase()}`;
  return (
    <section aria-labelledby={headingId} className="grid gap-3">
      <h2 id={headingId} className="text-xl font-semibold">
        {title}
      </h2>
      {flights.length === 0 ? (
        <EmptyState title="No flights found" />
      ) : (
        flights.map((flight) => (
          <FlightResultCard
            key={flight.id}
            flight={flight}
            detailsHref={detailsHref?.(flight)}
            selectedCabin={choice?.flight.id === flight.id ? choice.cabinClass : undefined}
            onSelect={(f, cabinClass) => onChoose({ flight: f, cabinClass })}
          />
        ))
      )}
      {pager}
    </section>
  );
}

export function RoundTripSelector({ outbound, returns, onContinue, outboundPager, returnPager, detailsHref }: Props) {
  const [out, setOut] = useState<FlightChoice>();
  const [back, setBack] = useState<FlightChoice>();

  return (
    <div className="grid gap-8">
      <div className="grid gap-8 lg:grid-cols-2">
        <Group title="Outbound" flights={outbound} choice={out} onChoose={setOut} pager={outboundPager} detailsHref={detailsHref} />
        <Group title="Return" flights={returns} choice={back} onChoose={setBack} pager={returnPager} detailsHref={detailsHref} />
      </div>
      <Button
        className="justify-self-end"
        disabled={!out || !back}
        onClick={() => out && back && onContinue({ outbound: out, return: back })}
      >
        Continue
      </Button>
    </div>
  );
}
