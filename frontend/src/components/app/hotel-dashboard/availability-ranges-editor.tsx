"use client";

// AvailabilityRangesEditor
// Part: T6 Hotel dashboard
// Requirements: HTL-04, HTL-05, HTL-06
// Used by: P-44
// Spec: MILESTONE2_FRONTEND_SPEC.md sections 3 and 6. Build it from kit parts (design-system/yallaway/MASTER.md 6.2).
// Built (27 Nov). <AvailabilityRangesEditor hotelId={id} room={room} />
// Left: the room's bookable ranges (each can be removed, GEN-03 confirm) and blocked ranges (each can be unblocked),
// 10 per page each (GEN-05, ?bookablePage= and ?blockedPage=).
// Right: one form for any dates: add bookable dates (POST), remove bookable dates (after a GEN-03 confirm), block,
// unblock (PATCH action).
// `from` and `to` are the first and the last night, both included. The backend's 400/409 message (for example the
// nights that have reservations) is shown under the dates field (GEN-02) or as a toast for the quick buttons (GEN-16).
import { useState, type FormEvent, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { DateRangePicker, type DateRangeValue } from "@/components/app/date-range-picker";
import { FormField } from "@/components/app/form-field";
import { PaginationBar } from "@/components/app/pagination-bar";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError, apiFetch } from "@/lib/api";
import { formatDay, nightsBetween, todayString } from "@/lib/dates";

/** The part of an item of GET /api/hotels/{id}/rooms (openapi HotelRoomListItem) that P-44 uses. */
export type RoomWithRanges = {
  id: string;
  roomNumber: string;
  type: string;
  active: boolean;
  availableRanges: { from: string; to: string }[];
  blockedRanges: { from: string; to: string }[];
};

type Range = { from: string; to: string };
type Kind = "add" | "remove" | "block" | "unblock";

const PAGE_SIZE = 10; // GEN-05

const ACTIONS: { value: Kind; label: string; hint: string; done: string; button: string }[] = [
  {
    value: "add",
    label: "Add bookable dates",
    hint: "Nights guests can book. Bookable ranges cannot overlap.",
    done: "Bookable dates added",
    button: "Add dates",
  },
  {
    value: "remove",
    label: "Remove bookable dates",
    hint: "Nights with a Confirmed or Pending Payment reservation cannot be removed.",
    done: "Bookable dates removed",
    button: "Remove dates",
  },
  {
    value: "block",
    label: "Block dates",
    hint: "Blocked nights cannot be booked. Refused when a Confirmed or Pending Payment reservation overlaps.",
    done: "Dates blocked",
    button: "Block dates",
  },
  {
    value: "unblock",
    label: "Unblock dates",
    hint: "Opens blocked nights again.",
    done: "Dates unblocked",
    button: "Unblock dates",
  },
];

function describe(range: Range): string {
  const nights = nightsBetween(range.from, range.to) + 1;
  const when = range.from === range.to ? formatDay(range.from) : `${formatDay(range.from)} – ${formatDay(range.to)}`;
  return `${when} · ${nights} ${nights === 1 ? "night" : "nights"}`;
}

function RangeList({
  title,
  empty,
  ranges,
  pageParam,
  action,
}: {
  title: string;
  empty: string;
  ranges: Range[];
  /** The query parameter of this list's page (GEN-05: 10 rows per page), e.g. ?bookablePage=2. */
  pageParam: string;
  action: (range: Range) => ReactNode;
}) {
  const searchParams = useSearchParams();
  const totalPages = Math.ceil(ranges.length / PAGE_SIZE);
  const asked = Number(searchParams.get(pageParam));
  // An out-of-range page (for example after the last range of the last page was removed) shows page 1.
  const page = Number.isInteger(asked) && asked >= 1 && asked <= totalPages ? asked : 1;
  const shown = ranges.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const hrefFor = (p: number) => {
    const query = new URLSearchParams(searchParams.toString());
    query.set(pageParam, String(p));
    return `?${query}`;
  };

  return (
    <section className="grid gap-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {ranges.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul aria-label={title} className="grid gap-2">
          {shown.map((range) => (
            <li
              key={`${range.from}-${range.to}`}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3"
            >
              <span className="tabular text-sm">{describe(range)}</span>
              {action(range)}
            </li>
          ))}
        </ul>
      )}
      <PaginationBar
        page={page}
        totalPages={totalPages}
        total={ranges.length}
        pageSize={PAGE_SIZE}
        hrefFor={hrefFor}
        label={`${title} pages`}
      />
    </section>
  );
}

export function AvailabilityRangesEditor({ hotelId, room }: { hotelId: string; room: RoomWithRanges }) {
  const router = useRouter();
  const url = `/api/hotels/${encodeURIComponent(hotelId)}/rooms/${encodeURIComponent(room.id)}/availability`;
  const [kind, setKind] = useState<Kind>("add");
  const [range, setRange] = useState<DateRangeValue>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const current = ACTIONS.find((item) => item.value === kind) ?? ACTIONS[0];

  async function send(action: Kind, body: Range) {
    if (action === "add") await apiFetch(url, { method: "POST", json: body });
    else await apiFetch(url, { method: "PATCH", json: { action, ...body } });
  }

  /** The chosen nights, or null (and the error under the field) while the first or the last night is missing. */
  function chosenNights(): Range | null {
    if (!range.from || !range.to) {
      setError("Choose the first and the last night.");
      return null;
    }
    setError(undefined);
    return { from: range.from, to: range.to };
  }

  async function apply(target: Range) {
    setSubmitting(true);
    try {
      await send(kind, target);
      toast.success(current.done);
      setRange({});
      router.refresh();
    } catch (err) {
      if (!(err instanceof ApiError)) {
        toast.error("We couldn't save the change. Check your connection and try again.");
        return;
      }
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    // "Remove dates" deletes bookable nights: it goes through the confirmation dialog below (GEN-03).
    if (kind === "remove") return;
    const nights = chosenNights();
    if (nights) await apply(nights);
  }

  /** Quick buttons of the lists: the toast shows the backend's message, and a ConfirmDialog stays open on failure. */
  async function quick(action: Kind, target: Range, success: string) {
    try {
      await send(action, target);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "We couldn't save the change. Try again.");
      throw err;
    }
    toast.success(success);
    router.refresh();
  }

  async function unblock(target: Range) {
    const key = `${target.from}-${target.to}`;
    setBusyKey(key);
    try {
      await quick("unblock", target, "Dates unblocked");
    } catch {
      // the toast already shows the error
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <div className="grid content-start gap-8">
        <RangeList
          title="Bookable dates"
          empty="No bookable dates yet. Guests cannot book this room until you add some."
          ranges={room.availableRanges}
          pageParam="bookablePage"
          action={(target) => (
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="secondary">
                  Remove
                </Button>
              }
              title="Remove these bookable dates?"
              description={`${describe(target)} can no longer be booked. It is refused when a Confirmed or Pending Payment reservation falls inside.`}
              confirmLabel="Remove dates"
              cancelLabel="Keep dates"
              onConfirm={() => quick("remove", target, "Bookable dates removed")}
            />
          )}
        />
        <RangeList
          title="Blocked dates"
          empty="No blocked dates."
          ranges={room.blockedRanges}
          pageParam="blockedPage"
          action={(target) => (
            <Button
              size="sm"
              variant="secondary"
              loading={busyKey === `${target.from}-${target.to}`}
              onClick={() => unblock(target)}
            >
              Unblock
            </Button>
          )}
        />
      </div>

      <form onSubmit={onSubmit} noValidate className="grid content-start gap-4 rounded-xl border border-border bg-card p-6">
        <h2 className="text-lg font-semibold">Change dates</h2>
        {/* Select outside FormField: FormField labels its direct child, which must be the trigger button. */}
        <Select
          value={kind}
          onValueChange={(value) => {
            setKind(value as Kind);
            setError(undefined);
          }}
        >
          <FormField label="What do you want to do?" name="action">
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
          </FormField>
          <SelectContent>
            {ACTIONS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FormField
          label="Nights"
          name="dates"
          required
          hint={`${current.hint} The first and the last night are both included.`}
          error={error}
        >
          <DateRangePicker value={range} onChange={setRange} min={todayString()} minNights={0} showNights={false} />
        </FormField>
        {kind === "remove" ? (
          <ConfirmDialog
            trigger={
              <Button
                type="button"
                loading={submitting}
                className="justify-self-start"
                // Without both nights: the field error, and the dialog does not open.
                onClick={(event) => {
                  if (!chosenNights()) event.preventDefault();
                }}
              >
                {current.button}
              </Button>
            }
            title="Remove these bookable dates?"
            description={
              range.from && range.to
                ? `${describe({ from: range.from, to: range.to })} can no longer be booked. It is refused when a Confirmed or Pending Payment reservation falls inside.`
                : ""
            }
            confirmLabel="Remove dates"
            cancelLabel="Keep dates"
            onConfirm={async () => {
              const nights = chosenNights();
              if (nights) await apply(nights);
            }}
          />
        ) : (
          <Button type="submit" loading={submitting} className="justify-self-start">
            {current.button}
          </Button>
        )}
      </form>
    </div>
  );
}
