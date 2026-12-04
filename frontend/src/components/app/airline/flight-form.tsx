"use client";

// FlightForm
// Part: T5 Airline dashboard
// Requirements: FLT-03, FLT-05
// Used by: P-37, P-38
// Spec: MILESTONE2_FRONTEND_SPEC.md sections 3 and 6. Build it from kit parts (design-system/yallaway/MASTER.md 6.2).
import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { DateTimePicker } from "@/components/app/date-time-picker";
import { FormErrorSummary } from "@/components/app/form-error-summary";
import { FormField } from "@/components/app/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError, apiFetch } from "@/lib/api";
import { fieldErrorMap } from "@/lib/api-error";
import { toast } from "sonner";
import { ErrorState } from "@/components/app/error-state";

export type FlightFormAirport = {
  iataCode: string;
  name: string;
  cityId: string;
  cityName: string;
  countryCode: string;
  timeZone: string;
};

type FlightFields = {
  departureAirport: string;
  arrivalAirport: string;
  departureLocal: string;
  arrivalLocal: string;
};

/** The part of the Flight the backend returns that this form uses (openapi Flight). */
type FlightResponse = FlightFields & { id: string };
type CreateFlightRequest = FlightFields & { flightNumber: string };
type UpdateFlightRequest = Partial<FlightFields>;

type CreateProps = {
  mode: "create";
  airports: FlightFormAirport[];
};

type EditProps = {
  mode: "edit";
  flightId: string;
  airports: FlightFormAirport[];
  initial: FlightFields;
  /** Supplied by P-38 from the airline flight list's authoritative hasBookings field. */
  airportsLocked: boolean;
};

type FlightFormProps = CreateProps | EditProps;
type FieldErrors = Record<string, string>;

const FIELD_LABELS: Record<string, string> = {
  flightNumber: "Flight number",
  departureAirport: "Departure airport",
  arrivalAirport: "Arrival airport",
  departureLocal: "Departure date and time",
  arrivalLocal: "Arrival date and time",
};

/** The time field a 400 message of POST / PATCH /api/flights is about; the backend sends these without fieldErrors. */
function timeFieldOf(message: string): "departureLocal" | "arrivalLocal" | undefined {
  if (message.startsWith("departureLocal ") || message.startsWith("The departure must be")) return "departureLocal";
  if (message.startsWith("arrivalLocal ") || message.startsWith("The arrival must be")) return "arrivalLocal";
  return undefined;
}

function todayAtTimeZone(timeZone?: string): string | undefined {
  if (!timeZone) return undefined;
  try {
    const values = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const parts = Object.fromEntries(values.map(({ type, value }) => [type, value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  } catch {
    return undefined;
  }
}

export function FlightForm(props: FlightFormProps) {
  const router = useRouter();
  const editProps = props.mode === "edit" ? props : null;
  const isCreate = editProps === null;
  const [saved, setSaved] = useState(editProps?.initial ?? null);
  const [flightNumber, setFlightNumber] = useState("");
  const [departureAirport, setDepartureAirport] = useState(editProps?.initial.departureAirport ?? "");
  const [arrivalAirport, setArrivalAirport] = useState(editProps?.initial.arrivalAirport ?? "");
  const [departureLocal, setDepartureLocal] = useState(editProps?.initial.departureLocal ?? "");
  const [arrivalLocal, setArrivalLocal] = useState(editProps?.initial.arrivalLocal ?? "");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<string>();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  // The backend accepts any letter case and spaces around the number.
  const normalisedNumber = flightNumber.trim().toUpperCase();
  const departure = props.airports.find((airport) => airport.iataCode === departureAirport);
  const arrival = props.airports.find((airport) => airport.iataCode === arrivalAirport);
  const airportReferenceMissing = (departureAirport !== "" && !departure) || (arrivalAirport !== "" && !arrival);
  const airportsLocked = editProps?.airportsLocked ?? false;
  const hasEditChanges = saved === null || departureAirport !== saved.departureAirport ||
    arrivalAirport !== saved.arrivalAirport || departureLocal !== saved.departureLocal ||
    arrivalLocal !== saved.arrivalLocal;

  function clearFieldError(field: string) {
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
    setMessage(undefined);
  }

  /** GEN-14: back to the last saved flight, without its messages. */
  function discard() {
    if (!saved) return;
    setDepartureAirport(saved.departureAirport);
    setArrivalAirport(saved.arrivalAirport);
    setDepartureLocal(saved.departureLocal);
    setArrivalLocal(saved.arrivalLocal);
    setErrors({});
    setMessage(undefined);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current) return;
    const nextErrors: FieldErrors = {};
    if (isCreate && !normalisedNumber) nextErrors.flightNumber = "Enter a flight number.";
    if (isCreate && normalisedNumber && !/^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/.test(normalisedNumber)) {
      nextErrors.flightNumber = "The flight number must look like MS911.";
    }
    if (!departureAirport) nextErrors.departureAirport = "Choose a departure airport.";
    if (!arrivalAirport) nextErrors.arrivalAirport = "Choose an arrival airport.";
    if (departureAirport && departureAirport === arrivalAirport) {
      nextErrors.arrivalAirport = "Choose an airport different from the departure airport.";
    }
    if (!departureLocal) nextErrors.departureLocal = "Choose the local departure date and time.";
    if (!arrivalLocal) nextErrors.arrivalLocal = "Choose the local arrival date and time.";
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      setMessage("Please check the highlighted flight details.");
      return;
    }

    void saveFlight();
  }

  async function saveFlight() {
    savingRef.current = true;
    setSaving(true);
    let leaving = false;
    setErrors({});
    setMessage(undefined);
    try {
      if (props.mode === "create") {
        const body: CreateFlightRequest = {
          flightNumber: normalisedNumber,
          departureAirport,
          arrivalAirport,
          departureLocal,
          arrivalLocal,
        };
        const created = await apiFetch<FlightResponse>("/api/flights", { method: "POST", json: body });
        toast.success("Flight created.");
        // The form stays locked while the new flight's page loads, so the flight cannot be created twice.
        leaving = true;
        router.push(`/airline/flights/${encodeURIComponent(created.id)}`);
      } else {
        const body: UpdateFlightRequest = {
          ...(departureAirport !== saved?.departureAirport ? { departureAirport } : {}),
          ...(arrivalAirport !== saved?.arrivalAirport ? { arrivalAirport } : {}),
          ...(departureLocal !== saved?.departureLocal ? { departureLocal } : {}),
          ...(arrivalLocal !== saved?.arrivalLocal ? { arrivalLocal } : {}),
        };
        if (Object.keys(body).length === 0) return;
        const updated = await apiFetch<FlightResponse>(`/api/flights/${encodeURIComponent(props.flightId)}`, {
          method: "PATCH",
          json: body,
        });
        setSaved({
          departureAirport: updated.departureAirport,
          arrivalAirport: updated.arrivalAirport,
          departureLocal: updated.departureLocal,
          arrivalLocal: updated.arrivalLocal,
        });
        toast.success("Flight updated.");
        router.refresh();
      }
    } catch (error) {
      if (error instanceof ApiError) {
        const fields = fieldErrorMap(error.body);
        const timeField = error.status === 400 ? timeFieldOf(error.message) : undefined;
        if (timeField) fields[timeField] = error.message;
        if (error.status === 409 && props.mode === "create") fields.flightNumber = error.message;
        setErrors(fields);
        setMessage(error.body?.message ?? "We couldn't save the flight. Check the details and try again.");
      } else {
        // A network failure is a toast, as on every dashboard form (GEN-17).
        toast.error("We couldn't reach the service to save the flight. Check your connection and try again.");
      }
    } finally {
      if (!leaving) {
        savingRef.current = false;
        setSaving(false);
      }
    }
  }

  if (airportReferenceMissing) {
    return <ErrorState message="The flight's airport is missing from the current airport list, so its local time zone cannot be shown safely. Refresh the airport data or contact your administrator." />;
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid grid-cols-1 gap-5 rounded-xl border border-border bg-card p-4 sm:p-6">
      {/* Only until the next edit: the summary takes the focus each time its errors change. */}
      {message && <FormErrorSummary errors={errors} labels={FIELD_LABELS} message={message} />}

      {isCreate && (
        <FormField
          label="Flight number"
          name="flightNumber"
          required
          error={errors.flightNumber}
          hint="For example MS911."
        >
          <Input
            value={flightNumber}
            onChange={(event) => {
              setFlightNumber(event.target.value);
              clearFieldError("flightNumber");
            }}
            autoComplete="off"
            required
          />
        </FormField>
      )}

      {!isCreate && (
        <p className="text-sm text-muted-foreground">
          Flight number is not editable. Airport changes are locked when this flight has bookings.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Select
          value={departureAirport}
          disabled={airportsLocked}
          onValueChange={(value) => {
            setDepartureAirport(value);
            clearFieldError("departureAirport");
            if (value === arrivalAirport) {
              setArrivalAirport("");
              clearFieldError("arrivalAirport");
            }
          }}
        >
          <FormField
            label="Departure airport"
            name="departureAirport"
            required
            error={errors.departureAirport}
            hint={airportsLocked ? "Airport changes are locked because this flight has bookings." : undefined}
            className="grid-cols-1"
          >
            <SelectTrigger className="w-full" disabled={airportsLocked}>
              <SelectValue placeholder="Choose an airport" />
            </SelectTrigger>
          </FormField>
          <SelectContent>
            {props.airports.map((airport) => (
              <SelectItem key={airport.iataCode} value={airport.iataCode}>
                {airport.iataCode} · {airport.name} — {airport.cityName}, {airport.countryCode}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={arrivalAirport}
          disabled={airportsLocked}
          onValueChange={(value) => {
            setArrivalAirport(value);
            clearFieldError("arrivalAirport");
          }}
        >
          <FormField
            label="Arrival airport"
            name="arrivalAirport"
            required
            error={errors.arrivalAirport}
            hint={airportsLocked ? "Airport changes are locked because this flight has bookings." : undefined}
            className="grid-cols-1"
          >
            <SelectTrigger className="w-full" disabled={airportsLocked}>
              <SelectValue placeholder="Choose an airport" />
            </SelectTrigger>
          </FormField>
          <SelectContent>
            {props.airports
              .filter((airport) => airport.iataCode !== departureAirport)
              .map((airport) => (
                <SelectItem key={airport.iataCode} value={airport.iataCode}>
                  {airport.iataCode} · {airport.name} — {airport.cityName}, {airport.countryCode}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField
          label="Departure date and time"
          name="departureLocal"
          required
          error={errors.departureLocal}
        >
          <DateTimePicker
            value={departureLocal}
            onChange={(value) => {
              setDepartureLocal(value ?? "");
              clearFieldError("departureLocal");
            }}
            airport={departure?.iataCode}
            timeZone={departure?.timeZone}
            min={todayAtTimeZone(departure?.timeZone)}
          />
        </FormField>
        <FormField
          label="Arrival date and time"
          name="arrivalLocal"
          required
          error={errors.arrivalLocal}
        >
          <DateTimePicker
            value={arrivalLocal}
            onChange={(value) => {
              setArrivalLocal(value ?? "");
              clearFieldError("arrivalLocal");
            }}
            airport={arrival?.iataCode}
            timeZone={arrival?.timeZone}
            min={todayAtTimeZone(arrival?.timeZone)}
          />
        </FormField>
      </div>

      <div className="flex flex-wrap justify-end gap-3">
        {!isCreate && (
          <Button type="button" variant="ghost" onClick={discard} disabled={saving || !hasEditChanges}>
            Discard changes
          </Button>
        )}
        <Button type="submit" loading={saving} disabled={saving || !hasEditChanges}>
          {isCreate ? "Create flight" : "Save flight changes"}
        </Button>
      </div>
    </form>
  );
}
