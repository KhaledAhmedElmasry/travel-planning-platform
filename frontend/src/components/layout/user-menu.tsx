"use client";

// Profile menu in the header (role home GEN-14, ACC-09 profile, ACC-08 password, ACC-06 logout).
// Log out sits at the bottom, separated from the other items.
import Link from "next/link";
import { LogOutIcon } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLogOut } from "@/components/layout/log-out-button";
import { ACCOUNT_NAV, forRole, HOME_FOR_ROLE } from "@/lib/nav";
import { initials, ROLE_LABEL, type SessionUser } from "@/lib/session";

export function UserMenu({ user }: { user: SessionUser }) {
  const { leaving, logOut } = useLogOut();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Account menu for ${user.name}`}
        className="grid size-11 place-items-center rounded-full"
      >
        <Avatar className="size-9 border border-border">
          <AvatarFallback className="bg-muted text-[13px] font-semibold text-link">
            {initials(user.name)}
          </AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="grid gap-0.5">
          <span className="truncate font-semibold text-foreground">{user.name}</span>
          <span className="truncate text-xs font-normal text-subtle-foreground">
            {ROLE_LABEL[user.role]} · {user.email}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {/* Back to the role home from any page, e.g. a public page opened from a dashboard (GEN-14). */}
        <DropdownMenuItem asChild>
          <Link href={HOME_FOR_ROLE[user.role]}>{user.role === "user" ? "Home" : "Dashboard"}</Link>
        </DropdownMenuItem>
        {/* Staff reach the public pages from a dashboard, e.g. the admin hides or unhides a review on a hotel page (GEN-10). */}
        {user.role !== "user" && (
          <DropdownMenuItem asChild>
            <Link href="/">View website</Link>
          </DropdownMenuItem>
        )}
        {forRole(ACCOUNT_NAV, user.role).map((item) => (
          <DropdownMenuItem key={item.href} asChild>
            <Link href={item.href}>{item.label}</Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={logOut} disabled={leaving} className="text-error focus:text-error">
          <LogOutIcon className="size-4" aria-hidden="true" />
          {leaving ? "Logging out…" : "Log out"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
