// SiteHeader verify-email reminder (ACC-02 bonus, Q32).
// source: Requirements UPDATED.xlsx Bonus row 2 ACC-02 "send a verification link by email after registration
// and block booking until the email is verified"; Q32 answer (01-questions.md:76): the block stays off,
// "but the frontend should remind the user to verify". Form, text and placement: not in source (Q0).
// Only the Next.js router is faked (the header's menus read it).
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
import { SiteHeader } from "./site-header";
import type { SessionUser } from "@/lib/session";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  toast.success.mockReset();
  toast.error.mockReset();
});

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// A registered user (ACC-01); name and email are Q0 values.
const traveler: SessionUser = { id: "u1", name: "Mona Adel", email: "mona@example.com", role: "user" };

// Q0 text: names the address the link was sent to (ACC-02 "send a verification link by email").
const REMINDER = "Please verify your email address: open the link we sent to mona@example.com.";

test("a logged-in traveler whose email is not verified sees the reminder (Q32)", () => {
  render(<SiteHeader user={{ ...traveler, emailVerified: false }} />);
  expect(screen.getByRole("status").textContent).toBe(REMINDER);
});

// source: Requirements UPDATED.xlsx Mandatory GEN-16 "The interface shall be responsive across desktop, tablet,
// and mobile screen sizes"; Project description updated.md "responsive public and authenticated pages".
// A long email (one unbroken word) must be able to break so the reminder fits a phone screen. jsdom has no
// layout, so this checks the class that sets overflow-wrap: anywhere (Tailwind wrap-anywhere); the Playwright
// check of the page width at 375 px is in the e2e suite.
test("the reminder lets a long email address wrap so it fits a phone screen (GEN-16)", () => {
  const longEmail = "audit.blogx.1796480596232@example.test";
  render(<SiteHeader user={{ ...traveler, email: longEmail, emailVerified: false }} />);
  expect(screen.getByRole("status").classList.contains("wrap-anywhere")).toBe(true);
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

// Resend link: Khaled's decision 2026-12-03 ("Yes, add resend") for ACC-02 (the link works 24 h, once);
// feedback per GEN-16 (Mandatory row 104: "clear feedback for user actions, including loading, success,
// and error states"). Button text, loading text and the fallback message: not in source (Q0).
test("Resend link posts to /api/auth/resend-verification and shows the backend's success message", async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    jsonResponse(200, { message: "A new verification link was sent to your email address." }),
  );
  vi.stubGlobal("fetch", fetchMock);
  render(<SiteHeader user={{ ...traveler, emailVerified: false }} />);

  fireEvent.click(screen.getByRole("button", { name: "Resend link" }));

  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith("A new verification link was sent to your email address."),
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe("/api/auth/resend-verification");
  expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("POST");
  expect(toast.error).not.toHaveBeenCalled();
});

test("while the request runs the button is disabled and says Sending… (GEN-16 loading state)", async () => {
  let answer: (res: Response) => void = () => {};
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise<Response>((resolve) => (answer = resolve))));
  render(<SiteHeader user={{ ...traveler, emailVerified: false }} />);

  fireEvent.click(screen.getByRole("button", { name: "Resend link" }));

  const busy = await screen.findByRole("button", { name: "Sending…" });
  expect((busy as HTMLButtonElement).disabled).toBe(true);
  answer(jsonResponse(200, { message: "A new verification link was sent to your email address." }));
  const again = await screen.findByRole("button", { name: "Resend link" });
  expect((again as HTMLButtonElement).disabled).toBe(false);
});

test("a refused resend (429 too soon) shows the backend's message as an error", async () => {
  const message = "A verification link was sent less than a minute ago. Please wait a minute and try again.";
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      jsonResponse(429, { statusCode: 429, error: "TOO_MANY_REQUESTS", message, path: "/api/auth/resend-verification", timestamp: "2026-12-03T10:00:00.000Z" }),
    ),
  );
  render(<SiteHeader user={{ ...traveler, emailVerified: false }} />);

  fireEvent.click(screen.getByRole("button", { name: "Resend link" }));

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
  expect(toast.success).not.toHaveBeenCalled();
});

test("a network failure shows a retry message (Q0 text)", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
  render(<SiteHeader user={{ ...traveler, emailVerified: false }} />);

  fireEvent.click(screen.getByRole("button", { name: "Resend link" }));

  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith("We couldn't send a new link. Please try again."),
  );
});

test("a verified traveler has no Resend link button", () => {
  render(<SiteHeader user={{ ...traveler, emailVerified: true }} />);
  expect(screen.queryByRole("button", { name: "Resend link" })).toBeNull();
});

// Role home links (GEN-14, Mandatory row 102: "correctly structured menus, and intuitive navigation. Users shall be
// able to return to previous pages"; ACC-04, Mandatory row 3: each role has a home page: user /home, airline
// moderator /airline, hotel moderator /hotel, admin /admin, team leader 23 Nov). Findings F-fe-shell-auth-1 (a
// traveler had no link to /home) and F-fe-shell-auth-2 (admins and moderators on public pages had no link back to
// their dashboard). Where the links sit (logo + first profile-menu item) and their labels: not in source (Q0).
const ROLE_HOMES = [
  ["user", "/home", "Home"],
  ["admin", "/admin", "Dashboard"],
  ["airline_moderator", "/airline", "Dashboard"],
  ["hotel_moderator", "/hotel", "Dashboard"],
] as const;

test.each(ROLE_HOMES)("for a %s the logo leads to %s, in the header and in the phone menu", (role, home) => {
  render(<SiteHeader user={{ ...traveler, role }} />);
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  // hidden: the open phone menu hides the rest of the page from assistive tech (aria-hidden); count both logos.
  const logos = screen.getAllByRole("link", { name: "Yallaway home", hidden: true });
  expect(logos.map((link) => link.getAttribute("href"))).toEqual([home, home]);
});

test("for a guest the logo leads to the guest home /", () => {
  render(<SiteHeader user={null} />);
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  // hidden: the open phone menu hides the rest of the page from assistive tech (aria-hidden); count both logos.
  const logos = screen.getAllByRole("link", { name: "Yallaway home", hidden: true });
  expect(logos.map((link) => link.getAttribute("href"))).toEqual(["/", "/"]);
});

test.each(ROLE_HOMES)("the profile menu of a %s starts with a link to %s", async (role, home, label) => {
  render(<SiteHeader user={{ ...traveler, role }} />);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Account menu for Mona Adel" }), { button: 0, ctrlKey: false });
  const items = await screen.findAllByRole("menuitem");
  expect(items[0].textContent).toBe(label);
  expect(items[0].getAttribute("href")).toBe(home);
});
