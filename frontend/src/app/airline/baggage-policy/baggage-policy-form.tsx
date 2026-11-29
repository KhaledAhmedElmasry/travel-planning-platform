"use client";

import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { FormErrorSummary } from "@/components/app/form-error-summary";
import { FormField } from "@/components/app/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, apiFetch } from "@/lib/api";
import { fieldErrorMap } from "@/lib/api-error";

export type BaggagePolicy = {
  extraBagPrice: number | null;
  maxExtraBagsPerPassenger: number;
};

type BaggagePolicyResponse = BaggagePolicy & { airlineId: string };
type FormErrors = { message?: string; fields: Record<string, string> };

const FIELD_LABELS = {
  extraBagPrice: "Extra bag price",
  maxExtraBagsPerPassenger: "Maximum extra bags per passenger",
};

export function BaggagePolicyForm({
  initialPolicy,
  airlineId,
}: {
  initialPolicy: BaggagePolicy;
  airlineId: string;
}) {
  const [extraBagPrice, setExtraBagPrice] = useState(
    initialPolicy.extraBagPrice === null ? "" : String(initialPolicy.extraBagPrice),
  );
  const [maxExtraBags, setMaxExtraBags] = useState(String(initialPolicy.maxExtraBagsPerPassenger));
  const [savedPolicy, setSavedPolicy] = useState(initialPolicy);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current) return;
    setErrors(null);
    setSuccess(null);

    const fields: Record<string, string> = {};
    const price = Number(extraBagPrice);
    const maxExtraBagsPerPassenger = Number(maxExtraBags);

    if (!/^\d+$/.test(extraBagPrice) || !Number.isSafeInteger(price) || price <= 0) {
      fields.extraBagPrice = "Enter a whole number of cents greater than 0.";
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
      };
      setSavedPolicy(updatedPolicy);
      setExtraBagPrice(updatedPolicy.extraBagPrice === null ? "" : String(updatedPolicy.extraBagPrice));
      setMaxExtraBags(String(updatedPolicy.maxExtraBagsPerPassenger));
      setSuccess("Your baggage policy was saved.");
      toast.success("Baggage policy saved");
    } catch (error) {
      if (error instanceof ApiError) {
        setErrors({ message: error.message, fields: fieldErrorMap(error.body) });
      } else {
        setErrors({
          message: error instanceof Error ? error.message : "We couldn't save your baggage policy. Try again.",
          fields: {},
        });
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
          Current saved price: {savedPolicy.extraBagPrice} integer cents of the platform currency.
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
        {success && (
          <p role="status" className="rounded-lg border border-success/50 bg-success/10 p-4 font-semibold text-success">
            {success}
          </p>
        )}
        <FormField
          label="Extra bag price (integer cents)"
          name="extraBagPrice"
          required
          hint="Stored as integer cents of the platform currency; no currency conversion is applied. The value must be greater than 0."
          error={errors?.fields.extraBagPrice}
        >
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={extraBagPrice}
            disabled={submitting}
            onChange={(event) => {
              setExtraBagPrice(event.target.value);
              setErrors(null);
              setSuccess(null);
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
              setSuccess(null);
            }}
          />
        </FormField>
        <Button type="submit" loading={submitting} className="justify-self-start">
          Save baggage policy
        </Button>
      </form>
    </section>
  );
}
