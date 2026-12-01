"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { FormErrorSummary } from "@/components/app/form-error-summary";
import { FormField } from "@/components/app/form-field";
import { PasswordInput } from "@/components/app/password-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { allPages } from "@/lib/all-pages";
import { apiFetch, ApiError } from "@/lib/api";
import { fieldErrorMap } from "@/lib/api-error";

type ModeratorRole = "airline_moderator" | "hotel_moderator";

type Provider =
  | { id: string; type: "airline"; name: string; code: string; active: boolean }
  | { id: string; type: "hotel"; name: string; cityId: string; countryCode: string; active: boolean };

type ProviderPage = { items: Provider[]; totalPages: number };
type ProviderState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "loaded"; items: Provider[] }
  | { status: "error"; message?: string };

const FIELD_LABELS = {
  name: "Name",
  email: "Email",
  role: "Role",
  temporaryPassword: "Temporary password",
};

/** code -> name from GET /api/countries and cityId -> name from GET /api/cities (full names, team leader 1 Dec). */
type Props = { countryNames: Record<string, string>; cityNames: Record<string, string> };

// A name missing from the lists falls back to the raw id, as on the favourites list (team leader 24 Nov).
function providerLabel(provider: Provider, { countryNames, cityNames }: Props): string {
  const details =
    provider.type === "airline"
      ? provider.code
      : `${cityNames[provider.cityId] ?? provider.cityId}, ${countryNames[provider.countryCode] ?? provider.countryCode}`;
  return `${provider.name} (${details})${provider.active ? "" : " (inactive)"}`;
}

export function CreateModeratorForm({ countryNames, cityNames }: Props) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<ModeratorRole | "">("");
  const [providerId, setProviderId] = useState("");
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [providerState, setProviderState] = useState<ProviderState>({ status: "idle" });
  const [providerRequest, setProviderRequest] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!role) return;

    const controller = new AbortController();
    const type = role === "airline_moderator" ? "airline" : "hotel";

    void allPages((page) =>
      apiFetch<ProviderPage>(`/api/admin/providers?type=${type}&page=${page}`, { signal: controller.signal }),
    )
      .then((items) => {
        if (!controller.signal.aborted) setProviderState({ status: "loaded", items });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setProviderState({
            status: "error",
            message: error instanceof ApiError ? error.message : undefined,
          });
        }
      });

    return () => controller.abort();
  }, [role, providerRequest]);

  function clearFieldError(field: string) {
    setErrors((current) => {
      const next = { ...current };
      delete next[field];
      return next;
    });
    setMessage(undefined);
  }

  function changeRole(value: string) {
    if (value !== "airline_moderator" && value !== "hotel_moderator") return;
    setRole(value);
    setProviderId("");
    setProviderState({ status: "loading" });
    setErrors({});
    setMessage(undefined);
  }

  function retryProviders() {
    setProviderState({ status: "loading" });
    setProviderRequest((current) => current + 1);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrors({});
    setMessage(undefined);
    setSaving(true);

    try {
      await apiFetch("/api/admin/moderators", {
        method: "POST",
        json: { name, email, role, providerId, temporaryPassword },
      });
      toast.success("Moderator account created.");
      router.push("/admin/accounts");
    } catch (error) {
      const fieldErrors = error instanceof ApiError ? fieldErrorMap(error.body) : {};
      if (error instanceof ApiError && error.status === 404 && !fieldErrors.providerId) {
        fieldErrors.providerId = error.message;
      }
      if (error instanceof ApiError && error.status === 409 && !fieldErrors.email) {
        fieldErrors.email = error.message;
      }
      setErrors(fieldErrors);
      setMessage(
        error instanceof ApiError
          ? error.status === 404 || error.status === 409
            ? undefined
            : error.message
          : "We couldn't create this moderator. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  const providerType = role === "airline_moderator" ? "airline" : "hotel";
  const providerFieldLabel = providerType === "airline" ? "Airline" : "Hotel";
  const labels = {
    ...FIELD_LABELS,
    providerId: providerFieldLabel,
  };
  const loadedProviders = providerState.status === "loaded" ? providerState.items : [];
  const canSubmit = Boolean(role && providerId && providerState.status === "loaded" && !saving);

  return (
    <form className="grid max-w-2xl gap-5 rounded-xl border border-border bg-card p-4 sm:p-6" onSubmit={submit}>
      <FormErrorSummary errors={errors} labels={labels} message={message} />

      <FormField label="Name" name="name" required error={errors.name}>
        <Input
          autoComplete="name"
          maxLength={100}
          required
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            clearFieldError("name");
          }}
        />
      </FormField>

      <FormField label="Email" name="email" required error={errors.email}>
        <Input
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            clearFieldError("email");
          }}
        />
      </FormField>

      {/* FormField wraps the trigger, so the label, name and error reach the focusable combobox (GEN-02) */}
      <Select value={role} onValueChange={changeRole} disabled={saving} required>
        <FormField label="Role" name="role" required error={errors.role}>
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Select a role" />
          </SelectTrigger>
        </FormField>
        <SelectContent>
          <SelectItem value="airline_moderator">Airline moderator</SelectItem>
          <SelectItem value="hotel_moderator">Hotel moderator</SelectItem>
        </SelectContent>
      </Select>

      {role && (
        <div className="grid gap-3">
          <Select
            value={providerId}
            onValueChange={(value) => {
              setProviderId(value);
              clearFieldError("providerId");
            }}
            disabled={saving || providerState.status !== "loaded" || loadedProviders.length === 0}
            required
          >
            <FormField label={providerFieldLabel} name="providerId" required error={errors.providerId}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder={providerType === "airline" ? "Select an airline" : "Select a hotel"} />
              </SelectTrigger>
            </FormField>
            <SelectContent>
              {loadedProviders.map((provider) => (
                <SelectItem key={provider.id} value={provider.id}>
                  {providerLabel(provider, { countryNames, cityNames })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {providerState.status === "loading" && (
            <div className="grid gap-2" role="status" aria-label="Loading providers">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-11 w-full" />
            </div>
          )}

          {providerState.status === "loaded" && providerState.items.length === 0 && (
            <EmptyState title={`No ${providerType === "airline" ? "airlines" : "hotels"} available`} />
          )}

          {providerState.status === "error" && (
            <ErrorState message={providerState.message} onRetry={retryProviders} compact />
          )}
        </div>
      )}

      <FormField label="Temporary password" name="temporaryPassword" required error={errors.temporaryPassword}>
        <PasswordInput
          autoComplete="new-password"
          required
          showRules
          value={temporaryPassword}
          onChange={(event) => {
            setTemporaryPassword(event.target.value);
            clearFieldError("temporaryPassword");
          }}
        />
      </FormField>

      <div className="flex flex-col-reverse justify-end gap-3 sm:flex-row">
        <Button type="button" variant="outline" disabled={saving} onClick={() => router.push("/admin")}>
          Cancel
        </Button>
        <Button type="submit" loading={saving} disabled={!canSubmit}>
          Create moderator
        </Button>
      </div>
    </form>
  );
}
