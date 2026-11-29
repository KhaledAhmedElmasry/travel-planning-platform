"use client";

// P-41 (FLT-09): replace the airline's complete cancellation-tier list.
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FormErrorSummary } from "@/components/app/form-error-summary";
import { TiersEditor, validateTiers, type Tier } from "@/components/app/tiers-editor";
import { Button } from "@/components/ui/button";
import { ApiError, apiFetch } from "@/lib/api";
import { fieldErrorMap } from "@/lib/api-error";

type CancellationPolicyResponse = {
  airlineId: string;
  cancellationTiers: { daysBefore: number; refundPercentage: number }[];
};

type FormErrors = { message?: string; fields: Record<string, string>; rows: Record<number, string> };

function mapBackendErrors(fields: Record<string, string>) {
  const top: Record<string, string> = {};
  const rows: Record<number, string> = {};
  for (const [field, message] of Object.entries(fields)) {
    const row = /^tiers\.(\d+)/.exec(field);
    if (row) rows[Number(row[1])] = message;
    else top[field] = message;
  }
  return { top, rows };
}

export function CancellationPolicyForm({
  airlineId,
  initialTiers,
}: {
  airlineId: string;
  initialTiers: { daysBefore: number; refundPercentage: number }[];
}) {
  const router = useRouter();
  const [saved, setSaved] = useState<Tier[]>(initialTiers.map((tier) => ({ ...tier })));
  const [tiers, setTiers] = useState<Tier[]>(saved);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const dirty = JSON.stringify(tiers) !== JSON.stringify(saved);

  function discard() {
    setTiers(saved.map((tier) => ({ ...tier })));
    setErrors(null);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const rows = validateTiers(tiers);
    if (Object.keys(rows).length > 0) {
      setErrors({ fields: {}, rows });
      return;
    }

    setErrors(null);
    setSubmitting(true);
    const body = {
      tiers: tiers.map((tier) => ({
        daysBefore: Number(tier.daysBefore),
        refundPercentage: Number(tier.refundPercentage),
      })),
    };

    try {
      const response = await apiFetch<CancellationPolicyResponse>(
        `/api/airlines/${encodeURIComponent(airlineId)}/cancellation-policy`,
        { method: "PUT", json: body },
      );
      const savedTiers = response.cancellationTiers.map((tier) => ({ ...tier }));
      setSaved(savedTiers);
      setTiers(savedTiers);
      toast.success("Cancellation policy saved");
      router.refresh();
    } catch (error) {
      if (error instanceof ApiError) {
        const { top, rows: backendRows } = mapBackendErrors(fieldErrorMap(error.body));
        setErrors({ message: error.message, fields: top, rows: backendRows });
      } else {
        toast.error("We couldn't save the cancellation policy. Check your connection and try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid max-w-2xl gap-6">
      {errors && (
        <FormErrorSummary
          message={errors.message}
          errors={errors.fields}
          labels={{ tiers: "Cancellation tiers" }}
        />
      )}
      <fieldset className="grid gap-3">
        <legend className="text-lg font-semibold">Cancellation tiers</legend>
        <TiersEditor
          value={tiers}
          onChange={setTiers}
          unit="departure"
          errors={errors?.rows}
        />
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={submitting}>
          Save policy
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={discard}
          disabled={!dirty || submitting}
        >
          Discard changes
        </Button>
      </div>
    </form>
  );
}
