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

/** After a change: every error stays with its own tier; a changed or removed tier loses its error. */
function keepRowErrors(rows: Record<number, string>, before: Tier[], after: Tier[]) {
  const kept: Record<number, string> = {};
  for (const [row, message] of Object.entries(rows)) {
    const index = after.indexOf(before[Number(row)]);
    if (index >= 0) kept[index] = message;
  }
  return kept;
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

  const hasRowErrors = Object.keys(errors?.rows ?? {}).length > 0;

  function changeTiers(next: Tier[]) {
    setTiers(next);
    setErrors((current) => current && { ...current, rows: keepRowErrors(current.rows, tiers, next) });
  }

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
          message={errors.message ?? (hasRowErrors ? "Please fix the highlighted fields." : undefined)}
          errors={errors.fields}
          labels={{ tiers: "Cancellation tiers" }}
        />
      )}
      <fieldset
        name="tiers"
        tabIndex={-1}
        disabled={submitting}
        aria-describedby={errors?.fields.tiers ? "tiers-error" : undefined}
        className="grid min-w-0 gap-3"
      >
        <legend className="text-lg font-semibold">Cancellation tiers</legend>
        <TiersEditor
          value={tiers}
          onChange={changeTiers}
          unit="departure"
          errors={errors?.rows}
        />
        {errors?.fields.tiers && (
          <p id="tiers-error" className="text-[13px] text-error">
            {errors.fields.tiers}
          </p>
        )}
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
