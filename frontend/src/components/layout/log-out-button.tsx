"use client";

// Log out (ACC-06): used by the profile menu and by the forced change-password screen, which has no menu.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ApiError, apiFetch } from "@/lib/api";

/** `logOut` ends the session and goes to the guest home; `leaving` is true while it runs. */
export function useLogOut() {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);

  async function logOut() {
    setLeaving(true);
    try {
      // POST /api/auth/logout revokes the session and clears both cookies (ACC-06).
      // A 401 means the session had already ended: the user is logged out either way.
      await apiFetch("/api/auth/logout", { method: "POST", redirectOnAuthFail: false }).catch((error: unknown) => {
        if (!(error instanceof ApiError && error.status === 401)) throw error;
      });
      router.push("/");
      router.refresh();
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
