// SiteHeader verify-email reminder (ACC-02 bonus, Q32).
// source: Requirements UPDATED.xlsx Bonus row 2 ACC-02 "send a verification link by email after registration
// and block booking until the email is verified"; Q32 answer (01-questions.md:76): the block stays off,
// "but the frontend should remind the user to verify". Form, text and placement: not in source (Q0).
// Only the Next.js router is faked (the header's menus read it).
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { SiteHeader } from "./site-header";
import type { SessionUser } from "@/lib/session";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

afterEach(cleanup);

// A registered user (ACC-01); name and email are Q0 values.
const traveler: SessionUser = { id: "u1", name: "Mona Adel", email: "mona@example.com", role: "user" };

// Q0 text: names the address the link was sent to (ACC-02 "send a verification link by email").
const REMINDER = "Please verify your email address: open the link we sent to mona@example.com.";

test("a logged-in traveler whose email is not verified sees the reminder (Q32)", () => {
  render(<SiteHeader user={{ ...traveler, emailVerified: false }} />);
  expect(screen.getByRole("status").textContent).toBe(REMINDER);
});

test("a traveler whose email is verified sees no reminder (Q32)", () => {
  render(<SiteHeader user={{ ...traveler, emailVerified: true }} />);
  expect(screen.queryByRole("status")).toBeNull();
});

test("a guest sees no reminder (Q32: only for a user who has an email to verify)", () => {
  render(<SiteHeader user={null} />);
  expect(screen.queryByRole("status")).toBeNull();
});

test("no reminder when /auth/me does not say the email is unverified (field missing; Q0)", () => {
  render(<SiteHeader user={traveler} />);
  expect(screen.queryByRole("status")).toBeNull();
});
