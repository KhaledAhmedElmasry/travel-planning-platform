"use client";

// P-39 row actions for one Confirmed booking (Q21: the airline moderator cancels a booking or edits its
// details; Q24: names only, a flight booking has no contact details).
//   POST  /api/flights/{id}/bookings/{bookingId}/cancel  100% refund (PAY-03 provider-initiated), user notified
//   PATCH /api/flights/{id}/bookings/{bookingId}         { passengers: [{ fullName }] } in passenger order
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { FormField } from "@/components/app/form-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ApiError, apiFetch } from "@/lib/api";
import { fieldErrorMap } from "@/lib/api-error";

export type FlightBookingActionsProps = {
  flightId: string;
  booking: { id: string; reference: string | null; passengerNames: string[] };
};

function apiMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? (error.body?.message ?? error.message) : fallback;
}

export function FlightBookingActions({ flightId, booking }: FlightBookingActionsProps) {
  const reference = booking.reference ?? "";
  const path = `/api/flights/${encodeURIComponent(flightId)}/bookings/${encodeURIComponent(booking.id)}`;
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <EditNames path={path} reference={reference} names={booking.passengerNames} />
      <CancelBooking path={path} reference={reference} />
    </div>
  );
}

function CancelBooking({ path, reference }: { path: string; reference: string }) {
  const router = useRouter();

  async function cancel() {
    try {
      await apiFetch(`${path}/cancel`, { method: "POST" });
    } catch (error) {
      toast.error(apiMessage(error, "We couldn't cancel the booking. Check your connection and try again."));
      throw error;
    }
    toast.success(`Booking ${reference} cancelled with a 100% refund. The traveller was notified.`);
    router.refresh();
  }

  return (
    <ConfirmDialog
      trigger={
        <Button variant="destructive" size="sm" aria-label={`Cancel booking ${reference}`}>
          Cancel booking
        </Button>
      }
      title={`Cancel booking ${reference}?`}
      description="The booking will be cancelled with a 100% refund to the traveller, its seats go back on sale and the traveller is notified. This cannot be undone."
      confirmLabel="Confirm cancellation"
      cancelLabel="Keep booking"
      onConfirm={cancel}
    />
  );
}

function EditNames({ path, reference, names }: { path: string; reference: string; names: string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(names);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  function openChange(next: boolean) {
    if (busy) return;
    if (next) {
      setDraft(names);
      setErrors({});
      setFormError(undefined);
    }
    setOpen(next);
  }

  async function save() {
    const blank: Record<string, string> = {};
    draft.forEach((name, i) => {
      if (!name.trim()) blank[`passengers.${i}.fullName`] = "Enter the passenger's full name.";
    });
    setErrors(blank);
    setFormError(undefined);
    if (Object.keys(blank).length) return;

    setBusy(true);
    try {
      await apiFetch(path, {
        method: "PATCH",
        json: { passengers: draft.map((name) => ({ fullName: name.trim() })) },
      });
      setOpen(false);
      toast.success(`Passenger names of booking ${reference} updated.`);
      router.refresh();
    } catch (error) {
      const fields = error instanceof ApiError ? fieldErrorMap(error.body) : {};
      if (Object.keys(fields).length) setErrors(fields);
      else setFormError(apiMessage(error, "We couldn't save the names. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={openChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" aria-label={`Edit names of booking ${reference}`}>
          Edit names
        </Button>
      </DialogTrigger>
      <DialogContent className="gap-5 p-6 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">Edit passenger names</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Booking {reference}. Only the names can be changed; flights, seats and travel documents stay as booked.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {draft.map((name, i) => (
            <FormField
              key={i}
              label={`Passenger ${i + 1} full name`}
              name={`passengers.${i}.fullName`}
              required
              error={errors[`passengers.${i}.fullName`]}
            >
              <Input
                value={name}
                maxLength={100}
                autoComplete="off"
                onChange={(event) => setDraft((current) => current.map((n, j) => (j === i ? event.target.value : n)))}
              />
            </FormField>
          ))}
          {formError && (
            <p role="alert" className="text-sm text-error">
              {formError}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => openChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save names
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
