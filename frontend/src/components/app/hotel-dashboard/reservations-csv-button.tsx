"use client";

// ReservationsCsvButton
// Part: T6 Hotel dashboard
// Requirements: HTL-22 + Q21 ANSWER (the hotel moderator exports the list of their hotel's reservations)
// Used by: P-47. Same approach as the airline PassengerCsvButton (FLT-29).
// Endpoint: GET /api/hotels/{id}/reservations/export (CSV of Confirmed and Completed reservations).
import { useState } from "react";
import { DownloadIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ApiError, apiBlob } from "@/lib/api";

export function ReservationsCsvButton({ hotelId }: { hotelId: string }) {
  const [downloading, setDownloading] = useState(false);

  async function downloadReservations() {
    setDownloading(true);
    try {
      const { blob, filename } = await apiBlob(`/api/hotels/${encodeURIComponent(hotelId)}/reservations/export`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename ?? "reservations.csv";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success("Reservation list downloaded.");
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "We couldn't export the reservations. Please try again.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Button variant="outline" onClick={downloadReservations} loading={downloading}>
      <DownloadIcon aria-hidden="true" />
      Export reservations CSV
    </Button>
  );
}
