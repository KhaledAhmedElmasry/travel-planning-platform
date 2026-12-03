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
