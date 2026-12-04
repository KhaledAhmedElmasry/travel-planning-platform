"use client";

// ReservationActions
// Part: T6 Hotel dashboard
// Requirements: HTL-22 + Q21 ANSWER (the hotel moderator cancels a booking and edits booking details),
// Q24 ANSWER (edit = guest name and contact only), GEN-11 (provider cancellation), PAY-03 (100% refund),
// GEN-03 (confirm before cancelling), GEN-02 (field-level errors).
// Used by: P-47, one per reservation row. Only a Confirmed reservation can be changed (backend, Q0).
// Endpoints: PATCH /api/hotels/{id}/reservations/{reservationId}, POST .../{reservationId}/cancel.
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { PencilIcon } from "lucide-react";
import type { Reservation } from "@/app/hotel/hotel-overview";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { FormErrorSummary } from "@/components/app/form-error-summary";
import { FormField } from "@/components/app/form-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ApiError, apiFetch } from "@/lib/api";
import { fieldErrorMap } from "@/lib/api-error";

type Errors = { message?: string; fields: Record<string, string> };

const LABELS = { guestName: "Guest name", guestEmail: "Email", guestPhone: "Phone" };

export function ReservationActions({ hotelId, reservation }: { hotelId: string; reservation: Reservation }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  if (reservation.status !== "confirmed") return null;

  const path = `/api/hotels/${encodeURIComponent(hotelId)}/reservations/${encodeURIComponent(reservation.id)}`;
  const label = reservation.reference ?? "this reservation";

  async function cancel() {
    try {
      await apiFetch(`${path}/cancel`, { method: "POST" });
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "We couldn't cancel the reservation. Try again.");
      throw error; // keeps the confirmation open
    }
    toast.success(`Reservation ${label} cancelled. The guest gets a full refund.`);
    router.refresh();
  }

  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
        <PencilIcon /> Edit guest
      </Button>
      <ConfirmDialog
        trigger={
          <Button size="sm" variant="destructive">
            Cancel
          </Button>
        }
        title={`Cancel reservation ${label}?`}
        description="The guest gets a full refund of the amount paid and an in-app notification. The rooms become free for these dates. This can't be undone."
        confirmLabel="Cancel reservation"
        cancelLabel="Keep reservation"
        onConfirm={cancel}
      />
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit guest details</DialogTitle>
            <DialogDescription>Only the guest&apos;s name and contact can be changed. Dates and rooms stay as booked.</DialogDescription>
          </DialogHeader>
          {editing && (
            <GuestForm
              path={path}
              reservation={reservation}
              onCancel={() => setEditing(false)}
              onDone={() => {
                setEditing(false);
                router.refresh();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function GuestForm({
  path,
  reservation,
  onCancel,
  onDone,
}: {
  path: string;
  reservation: Reservation;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState(reservation.guest.name);
  const [email, setEmail] = useState(reservation.guest.email);
  const [phone, setPhone] = useState(reservation.guest.phone ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Errors | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const fields: Record<string, string> = {};
    if (name.trim() === "") fields.guestName = "Enter the guest's name.";
    if (email.trim() === "") fields.guestEmail = "Enter an email address.";
    if (Object.keys(fields).length > 0) {
      setErrors({ fields });
      return;
    }
    setErrors(null);
    setSubmitting(true);
    try {
      await apiFetch(path, {
        method: "PATCH",
        json: { guestName: name.trim(), guestEmail: email.trim(), ...(phone.trim() ? { guestPhone: phone.trim() } : {}) },
      });
      toast.success("Guest details saved.");
      onDone();
    } catch (error) {
      if (!(error instanceof ApiError)) {
        toast.error("We couldn't save the guest details. Check your connection and try again.");
        return;
      }
      setErrors({ message: error.message, fields: fieldErrorMap(error.body) });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      {errors && <FormErrorSummary message={errors.message} errors={errors.fields} labels={LABELS} />}
      <FormField label="Guest name" name="guestName" required error={errors?.fields.guestName}>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="off" />
      </FormField>
      <FormField label="Email" name="guestEmail" required error={errors?.fields.guestEmail}>
        <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
      </FormField>
      <FormField label="Phone" name="guestPhone" hint="Optional, for example +20 100 123 4567" error={errors?.fields.guestPhone}>
        <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" />
      </FormField>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" loading={submitting}>
          Save guest details
        </Button>
      </div>
    </form>
  );
}
