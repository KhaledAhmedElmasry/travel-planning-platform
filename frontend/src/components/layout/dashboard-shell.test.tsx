// DashboardShell logo links. Only the Next.js router is faked (the menus read it).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { DashboardShell } from "./dashboard-shell";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/reports",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

afterEach(cleanup);

// source: Excel GEN-14 (Mandatory row 102) "correctly structured menus, and intuitive navigation"; ACC-04 role homes
// (team leader 23 Nov: airline moderator /airline, hotel moderator /hotel, admin /admin); finding F-fe-shell-auth-2
// (logos leading to the guest home "/"). The phone menu's logo is the same as the sidebar's: not in source (Q0).
test.each([
  ["admin", "/admin"],
  ["airline_moderator", "/airline"],
  ["hotel_moderator", "/hotel"],
] as const)("every logo of a %s dashboard, the phone menu's too, leads to %s", (role, home) => {
  render(
    <DashboardShell user={{ id: "a1", name: "Mona Adel", email: "mona@example.com", role }}>
      <p>content</p>
    </DashboardShell>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  // hidden: the open phone menu hides the rest of the page from assistive tech (aria-hidden); count every logo.
  const logos = screen.getAllByRole("link", { name: "Yallaway home", hidden: true });
  expect(logos.map((link) => link.getAttribute("href"))).toEqual([home, home, home]);
});

// source: Excel GEN-10 / GEN-14 (see user-menu.test.tsx): the sidebar links to the public website.
test("the dashboard sidebar links to the public website", () => {
  render(
    <DashboardShell user={{ id: "a1", name: "Mona Adel", email: "mona@example.com", role: "admin" }}>
      <p>content</p>
    </DashboardShell>,
  );
  expect(screen.getByRole("link", { name: "View website" }).getAttribute("href")).toBe("/");
});
