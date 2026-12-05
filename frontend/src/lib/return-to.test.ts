// ACC-10: after login the guest returns to the action that needed it, without an open redirect.
// source: Requirements UPDATED.xlsx Mandatory ACC-10 "send a guest who attempts a restricted action (book, review,
// post) to login and return them to that action afterwards". Which paths count as safe (only paths on this site,
// never "//host", never the login/sign-up pages themselves) and the role homes (user -> /home etc., team leader
// 23 Nov, ACC-04): not in source (Q0).
import { expect, test } from "vitest";
import { afterLoginPath, loginPath, safeReturnTo } from "./return-to";

test("a local path with a query string is kept as it is", () => {
  expect(safeReturnTo("/bookings?tab=past")).toBe("/bookings?tab=past");
});

test.each([null, undefined, ""])("%j has nothing to return to", (value) => {
  expect(safeReturnTo(value)).toBeNull();
});

test.each([
  ["an absolute URL", "https://evil.com"],
  ["a path without a leading slash", "bookings"],
  ["a protocol-relative URL", "//evil.com"],
  ["a protocol-relative URL with a path", "//evil.com/x"],
  ["a backslash variant browsers treat as //", "/\\evil.com"],
  ["a control character (newline)", "/bookings\nSet-Cookie: x=1"],
  ["a control character (NUL)", "/bookings\u0000"],
])("%s is refused", (_name, value) => {
  expect(safeReturnTo(value)).toBeNull();
});

test.each(["/login", "/login?x=1", "/login/anything", "/signup", "/signup?a=b", "/resume-session", "/logout"])(
  "%s is never returned to (it would loop)",
  (value) => {
    expect(safeReturnTo(value)).toBeNull();
  },
);

test("a path that only starts with the same letters as a blocked page is allowed", () => {
  expect(safeReturnTo("/loginx")).toBe("/loginx");
  expect(safeReturnTo("/signups")).toBe("/signups");
});

test("after login the user goes back to the safe returnTo, else to the role's home page", () => {
  expect(afterLoginPath("user", "/flights/f1/book")).toBe("/flights/f1/book");
  expect(afterLoginPath("user", "//evil.com")).toBe("/home");
  expect(afterLoginPath("user", null)).toBe("/home");
  expect(afterLoginPath("airline_moderator", undefined)).toBe("/airline");
  expect(afterLoginPath("hotel_moderator", "https://evil.com")).toBe("/hotel");
  expect(afterLoginPath("admin", "")).toBe("/admin");
});

test("loginPath encodes the page to come back to, and drops an unsafe one", () => {
  expect(loginPath("/bookings?tab=past")).toBe("/login?returnTo=%2Fbookings%3Ftab%3Dpast");
  expect(loginPath("//evil.com")).toBe("/login");
  expect(loginPath()).toBe("/login");
  expect(loginPath("/login")).toBe("/login");
});
