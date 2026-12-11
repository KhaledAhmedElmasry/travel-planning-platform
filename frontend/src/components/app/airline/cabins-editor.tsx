"use client";

// P-38 cabin configuration and cancellation actions (FLT-04, FLT-05, FLT-06).
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { EmptyState } from "@/components/app/empty-state";
import { FormErrorSummary } from "@/components/app/form-error-summary";
import { FormField } from "@/components/app/form-field";
import { Price } from "@/components/app/price";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError, apiFetch } from "@/lib/api";
import { fieldErrorMap } from "@/lib/api-error";
import { amountToCents } from "@/lib/format";
import { toast } from "sonner";

export type FlightCabin = {
  id: string;
  cabinClass: CabinClass;
  seats: number;
  bookedSeats: number;
  heldSeats: number;
  availableSeats: number;
  price: number;
  freeBags: number;
  maxBagWeightKg: number;
};

type CabinClass = "economy" | "premium_economy" | "business" | "first";
type CabinDraft = { seats: string; price: string; freeBags: string; maxBagWeightKg: string };
type AddDraft = CabinDraft & { cabinClass: CabinClass | "" };
type FlightWithCabins = { cabins: FlightCabin[] };
type FieldErrors = Record<string, string>;

const CABIN_OPTIONS: { value: CabinClass; label: string }[] = [
  { value: "economy", label: "Economy" },
  { value: "premium_economy", label: "Premium Economy" },
  { value: "business", label: "Business" },
  { value: "first", label: "First" },
];

const FIELD_LABELS = {
  cabinClass: "Cabin category",
  seats: "Total seats",
  price: "Price",
  freeBags: "Free baggage count",
  maxBagWeightKg: "Maximum weight per bag",
};

const emptyAddDraft: AddDraft = {
  cabinClass: "",
  seats: "",
  price: "",
  freeBags: "0",
  maxBagWeightKg: "",
};

function draftFor(cabin: FlightCabin): CabinDraft {
  return {
    seats: String(cabin.seats),
    price: (cabin.price / 100).toFixed(2),
    freeBags: String(cabin.freeBags),
    maxBagWeightKg: String(cabin.maxBagWeightKg),
  };
}

function readWholeNumber(value: string): number | undefined {
  if (!/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

function validateDraft(draft: CabinDraft, bookedAndHeld = 0): FieldErrors {
  const errors: FieldErrors = {};
  const seats = readWholeNumber(draft.seats);
  const price = amountToCents(draft.price);
  const freeBags = readWholeNumber(draft.freeBags);
  const weight = Number(draft.maxBagWeightKg);

  if (seats === undefined || seats < 1) errors.seats = "Enter a positive whole number of seats.";
  else if (seats < bookedAndHeld) errors.seats = `Enter at least ${bookedAndHeld} seats to cover booked and held seats.`;
  if (price === null) errors.price = "Enter an amount above 0, with at most 2 decimals.";
  if (freeBags === undefined) errors.freeBags = "Enter a whole number of bags, 0 or more.";
  if (!draft.maxBagWeightKg || !Number.isFinite(weight) || weight <= 0) {
    errors.maxBagWeightKg = "Enter a weight greater than 0 kg.";
  }
  return errors;
}

/** The fields of the draft that differ from the saved cabin (PATCH sends only these, openapi UpdateCabinRequest). */
function changedFields(cabin: FlightCabin, draft: CabinDraft): Partial<Record<keyof CabinDraft, number>> {
  const next = {
    seats: readWholeNumber(draft.seats),
    price: amountToCents(draft.price) ?? undefined,
    freeBags: readWholeNumber(draft.freeBags),
    maxBagWeightKg: Number(draft.maxBagWeightKg),
  };
  return Object.fromEntries(Object.entries(next).filter(([field, value]) => value !== cabin[field as keyof CabinDraft]));
}

function apiMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.body?.message ?? error.message;
  return fallback;
}

export function CabinsEditor({
  flightId,
  cabins: initialCabins,
  currency,
  editable,
}: {
  flightId: string;
  cabins: FlightCabin[];
  currency: string;
  editable: boolean;
}) {
  const router = useRouter();
  const [cabins, setCabins] = useState(initialCabins);
  const [drafts, setDrafts] = useState<Record<string, CabinDraft>>(
    Object.fromEntries(initialCabins.map((cabin) => [cabin.id, draftFor(cabin)])),
  );
  const [rowErrors, setRowErrors] = useState<Record<string, FieldErrors>>({});
  const [rowMessages, setRowMessages] = useState<Record<string, string>>({});
  const [addDraft, setAddDraft] = useState<AddDraft>(emptyAddDraft);
  const [addErrors, setAddErrors] = useState<FieldErrors>({});
  const [addMessage, setAddMessage] = useState<string>();
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const busyRef = useRef(new Set<string>());

  const availableClasses = CABIN_OPTIONS.filter(
    ({ value }) => !cabins.some((cabin) => cabin.cabinClass === value),
  );

  function markBusy(key: string, value: boolean) {
    if (value) busyRef.current.add(key);
    else busyRef.current.delete(key);
    setBusy(new Set(busyRef.current));
  }

  function acceptFlight(flight: FlightWithCabins) {
    setCabins(flight.cabins);
    setDrafts(Object.fromEntries(flight.cabins.map((cabin) => [cabin.id, draftFor(cabin)])));
    router.refresh();
  }

  async function addCabin() {
    if (busyRef.current.has("add")) return;
    const errors = validateDraft(addDraft);
    if (!addDraft.cabinClass) errors.cabinClass = "Choose a cabin category.";
    if (cabins.some((cabin) => cabin.cabinClass === addDraft.cabinClass)) {
      errors.cabinClass = "This cabin category already exists on the flight.";
    }
    if (Object.keys(errors).length) {
      setAddErrors(errors);
      setAddMessage("Check the highlighted cabin details.");
      return;
    }

    markBusy("add", true);
    setAddErrors({});
    setAddMessage(undefined);
    try {
      const response = await apiFetch<FlightWithCabins>(`/api/flights/${encodeURIComponent(flightId)}/cabins`, {
        method: "POST",
        json: {
          cabinClass: addDraft.cabinClass,
          seats: readWholeNumber(addDraft.seats),
          price: amountToCents(addDraft.price),
          freeBags: readWholeNumber(addDraft.freeBags),
          maxBagWeightKg: Number(addDraft.maxBagWeightKg),
        },
      });
      acceptFlight(response);
      setAddDraft(emptyAddDraft);
      toast.success("Cabin category added.");
    } catch (error) {
      // A network failure is a toast, as on every dashboard form (GEN-17); backend errors stay on the form.
      if (!(error instanceof ApiError)) {
        toast.error("We couldn't add this cabin. Check your connection and try again.");
        return;
      }
      setAddErrors(fieldErrorMap(error.body));
      setAddMessage(apiMessage(error, ""));
    } finally {
      markBusy("add", false);
    }
  }

  async function updateCabin(cabin: FlightCabin) {
    const key = cabin.id;
    if (busyRef.current.has(key)) return;
    const draft = drafts[key] ?? draftFor(cabin);
    const errors = validateDraft(draft, cabin.bookedSeats + cabin.heldSeats);
    if (Object.keys(errors).length) {
      setRowErrors((current) => ({ ...current, [key]: errors }));
      setRowMessages((current) => ({ ...current, [key]: "Check the highlighted cabin details." }));
      return;
    }

    // Sent even when empty: Save is always enabled and the backend answers what to change (Khaled decision 2026-12-04).
    const body = changedFields(cabin, draft);

    markBusy(key, true);
    setRowErrors((current) => ({ ...current, [key]: {} }));
    setRowMessages((current) => ({ ...current, [key]: "" }));
    try {
      const response = await apiFetch<FlightWithCabins>(
        `/api/flights/${encodeURIComponent(flightId)}/cabins/${encodeURIComponent(cabin.id)}`,
        { method: "PATCH", json: body },
      );
      acceptFlight(response);
      toast.success("Cabin details updated.");
    } catch (error) {
      // A network failure is a toast, as on every dashboard form (GEN-17); backend errors stay on the cabin.
      if (!(error instanceof ApiError)) {
        toast.error("We couldn't update this cabin. Check your connection and try again.");
        return;
      }
      const fields = fieldErrorMap(error.body);
      if (error.message.startsWith("The seat count cannot be lower")) {
        fields.seats = error.message;
      }
      setRowErrors((current) => ({ ...current, [key]: fields }));
      setRowMessages((current) => ({ ...current, [key]: apiMessage(error, "") }));
    } finally {
      markBusy(key, false);
    }
  }

  function updateAddDraft(field: keyof AddDraft, value: string) {
    setAddDraft((current) => ({ ...current, [field]: value }));
    setAddErrors((current) => {
      const next = { ...current };
      delete next[field];
      return next;
    });
    setAddMessage(undefined);
  }

  function updateDraft(cabinId: string, field: keyof CabinDraft, value: string) {
    setDrafts((current) => ({ ...current, [cabinId]: { ...current[cabinId], [field]: value } }));
    setRowErrors((current) => {
      const next = { ...current, [cabinId]: { ...current[cabinId] } };
      delete next[cabinId][field];
      return next;
    });
    setRowMessages((current) => ({ ...current, [cabinId]: "" }));
  }

  /** GEN-14: back to this cabin's last saved values, without its messages. Other rows and the add form keep theirs. */
  function discardDraft(cabin: FlightCabin) {
    setDrafts((current) => ({ ...current, [cabin.id]: draftFor(cabin) }));
    setRowErrors((current) => ({ ...current, [cabin.id]: {} }));
    setRowMessages((current) => ({ ...current, [cabin.id]: "" }));
  }

  return (
    <section className="grid gap-5" aria-labelledby="cabins-heading">
      <div>
        <h2 id="cabins-heading" className="text-xl font-semibold">Cabin categories</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Prices are in {currency}. Existing bookings keep the fare they originally paid.
        </p>
      </div>

      {cabins.length === 0 && (
        <EmptyState
          title="No cabin categories yet"
          line="This flight has no cabins."
          description={editable ? "Add at least one cabin category to make seats available for booking." : "No cabin inventory was configured for this flight."}
          compact
        />
      )}

      {cabins.length > 0 && (
        <div className="grid gap-4">
          {cabins.map((cabin) => {
            const draft = drafts[cabin.id] ?? draftFor(cabin);
            const errors = rowErrors[cabin.id] ?? {};
            const message = rowMessages[cabin.id];
            const label = CABIN_OPTIONS.find((option) => option.value === cabin.cabinClass)?.label ?? cabin.cabinClass;
            const isBusy = busy.has(cabin.id);
            const changed = Object.keys(changedFields(cabin, draft)).length > 0;

            return (
              <article key={cabin.id} aria-labelledby={`cabin-${cabin.id}-heading`} className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 id={`cabin-${cabin.id}-heading`} className="font-semibold">{label}</h3>
                    <Price cents={cabin.price} currency={currency} size="sm" />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {cabin.seats} total · {cabin.bookedSeats} booked · {cabin.heldSeats} held · {cabin.availableSeats} available
                  </p>
                </div>

                {!editable ? (
                  <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                    <div><dt className="text-muted-foreground">Free bags</dt><dd>{cabin.freeBags}</dd></div>
                    <div><dt className="text-muted-foreground">Max weight per bag</dt><dd>{cabin.maxBagWeightKg} kg</dd></div>
                  </dl>
                ) : (
                  <form
                    noValidate
                    className="grid gap-4"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void updateCabin(cabin);
                    }}
                  >
                    {message && <FormErrorSummary errors={errors} labels={FIELD_LABELS} message={message} />}
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <FormField label="Total seats" name="seats" error={errors.seats} hint={`At least ${cabin.bookedSeats + cabin.heldSeats} seats are currently used or held.`}>
                        <Input type="number" inputMode="numeric" min={1} step={1} value={draft.seats} onChange={(event) => updateDraft(cabin.id, "seats", event.target.value)} />
                      </FormField>
                      <FormField label={`Price (${currency})`} name="price" error={errors.price} hint="A new price does not change existing bookings.">
                        <Input inputMode="decimal" placeholder="250.00" value={draft.price} onChange={(event) => updateDraft(cabin.id, "price", event.target.value)} />
                      </FormField>
                      <FormField label="Free baggage count" name="freeBags" error={errors.freeBags}>
                        <Input type="number" inputMode="numeric" min={0} step={1} value={draft.freeBags} onChange={(event) => updateDraft(cabin.id, "freeBags", event.target.value)} />
                      </FormField>
                      <FormField label="Maximum weight per bag (kg)" name="maxBagWeightKg" error={errors.maxBagWeightKg}>
                        <Input type="number" inputMode="decimal" min={0} step="any" value={draft.maxBagWeightKg} onChange={(event) => updateDraft(cabin.id, "maxBagWeightKg", event.target.value)} />
                      </FormField>
                    </div>
                    <div className="flex flex-wrap justify-end gap-3">
                      <Button type="button" variant="ghost" onClick={() => discardDraft(cabin)} disabled={isBusy || !changed}>
                        Discard changes
                      </Button>
                      <Button type="submit" loading={isBusy} disabled={isBusy}>
                        Save cabin changes
                      </Button>
                    </div>
                  </form>
                )}
              </article>
            );
          })}
        </div>
      )}

      {editable && (
        <form
          noValidate
          aria-labelledby="add-cabin-heading"
          className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void addCabin();
          }}
        >
          <div>
            <h3 id="add-cabin-heading" className="font-semibold">Add a cabin category</h3>
            <p className="mt-1 text-sm text-muted-foreground">Each category can be added once.</p>
          </div>
          {addMessage && <FormErrorSummary errors={addErrors} labels={FIELD_LABELS} message={addMessage} />}
          {availableClasses.length === 0 ? (
            <p className="text-sm text-muted-foreground">All four cabin categories are already configured.</p>
          ) : (
            <>
              <Select value={addDraft.cabinClass} onValueChange={(value) => updateAddDraft("cabinClass", value)}>
                <FormField label="Cabin category" name="cabinClass" required error={addErrors.cabinClass}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Choose a category" /></SelectTrigger>
                </FormField>
                <SelectContent>
                  {availableClasses.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField label="Total seats" name="seats" required error={addErrors.seats}>
                  <Input type="number" inputMode="numeric" min={1} step={1} value={addDraft.seats} onChange={(event) => updateAddDraft("seats", event.target.value)} />
                </FormField>
                <FormField label={`Price (${currency})`} name="price" required error={addErrors.price}>
                  <Input inputMode="decimal" placeholder="250.00" value={addDraft.price} onChange={(event) => updateAddDraft("price", event.target.value)} />
                </FormField>
                <FormField label="Free baggage count" name="freeBags" required error={addErrors.freeBags}>
                  <Input type="number" inputMode="numeric" min={0} step={1} value={addDraft.freeBags} onChange={(event) => updateAddDraft("freeBags", event.target.value)} />
                </FormField>
                <FormField label="Maximum weight per bag (kg)" name="maxBagWeightKg" required error={addErrors.maxBagWeightKg}>
                  <Input type="number" inputMode="decimal" min={0} step="any" value={addDraft.maxBagWeightKg} onChange={(event) => updateAddDraft("maxBagWeightKg", event.target.value)} />
                </FormField>
              </div>
              <div className="flex justify-end">
                <Button type="submit" loading={busy.has("add")} disabled={busy.has("add")}>
                  Add cabin
                </Button>
              </div>
            </>
          )}
        </form>
      )}
    </section>
  );
}

export function CancelFlightControl({ flightId }: { flightId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function cancelFlight() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await apiFetch<{ cancelledBookings: number; expiredHolds: number }>(
        `/api/flights/${encodeURIComponent(flightId)}/cancel`,
        { method: "POST" },
      );
      toast.success(`Flight cancelled. ${result.cancelledBookings} confirmed booking(s) received a 100% refund; ${result.expiredHolds} pending hold(s) were released. Passengers were notified.`);
      router.refresh();
    } catch (error) {
      toast.error(apiMessage(error, "We couldn't cancel the flight. Check your connection and try again."));
      throw error;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      trigger={<Button variant="destructive" loading={busy} disabled={busy}>Cancel flight</Button>}
      title="Cancel this flight?"
      description="All Confirmed bookings will be cancelled with a 100% refund. Pending payment holds will be released, and passengers will be notified. This action cannot be undone."
      confirmLabel="Confirm cancellation"
      cancelLabel="Keep flight"
      onConfirm={cancelFlight}
    />
  );
}
