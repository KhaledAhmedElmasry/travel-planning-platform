// ProvidersTable
// Part: T7 Admin dashboard
// Requirements: ACC-15, FLT-01, HTL-01, GEN-12
// Used by: P-50
"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { XIcon } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { DataTable, type Column } from "@/components/app/data-table";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { FormErrorSummary } from "@/components/app/form-error-summary";
import { FormField } from "@/components/app/form-field";
import { ImageUploader, type ExistingImage } from "@/components/app/image-uploader";
import { PaginationBar } from "@/components/app/pagination-bar";
import { StatusBadge } from "@/components/app/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, apiFetch } from "@/lib/api";
import { fieldErrorMap } from "@/lib/api-error";
import { formatDate } from "@/lib/format";

export type ProviderType = "airline" | "hotel";
export type ProviderFilters = {
  type: ProviderType;
  page: number;
  search: string;
  active: "true" | "false" | "";
  hasModerator: "true" | "false" | "";
};
export type Country = { code: string; name: string };
export type City = { cityId: string; name: string; countryCode: string };
type Moderator = { id: string; name: string; email: string };
type Provider = {
  id: string;
  type: ProviderType;
  name: string;
  code?: string;
  cityId?: string;
  countryCode?: string;
  active: boolean;
  moderators: Moderator[];
  createdAt: string;
};
export type ProviderList = {
  items: Provider[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

type FormErrors = { message?: string; fields: Record<string, string> };
type SelectedImage = ExistingImage & { file: File };
type ProvidersTableProps = {
  providers: ProviderList | null;
  providerError: string | null;
  countries: Country[];
  cities: City[];
  referenceError: string | null;
  filters: ProviderFilters;
};

const AIRLINE_LABELS = { name: "Name", code: "Code", logo: "Logo" };
const HOTEL_LABELS = {
  name: "Name",
  address: "Address",
  countryCode: "Country",
  cityId: "City",
  description: "Description",
  starRating: "Star rating",
  amenities: "Amenities",
  photos: "Photos",
};

function hrefFor(filters: ProviderFilters, page: number): string {
  const params = new URLSearchParams({ type: filters.type, page: String(page) });
  if (filters.search) params.set("search", filters.search);
  if (filters.active) params.set("active", filters.active);
  if (filters.hasModerator) params.set("hasModerator", filters.hasModerator);
  return `/admin/providers?${params.toString()}`;
}

function ProviderActions({ provider }: { provider: Provider }) {
  const router = useRouter();
  const isActive = provider.active;
  const action = isActive ? "deactivate" : "reactivate";

  async function changeStatus() {
    try {
      await apiFetch(
        `/api/admin/providers/${provider.type}/${encodeURIComponent(provider.id)}/${action}`,
        { method: "PATCH" },
      );
      router.refresh();
      toast.success(isActive ? "Provider deactivated." : "Provider reactivated.");
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
        // The row is stale: reload it and close the dialog, so it does not turn into the opposite action.
        toast.error(error.message);
        router.refresh();
        return;
      }
      toast.error(error instanceof ApiError ? error.message : "We couldn't update this provider. Please try again.");
      throw error;
    }
  }

  return (
    <ConfirmDialog
      trigger={<Button variant={isActive ? "destructive" : "secondary"} size="sm">{isActive ? "Deactivate" : "Reactivate"}</Button>}
      title={isActive ? "Deactivate this provider?" : "Reactivate this provider?"}
      description={isActive
        ? "This provider will be hidden from search and cannot be booked. Existing Confirmed bookings stay valid. Affected parties will be notified."
        : "This provider will appear in search and can be booked again. The assigned moderator will be notified."}
      confirmLabel={isActive ? "Deactivate provider" : "Reactivate provider"}
      tone={isActive ? "destructive" : "default"}
      onConfirm={changeStatus}
    />
  );
}
function AirlineCreateDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [logo, setLogo] = useState<SelectedImage | null>(null);
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const nextId = useRef(0);
  const currentLogo = useRef<SelectedImage | null>(null);
  useEffect(() => {
    currentLogo.current = logo;
  }, [logo]);

  useEffect(
    () => () => {
      if (currentLogo.current) URL.revokeObjectURL(currentLogo.current.url);
    },
    [],
  );

  function addLogo(files: File[]) {
    const file = files[0];
    if (!file) return;
    setLogo({ id: `logo-${nextId.current++}`, url: URL.createObjectURL(file), file });
  }

  function removeLogo(id: string) {
    if (logo?.id !== id) return;
    URL.revokeObjectURL(logo.url);
    setLogo(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrors(null);
    const fields: Record<string, string> = {};
    const trimmedName = name.trim();
    const trimmedCode = code.trim();
    if (!trimmedName) fields.name = "Enter the airline name.";
    else if (trimmedName.length > 100) fields.name = "Use at most 100 characters.";
    if (!/^[A-Z0-9]{2,3}$/.test(trimmedCode)) fields.code = "Use 2 or 3 uppercase letters or numbers.";
    if (Object.keys(fields).length > 0) {
      setErrors({ fields });
      return;
    }

    const body = new FormData();
    body.append("name", trimmedName);
    body.append("code", trimmedCode);
    if (logo) body.append("logo", logo.file);
    setSubmitting(true);
    try {
      await apiFetch("/api/airlines", { method: "POST", body });
      if (logo) URL.revokeObjectURL(logo.url);
      setLogo(null);
      setName("");
      setCode("");
      setErrors(null);
      setOpen(false);
      router.refresh();
      toast.success("Airline created.");
    } catch (error) {
      const fieldErrors = error instanceof ApiError ? fieldErrorMap(error.body) : {};
      if (error instanceof ApiError && error.status === 409 && !fieldErrors.code) {
        fieldErrors.code = error.message;
      }
      setErrors({
        message: error instanceof ApiError ? error.message : "We couldn't create the airline. Please try again.",
        fields: fieldErrors,
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !submitting && setOpen(next)}>
      <DialogTrigger asChild><Button>Create airline</Button></DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl" showCloseButton={!submitting}>
        <DialogHeader>
          <DialogTitle>Create airline</DialogTitle>
          <DialogDescription>Create an airline profile. Its code must be unique.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-5" onSubmit={submit} noValidate>
          {errors && <FormErrorSummary errors={errors.fields} labels={AIRLINE_LABELS} message={errors.message} />}
          <FormField label="Name" name="name" required error={errors?.fields.name}>
            <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} />
          </FormField>
          <FormField label="Code" name="code" required error={errors?.fields.code} hint="Use 2 or 3 uppercase letters or numbers.">
            <Input value={code} onChange={(event) => setCode(event.target.value)} maxLength={3} />
          </FormField>
          <FormField label="Logo" name="logo" hint="Optional. JPG or PNG, up to 5 MB.">
            <ImageUploader
              max={1}
              noun="logo"
              existing={logo ? [{ id: logo.id, url: logo.url }] : []}
              onAdd={addLogo}
              onRemove={removeLogo}
            />
          </FormField>
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline" disabled={submitting}>Cancel</Button></DialogClose>
            <Button type="submit" loading={submitting}>Create airline</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function HotelCreateDialog({
  countries,
  cities,
  referenceError,
}: {
  countries: Country[];
  cities: City[];
  referenceError: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [countryCode, setCountryCode] = useState("");
  const [cityId, setCityId] = useState("");
  const [description, setDescription] = useState("");
  const [starRating, setStarRating] = useState("");
  const [amenities, setAmenities] = useState<string[]>([]);
  const [amenityDraft, setAmenityDraft] = useState("");
  const [amenityInputError, setAmenityInputError] = useState<string>();
  const [photos, setPhotos] = useState<SelectedImage[]>([]);
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const nextId = useRef(0);
  const currentPhotos = useRef<SelectedImage[]>([]);
  useEffect(() => {
    currentPhotos.current = photos;
  }, [photos]);

  useEffect(
    () => () => currentPhotos.current.forEach((photo) => URL.revokeObjectURL(photo.url)),
    [],
  );

  const availableCities = cities.filter((city) => city.countryCode === countryCode);

  function addPhotos(files: File[]) {
    setPhotos((current) => [
      ...current,
      ...files.map((file) => ({
        id: `photo-${nextId.current++}`,
        url: URL.createObjectURL(file),
        file,
      })),
    ]);
  }

  function removePhoto(id: string) {
    const photo = photos.find((item) => item.id === id);
    if (!photo) return;
    URL.revokeObjectURL(photo.url);
    setPhotos((current) => current.filter((item) => item.id !== id));
  }

  function addAmenity() {
    const value = amenityDraft.trim();
    if (!value) {
      setAmenityInputError(undefined);
      return;
    }
    if (value.length > 50) {
      setAmenityInputError("Use at most 50 characters.");
      return;
    }
    setAmenities((current) => [...current, value]);
    setAmenityDraft("");
    setAmenityInputError(undefined);
  }

  function onAmenityKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      addAmenity();
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrors(null);
    const fields: Record<string, string> = {};
    const trimmedName = name.trim();
    const trimmedAddress = address.trim();
    const trimmedDescription = description.trim();
    if (!trimmedName) fields.name = "Enter the hotel name.";
    else if (trimmedName.length > 100) fields.name = "Use at most 100 characters.";
    if (!trimmedAddress) fields.address = "Enter the address.";
    else if (trimmedAddress.length > 200) fields.address = "Use at most 200 characters.";
    if (!countryCode) fields.countryCode = "Choose a country.";
    if (!cityId || !availableCities.some((city) => city.cityId === cityId)) fields.cityId = "Choose a city.";
    if (!trimmedDescription) fields.description = "Enter a description.";
    else if (trimmedDescription.length > 2000) fields.description = "Use at most 2000 characters.";
    if (!starRating) fields.starRating = "Choose a star rating.";
    if (amenities.some((amenity) => amenity.length > 50)) {
      fields.amenities = "Each amenity can be at most 50 characters.";
    }
    if (Object.keys(fields).length > 0) {
      setErrors({ fields });
      return;
    }

    const body = new FormData();
    body.append("name", trimmedName);
    body.append("address", trimmedAddress);
    body.append("countryCode", countryCode);
    body.append("cityId", cityId);
    body.append("description", trimmedDescription);
    body.append("starRating", starRating);
    amenities.forEach((amenity) => body.append("amenities", amenity));
    photos.forEach((photo) => body.append("photos", photo.file));
    setSubmitting(true);
    try {
      await apiFetch("/api/hotels", { method: "POST", body });
      photos.forEach((photo) => URL.revokeObjectURL(photo.url));
      setPhotos([]);
      setName("");
      setAddress("");
      setCountryCode("");
      setCityId("");
      setDescription("");
      setStarRating("");
      setAmenities([]);
      setAmenityDraft("");
      setAmenityInputError(undefined);
      setErrors(null);
      setOpen(false);
      router.refresh();
      toast.success("Hotel created.");
    } catch (error) {
      setErrors({
        message: error instanceof ApiError ? error.message : "We couldn't create the hotel. Please try again.",
        fields: error instanceof ApiError ? fieldErrorMap(error.body) : {},
      });
    } finally {
      setSubmitting(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !submitting && setOpen(next)}>
      <DialogTrigger asChild><Button variant="outline">Create hotel</Button></DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" showCloseButton={!submitting}>
        <DialogHeader>
          <DialogTitle>Create hotel</DialogTitle>
          <DialogDescription>Create a hotel profile using the predefined country and city lists.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-5" onSubmit={submit} noValidate>
          {referenceError && <ErrorState compact message={referenceError} onRetry={() => router.refresh()} />}
          {errors && <FormErrorSummary errors={errors.fields} labels={HOTEL_LABELS} message={errors.message} />}
          <FormField label="Name" name="name" required error={errors?.fields.name}>
            <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} />
          </FormField>
          <FormField label="Address" name="address" required error={errors?.fields.address}>
            <Input value={address} onChange={(event) => setAddress(event.target.value)} maxLength={200} />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              value={countryCode}
              onValueChange={(value) => {
                setCountryCode(value);
                setCityId("");
              }}
              disabled={Boolean(referenceError) || submitting}
            >
              <FormField label="Country" name="countryCode" required error={errors?.fields.countryCode}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Choose a country" />
                </SelectTrigger>
              </FormField>
              <SelectContent>
                {countries.map((country) => (
                  <SelectItem key={country.code} value={country.code}>
                    {country.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={cityId}
              onValueChange={setCityId}
              disabled={Boolean(referenceError) || submitting || !countryCode || availableCities.length === 0}
            >
              <FormField label="City" name="cityId" required error={errors?.fields.cityId}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Choose a city" />
                </SelectTrigger>
              </FormField>
              <SelectContent>
                {availableCities.map((city) => (
                  <SelectItem key={city.cityId} value={city.cityId}>
                    {city.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Select value={starRating} onValueChange={setStarRating} disabled={submitting}>
            <FormField label="Star rating" name="starRating" required error={errors?.fields.starRating}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Choose a star rating" />
              </SelectTrigger>
            </FormField>
            <SelectContent>
              {[1, 2, 3, 4, 5].map((rating) => (
                <SelectItem key={rating} value={String(rating)}>
                  {rating}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FormField label="Description" name="description" required error={errors?.fields.description}>
            <Textarea
              rows={5}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={2000}
            />
          </FormField>
          <div className="grid gap-3">
            <div className="flex items-start gap-2">
              <FormField
                label="Amenities"
                name="amenities"
                hint="Add each amenity separately; each can be up to 50 characters."
                error={amenityInputError ?? errors?.fields.amenities}
                className="flex-1"
              >
                <Input
                  value={amenityDraft}
                  onChange={(event) => {
                    setAmenityDraft(event.target.value);
                    setAmenityInputError(undefined);
                  }}
                  onKeyDown={onAmenityKey}
                  maxLength={50}
                />
              </FormField>
              <Button type="button" variant="secondary" className="mt-6" onClick={addAmenity} disabled={submitting}>
                Add
              </Button>
            </div>
            {amenities.length > 0 && (
              <ul className="flex flex-wrap gap-2" aria-label="Hotel amenities">
                {amenities.map((amenity, index) => (
                  <li
                    key={`${amenity}-${index}`}
                    className="inline-flex items-center gap-1.5 rounded-full bg-muted py-1 pr-1.5 pl-3 text-sm"
                  >
                    {amenity}
                    <button
                      type="button"
                      aria-label={`Remove ${amenity}`}
                      onClick={() => setAmenities((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                      className="grid size-6 place-items-center rounded-full hover:bg-background"
                      disabled={submitting}
                    >
                      <XIcon className="size-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <FormField label="Photos" name="photos" hint="Optional. JPG or PNG, up to 5 MB each, up to 5 photos." error={errors?.fields.photos}>
            <ImageUploader
              max={5}
              noun="photo"
              existing={photos.map(({ id, url }) => ({ id, url }))}
              onAdd={addPhotos}
              onRemove={removePhoto}
            />
          </FormField>
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline" disabled={submitting}>Cancel</Button></DialogClose>
            <Button type="submit" loading={submitting} disabled={Boolean(referenceError)}>
              Create hotel
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
export function ProvidersTable({
  providers,
  providerError,
  countries,
  cities,
  referenceError,
  filters,
}: ProvidersTableProps) {
  const router = useRouter();
  const [type, setType] = useState<ProviderType>(filters.type);
  const [search, setSearch] = useState(filters.search);
  const [active, setActive] = useState<ProviderFilters["active"]>(filters.active);
  const [hasModerator, setHasModerator] = useState<ProviderFilters["hasModerator"]>(filters.hasModerator);


  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    router.push(hrefFor({ type, page: 1, search: search.trim(), active, hasModerator }, 1));
  }

  // Full city and country names, raw id when a name is missing (team leader 1 Dec, as favourites 24 Nov).
  const cityNames: Record<string, string> = Object.fromEntries(cities.map((city) => [city.cityId, city.name]));
  const countryNames: Record<string, string> = Object.fromEntries(countries.map((country) => [country.code, country.name]));
  const providerColumn: Column<Provider> =
    filters.type === "airline"
      ? { header: "Code", cell: (provider) => provider.code ?? "" }
      : {
          header: "Location",
          cell: (provider) =>
            `${cityNames[provider.cityId ?? ""] ?? provider.cityId ?? ""}, ${countryNames[provider.countryCode ?? ""] ?? provider.countryCode ?? ""}`,
        };
  const columns: Column<Provider>[] = [
    { header: "Name", cell: (provider) => <span className="font-medium">{provider.name}</span> },
    providerColumn,
    {
      header: "Moderators",
      cell: (provider) =>
        provider.moderators.length === 0 ? (
          "None"
        ) : (
          <ul className="grid gap-1">
            {provider.moderators.map((moderator) => (
              <li key={moderator.id}>
                <span className="block font-medium">{moderator.name}</span>
                <span className="block text-sm text-muted-foreground">{moderator.email}</span>
              </li>
            ))}
          </ul>
        ),
    },
    {
      header: "Status",
      cell: (provider) => <StatusBadge kind="provider" status={provider.active ? "active" : "inactive"} />,
    },
    { header: "Created", cell: (provider) => formatDate(provider.createdAt) },
    {
      header: "Actions",
      align: "end",
      cell: (provider) => <ProviderActions provider={provider} />,
    },
  ];

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap gap-2">
        <AirlineCreateDialog />
        <HotelCreateDialog countries={countries} cities={cities} referenceError={referenceError} />
      </div>
      <form
        className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-5"
        onSubmit={applyFilters}
      >
        <Select value={type} onValueChange={(value) => setType(value === "hotel" ? "hotel" : "airline")}>
          <FormField label="Provider type" name="type">
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
          </FormField>
          <SelectContent>
            <SelectItem value="airline">Airline</SelectItem>
            <SelectItem value="hotel">Hotel</SelectItem>
          </SelectContent>
        </Select>
        <FormField label="Search" name="search">
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={type === "airline" ? "Name or code" : "Name"} />
        </FormField>
        <Select
          value={active || "all"}
          onValueChange={(value) => setActive(value === "all" ? "" : value === "true" ? "true" : "false")}
        >
          <FormField label="Status" name="active">
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
          </FormField>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="true">Active</SelectItem>
            <SelectItem value="false">Inactive</SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={hasModerator || "all"}
          onValueChange={(value) =>
            setHasModerator(value === "all" ? "" : value === "true" ? "true" : "false")
          }
        >
          <FormField label="Moderator" name="hasModerator">
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
          </FormField>
          <SelectContent>
            <SelectItem value="all">All providers</SelectItem>
            <SelectItem value="true">Has moderator</SelectItem>
            <SelectItem value="false">No moderator</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex flex-wrap content-end items-end gap-2">
          <Button type="submit" className="flex-1">
            Apply filters
          </Button>
          <Button variant="outline" className="flex-1" asChild>
            <a href="/admin/providers">Clear filters</a>
          </Button>
        </div>
      </form>
      {providers ? (
        <>
          <DataTable
            caption="Providers"
            rows={providers.items}
            rowKey={(provider) => provider.id}
            columns={columns}
            empty={
              <EmptyState
                title="No providers match these filters"
                line="Nothing here... try another search?"
                description="Try changing the search term or filters."
                compact
              />
            }
          />
          <PaginationBar
            page={providers.page}
            totalPages={providers.totalPages}
            total={providers.total}
            pageSize={providers.pageSize}
            hrefFor={(page) => hrefFor(filters, page)}
          />
        </>
      ) : (
        <ErrorState
          message={providerError ?? "We couldn't load providers. Please try again."}
          onRetry={() => router.refresh()}
        />
      )}
    </div>
  );
}
