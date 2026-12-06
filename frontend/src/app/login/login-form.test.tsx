// P-02 Log in form (ACC-04, ACC-05, ACC-10). Only the network (fetch) and the page change (navigate) are faked.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LoginForm, LoginFormFromUrl } from "./login-form";

// The URL the page was opened with (only LoginFormFromUrl reads it).
const url = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(url.search) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function account(role: string, mustChangePassword = false) {
  return { id: "u1", name: "Demo", email: "demo.user@yallaway.local", role, mustChangePassword };
}

function logIn(email = "demo.user@yallaway.local", password = "Secret123") {
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: email } });
  fireEvent.change(screen.getByLabelText(/^password/i), { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: "Log in" }));
}

// source: Excel ACC-04 - "log in with email and password and land on their role's home page";
// role home paths confirmed by the team leader in chat (23 Nov): user -> /home
test("a registered user who logs in lands on /home", async () => {
  const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, account("user")));
  vi.stubGlobal("fetch", fetchMock);
  const navigate = vi.fn();
  render(<LoginForm navigate={navigate} />);

  logIn();

  await waitFor(() => expect(navigate).toHaveBeenCalledWith("/home"));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/auth/login");
  expect(init.method).toBe("POST");
  expect(JSON.parse(init.body)).toEqual({ email: "demo.user@yallaway.local", password: "Secret123" });
  expect(navigate).toHaveBeenCalledWith("/home");
});

// source: Excel ACC-04 - land on the role's home page; paths confirmed by the team leader in chat (23 Nov)
test.each([
  ["admin", "/admin"],
  ["airline_moderator", "/airline"],
  ["hotel_moderator", "/hotel"],
])("a %s who logs in lands on %s", async (role, home) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(200, account(role))));
  const navigate = vi.fn();
  render(<LoginForm navigate={navigate} />);

  logIn();

  await waitFor(() => expect(navigate).toHaveBeenCalledWith(home));
});

// source: Excel ACC-10 - a guest sent to login is returned "to that action afterwards"
test("after login the user returns to the pending action", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(200, account("user"))));
  const navigate = vi.fn();
  render(<LoginForm returnTo="/hotels/h1/book?rooms=2" navigate={navigate} />);

  logIn();

  await waitFor(() => expect(navigate).toHaveBeenCalledWith("/hotels/h1/book?rooms=2"));
});

// source: Excel ACC-07a / ACC-13 - a temporary password must be replaced at the next login;
// team leader in chat (23 Nov): go to /account/password first and keep the pending action
test("an account with a temporary password goes to /account/password and keeps the pending action", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(200, account("user", true))));
  const navigate = vi.fn();
  render(<LoginForm returnTo="/bookings" navigate={navigate} />);

  logIn();

  await waitFor(() => expect(navigate).toHaveBeenCalledWith("/account/password?returnTo=%2Fbookings"));
});

function apiError(statusCode: number, message: string, fieldErrors?: { field: string; messages: string[] }[]) {
  return { statusCode, error: "x", message, ...(fieldErrors ? { fieldErrors } : {}) };
}

// source: Excel ACC-04 - "On failure it shall show a generic 'invalid email or password' message";
// team leader in chat (23 Nov): show the backend's message text
test("wrong email or password shows the generic message and stays on the page", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(401, apiError(401, "Invalid email or password"))));
  const navigate = vi.fn();
  render(<LoginForm navigate={navigate} />);

  logIn();

  expect((await screen.findByRole("alert")).textContent).toContain("Invalid email or password");
  expect(navigate).not.toHaveBeenCalled();
});

// source: Excel ACC-04 - "Suspended accounts shall see an 'account suspended' message"
test("a suspended account sees the account suspended message", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(403, apiError(403, "Account suspended"))));
  const navigate = vi.fn();
  render(<LoginForm navigate={navigate} />);

  logIn();

  expect((await screen.findByRole("alert")).textContent).toContain("Account suspended");
  expect(navigate).not.toHaveBeenCalled();
});

// source: Excel ACC-05 - after 5 failed attempts the account is locked for 15 minutes "and show a lockout message"
test("a locked account sees the lockout message", async () => {
  const text = "Account locked after 5 failed login attempts. Try again in 15 minutes";
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(403, apiError(403, text))));
  render(<LoginForm navigate={vi.fn()} />);

  logIn();

  expect((await screen.findByRole("alert")).textContent).toContain(text);
});

// source: Excel ACC-04 - "On failure it shall show a generic 'invalid email or password' message" + Q31 answer:
// a malformed email is a failed login too. Replaces the old test that showed an email format error under
// the field (the backend no longer checks the format, fix F-auth-7). The form must send it, not block it.
test("a malformed email is sent and shows only the generic message", async () => {
  const fetchMock = vi.fn().mockResolvedValue(jsonResponse(401, apiError(401, "Invalid email or password")));
  vi.stubGlobal("fetch", fetchMock);
  const navigate = vi.fn();
  render(<LoginForm navigate={navigate} />);

  logIn("not-an-email");

  expect((await screen.findByRole("alert")).textContent).toContain("Invalid email or password");
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ email: "not-an-email", password: "Secret123" });
  expect(screen.getByLabelText(/email/i).getAttribute("aria-invalid")).not.toBe("true");
  expect(navigate).not.toHaveBeenCalled();
});

// source: Excel GEN-02 - field-level validation messages next to each field
// (the login DTO still answers an empty password with fieldErrors password "Password is required")
test("a field error from the backend is shown under that field", async () => {
  const body = apiError(400, "Validation failed", [{ field: "password", messages: ["Password is required"] }]);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(400, body)));
  render(<LoginForm navigate={vi.fn()} />);

  logIn("demo.user@yallaway.local", "");

  await screen.findByRole("alert");
  const field = screen.getByLabelText(/^password/i);
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(field.getAttribute("aria-describedby")!)?.textContent).toBe("Password is required");
});

// source: Excel GEN-16 - loading feedback on every action
test("the button is disabled while logging in", async () => {
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise(() => {})));
  render(<LoginForm navigate={vi.fn()} />);

  logIn();

  await waitFor(() => expect(screen.getByRole("button", { name: "Log in" }).hasAttribute("disabled")).toBe(true));
});

// source: team leader in chat (23 Nov) - show the "Forgot password?" link (ACC-07 bonus) now;
// Excel ACC-01 - guests register (sign-up page /signup, route merged in #258)
test("the form links to sign up and to forgot password", () => {
  render(<LoginForm navigate={vi.fn()} />);

  expect(screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe("/forgot-password");
  expect(screen.getByRole("link", { name: "Sign up" }).getAttribute("href")).toBe("/signup");
});

// source: Excel ACC-10 + team leader in chat (23 Nov) - the pending action survives switching to sign up
test("the Sign up link keeps the pending action", () => {
  render(<LoginForm returnTo="/bookings" navigate={vi.fn()} />);

  expect(screen.getByRole("link", { name: "Sign up" }).getAttribute("href")).toBe("/signup?returnTo=%2Fbookings");
});

// source: MASTER.md section 9 - "Holding a key | Login needed / session expired (ACC-10) | Log in first, habibi."
test("a guest sent here from a restricted action sees So3ad with the key", () => {
  const { container } = render(<LoginForm returnTo="/bookings" navigate={vi.fn()} />);

  expect(screen.getByText("“Log in first, habibi.”")).toBeDefined();
  expect(container.querySelector('svg[data-pose="key"]')).not.toBeNull();
});

// source: ACC-10 - the key line is for a guest sent to login, not for someone who opened /login directly
test("opening the login page directly shows no key line", () => {
  render(<LoginForm returnTo={null} navigate={vi.fn()} />);

  expect(screen.queryByText("“Log in first, habibi.”")).toBeNull();
});

// source: Excel GEN-16 (Mandatory row 104) "provide understandable error messages and recovery options"; finding
// F-fe-shell-auth-6: /resume-session sends ?reason=cookies to /login when the browser does not keep the session
// cookie, and the user saw no explanation. Message text: not in source (Q0).
const COOKIES_MESSAGE =
  "You were logged out because your browser did not keep the login cookie. Allow cookies for this site, then log in again.";

test("a user sent here because the browser dropped the cookies sees why and what to do", () => {
  render(<LoginForm reason="cookies" />);
  expect(screen.queryByRole("alert")?.textContent).toBe(COOKIES_MESSAGE);
});

test("without ?reason=cookies there is no cookie message (GEN-16; Q0)", () => {
  render(<LoginForm reason={null} />);
  expect(screen.queryByRole("alert")).toBeNull();
});

// source: as above (GEN-16, F-fe-shell-auth-6): the page reads the reason that /resume-session put in the URL.
test("the login page reads ?reason=cookies from the URL", () => {
  url.search = "?returnTo=%2Fbookings&reason=cookies";
  render(<LoginFormFromUrl />);
  expect(screen.queryByRole("alert")?.textContent).toBe(COOKIES_MESSAGE);
});

// source: Excel GEN-02 - field-level validation messages next to each field; team leader decision (popup 6 Dec 2026):
// "GEN-02 login: ADD a field message for an empty email on the login form. The generic login failure message (Q31)
// stays for wrong email/password." An empty email is a missing field, not a failed login, so nothing is sent.
// Texts "Email is required" / "Password is required": text not in source (Q0), same wording as the backend login DTO.
test("an empty email shows 'Email is required' under the email field and sends nothing", () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  render(<LoginForm navigate={vi.fn()} />);

  logIn("", "");

  const email = screen.getByLabelText(/email/i);
  expect(email.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(email.getAttribute("aria-describedby")!)?.textContent).toBe("Email is required");
  const password = screen.getByLabelText(/^password/i);
  expect(password.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(password.getAttribute("aria-describedby")!)?.textContent).toBe("Password is required");
  expect(fetchMock).not.toHaveBeenCalled();
});
