"use client";

// P-35 (FLT-01, GEN-08): edit the airline's name, code, and one logo.
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { FormErrorSummary } from "@/components/app/form-error-summary";
import { FormField } from "@/components/app/form-field";
import { ImageUploader, type ExistingImage } from "@/components/app/image-uploader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, apiFetch } from "@/lib/api";
import { fieldErrorMap } from "@/lib/api-error";

export type AirlineProfile = {
  id: string;
  name: string;
  code: string;
  logoUrl: string | null;
};

type Values = AirlineProfile;
type SelectedLogo = ExistingImage & { file: File };
type Errors = { message?: string; fields: Record<string, string> };

const LABELS = { name: "Airline name", code: "Airline code", logo: "Logo" };
const AIRLINE_CODE = /^[A-Z0-9]{2,3}$/;

export function AirlineProfileForm({ initial }: { initial: AirlineProfile }) {
  const router = useRouter();
  const [saved, setSaved] = useState<Values>(initial);
  const [name, setName] = useState(initial.name);
  const [code, setCode] = useState(initial.code);
  const [selectedLogo, setSelectedLogo] = useState<SelectedLogo | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Errors | null>(null);
  const normalizedName = name.trim();
  const normalizedCode = code.trim().toUpperCase();
  const dirty = normalizedName !== saved.name || normalizedCode !== saved.code || selectedLogo !== null;

  useEffect(
    () => () => {
      if (selectedLogo) URL.revokeObjectURL(selectedLogo.url);
    },
    [selectedLogo],
  );

  function addLogo(files: File[]) {
    const file = files[0];
    if (!file) return;
    setSelectedLogo({ id: "new-logo", url: URL.createObjectURL(file), file });
  }

  function discard() {
    setName(saved.name);
    setCode(saved.code);
    setSelectedLogo(null);
    setErrors(null);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields: Record<string, string> = {};
    if (normalizedName === "") fields.name = "Enter the airline name.";
    else if (normalizedName.length > 100) fields.name = "Use at most 100 characters.";
    if (!AIRLINE_CODE.test(normalizedCode)) {
      fields.code = "Enter an airline code with 2 or 3 letters or digits, for example MS.";
    }
    if (Object.keys(fields).length > 0) {
      setErrors({ fields });
      return;
    }

    setErrors(null);
    setSubmitting(true);
    const body = new FormData();
    if (normalizedName !== saved.name) body.append("name", normalizedName);
    if (normalizedCode !== saved.code) body.append("code", normalizedCode);
    if (selectedLogo) body.append("logo", selectedLogo.file);

    try {
      const updated = await apiFetch<AirlineProfile>(`/api/airlines/${encodeURIComponent(saved.id)}`, {
        method: "PATCH",
        body,
      });
      const next = { id: updated.id, name: updated.name, code: updated.code, logoUrl: updated.logoUrl };
      setSaved(next);
      setName(next.name);
      setCode(next.code);
      setSelectedLogo(null);
      toast.success("Airline profile saved");
      router.refresh();
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped = fieldErrorMap(error.body);
        if (error.status === 409 && !mapped.code) mapped.code = error.message;
        if (error.status === 400 && /logo|image/i.test(error.message) && !mapped.logo) {
          mapped.logo = error.message;
        }
        setErrors({ message: error.message, fields: mapped });
      } else {
        toast.error("We couldn't save the airline profile. Check your connection and try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  const selectedImages: ExistingImage[] = selectedLogo ? [{ id: selectedLogo.id, url: selectedLogo.url }] : [];

  return (
    <form onSubmit={onSubmit} noValidate className="grid max-w-2xl gap-6">
      {errors && <FormErrorSummary message={errors.message} errors={errors.fields} labels={LABELS} />}
      <FormField label="Airline name" name="name" required error={errors?.fields.name}>
        <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} />
      </FormField>
      <FormField
        label="Airline code"
        name="code"
        required
        hint="2 or 3 letters or digits."
        error={errors?.fields.code}
      >
        <Input
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
          maxLength={3}
          autoCapitalize="characters"
        />
      </FormField>
      <div className="grid gap-3">
        <p className="text-sm font-medium">Current logo</p>
        {saved.logoUrl ? (
          <Avatar className="size-24 rounded-md border border-border bg-background after:rounded-md">
            <AvatarImage src={saved.logoUrl} alt={`${saved.name} logo`} className="rounded-md object-contain" />
            <AvatarFallback className="rounded-md">{saved.code}</AvatarFallback>
          </Avatar>
        ) : (
          <p className="text-sm text-muted-foreground">No logo is currently set.</p>
        )}
      </div>
      <FormField
        label={saved.logoUrl ? "Replace logo" : "Logo"}
        name="logo"
        hint={`JPG or PNG, up to 5 MB.${saved.logoUrl ? " A selected logo replaces the current logo when saved." : ""}`}
        error={errors?.fields.logo}
      >
        <ImageUploader
          max={1}
          existing={selectedImages}
          onAdd={addLogo}
          onRemove={() => setSelectedLogo(null)}
          noun="logo"
        />
      </FormField>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={submitting} disabled={!dirty}>
          Save profile
        </Button>
        <Button type="button" variant="ghost" onClick={discard} disabled={!dirty || submitting}>
          Discard changes
        </Button>
      </div>
    </form>
  );
}
