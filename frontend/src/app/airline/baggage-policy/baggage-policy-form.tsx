"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FormErrorSummary } from "@/components/app/form-error-summary";
import { FormField } from "@/components/app/form-field";
import { Price } from "@/components/app/price";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, apiFetch } from "@/lib/api";
import { fieldErrorMap } from "@/lib/api-error";

/** baggagePolicy of GET /api/airlines/{id} (openapi AirlineBaggagePolicy). The price is in integer cents (PAY-04). */
export type BaggagePolicy = {
  extraBagPrice: number | null;
  maxExtraBagsPerPassenger: number;
  currency: string;
};

type BaggagePolicyResponse = BaggagePolicy & { airlineId: string };
type FormErrors = { message?: string; fields: Record<string, string> };

const FIELD_LABELS = {
  extraBagPrice: "Extra bag price",
  maxExtraBagsPerPassenger: "Maximum extra bags per passenger",
};

/** "30.5" -> 3050; null when it is not an amount above 0 with at most 2 decimals. */
function toCents(value: string): number | null {
  const text = value.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return cents > 0 && Number.isSafeInteger(cents) ? cents : null;
}

/** 3050 -> "30.50", the amount the moderator types; empty until a price is set. */
function toAmount(cents: number | null): string {
  return cents === null ? "" : (cents / 100).toFixed(2);
}

export function BaggagePolicyForm({
  initialPolicy,
  airlineId,
}: {
  initialPolicy: BaggagePolicy;
  airlineId: string;
}) {
  const router = useRouter();
  const [extraBagPrice, setExtraBagPrice] = useState(toAmount(initialPolicy.extraBagPrice));
  const [maxExtraBags, setMaxExtraBags] = useState(String(initialPolicy.maxExtraBagsPerPassenger));
  const [savedPolicy, setSavedPolicy] = useState(initialPolicy);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [errors, setErrors] = useState<FormErrors | null>(null);

  const dirty =
    extraBagPrice !== toAmount(savedPolicy.extraBagPrice) ||
    maxExtraBags !== String(savedPolicy.maxExtraBagsPerPassenger);

  function showPolicy(policy: BaggagePolicy) {
    setExtraBagPrice(toAmount(policy.extraBagPrice));
    setMaxExtraBags(String(policy.maxExtraBagsPerPassenger));
  }

  // GEN-14: back to the last saved values without leaving the page.
  function discard() {
    showPolicy(savedPolicy);
    setErrors(null);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current) return;
    setErrors(null);

    const fields: Record<string, string> = {};
    const price = toCents(extraBagPrice);
    const maxExtraBagsPerPassenger = Number(maxExtraBags);

    if (price === null) {
      fields.extraBagPrice = "Enter an amount above 0, with at most 2 decimals.";
    }
    if (!/^\d+$/.test(maxExtraBags) || !Number.isSafeInteger(maxExtraBagsPerPassenger)) {
      fields.maxExtraBagsPerPassenger = "Enter a whole number of extra bags, 0 or more.";
    }

    if (Object.keys(fields).length > 0) {
      setErrors({ fields });
      return;
    }

    setSubmitting(true);
    submittingRef.current = true;
    try {
      const result = await apiFetch<BaggagePolicyResponse>(
        `/api/airlines/${encodeURIComponent(airlineId)}/baggage-policy`,
        {
          method: "PUT",
          json: { extraBagPrice: price, maxExtraBagsPerPassenger },
        },
      );
      const updatedPolicy: BaggagePolicy = {
        extraBagPrice: result.extraBagPrice,
        maxExtraBagsPerPassenger: result.maxExtraBagsPerPassenger,
        currency: result.currency,
      };
      setSavedPolicy(updatedPolicy);
      showPolicy(updatedPolicy);
      toast.success("Baggage policy saved");
      router.refresh();
    } catch (error) {
      if (error instanceof ApiError) {
        setErrors({ message: error.message, fields: fieldErrorMap(error.body) });
      } else {
        setErrors({ message: "We couldn't save your baggage policy. Try again.", fields: {} });
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <section className="grid max-w-xl gap-5">
      {savedPolicy.extraBagPrice === null ? (
        <div role="status" className="rounded-lg border border-border bg-muted p-4">
          <p className="font-semibold">Extra baggage price is not configured.</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Enter a price to configure the extra-baggage policy. The maximum extra bags value is currently {savedPolicy.maxExtraBagsPerPassenger}.
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Current saved price: <Price cents={savedPolicy.extraBagPrice} currency={savedPolicy.currency} size="sm" />
        </p>
      )}

      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        {errors && (
          <FormErrorSummary
            message={errors.message}
            errors={errors.fields}
            labels={FIELD_LABELS}
          />
        )}
        <FormField
          label={`Extra bag price (${savedPolicy.currency})`}
          name="extraBagPrice"
          required
          hint="The value must be greater than 0."
          error={errors?.fields.extraBagPrice}
        >
          <Input
            inputMode="decimal"
            placeholder="30.00"
            value={extraBagPrice}
            disabled={submitting}
            onChange={(event) => {
              setExtraBagPrice(event.target.value);
              setErrors(null);
            }}
          />
        </FormField>
        <FormField
          label="Maximum extra bags per passenger"
          name="maxExtraBagsPerPassenger"
          required
          hint="Enter a whole number. Use 0 to allow no extra bags."
          error={errors?.fields.maxExtraBagsPerPassenger}
        >
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            value={maxExtraBags}
            disabled={submitting}
            onChange={(event) => {
              setMaxExtraBags(event.target.value);
              setErrors(null);
            }}
          />
        </FormField>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={submitting}>
            Save baggage policy
          </Button>
          <Button type="button" variant="ghost" onClick={discard} disabled={!dirty || submitting}>
            Discard changes
          </Button>
        </div>
      </form>
    </section>
  );
}
