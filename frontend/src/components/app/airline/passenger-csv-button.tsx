"use client";

// PassengerCsvButton
// Part: T5 Airline dashboard
// Requirements: FLT-29
// Used by: P-39
// Spec: MILESTONE2_FRONTEND_SPEC.md sections 3 and 6. Build it from kit parts (design-system/yallaway/MASTER.md 6.2).
import { useState } from "react";
import { DownloadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiError, apiBlob } from "@/lib/api";
import { toast } from "sonner";

export function PassengerCsvButton({ flightId }: { flightId: string }) {
  const [downloading, setDownloading] = useState(false);

  async function downloadPassengers() {
    setDownloading(true);
    try {
      const { blob, filename } = await apiBlob(
        `/api/flights/${encodeURIComponent(flightId)}/passengers/export`,
      );
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename ?? "passengers.csv";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success("Passenger list downloaded.");
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "We couldn't export the passenger list. Please try again.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Button variant="outline" onClick={downloadPassengers} loading={downloading}>
      <DownloadIcon aria-hidden="true" />
      Export passenger CSV
    </Button>
  );
}
