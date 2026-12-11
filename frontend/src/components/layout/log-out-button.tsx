"use client";

// Log out (ACC-06): used by the profile menu and by the forced change-password screen, which has no menu.
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ApiError, apiFetch } from "@/lib/api";

/** `logOut` ends the session and goes to the guest home; `leaving` is true while it runs. */
export function useLogOut() {
  const [leaving, setLeaving] = useState(false);

  async function logOut() {
    setLeaving(true);
    try {
      // POST /api/auth/logout revokes the session and clears both cookies (ACC-06).
      // A 401 means the session had already ended: the user is logged out either way.
      await apiFetch("/api/auth/logout", { method: "POST", redirectOnAuthFail: false }).catch((error: unknown) => {
        if (!(error instanceof ApiError && error.status === 401)) throw error;
      });
      // A full page load, not router.push: the home page is cached (ISR) and its header found the user
      // itself, so a client-side move from "/" to "/" kept showing the account and "Logging out…".
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full reload is wanted here
      window.location.assign("/");
    } catch {
      toast.error("We couldn't log you out. Try again.");
      setLeaving(false);
    }
  }

  return { leaving, logOut };
}

export function LogOutButton() {
  const { leaving, logOut } = useLogOut();
  return (
    <Button type="button" variant="link" loading={leaving} onClick={logOut}>
      Log out
    </Button>
  );
}
