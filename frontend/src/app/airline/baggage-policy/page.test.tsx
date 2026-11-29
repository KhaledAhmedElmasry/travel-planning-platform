// P-40 baggage policy server page (FLT-08). The page is rendered directly (it is an async function);
// the session, the backend call and the shell are faked.
import { cleanup, render, screen } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import Page from "./page";

afterEach(() => {
  cleanup();
  backendJson.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
});

const MODERATOR = { id: "m1", name: "Airline Mod", email: "mod@x.io", role: "airline_moderator", airlineId: "a1", mustChangePassword: false };
const AIRLINE = { id: "a1", name: "Demo Air", baggagePolicy: { extraBagPrice: 4550, maxExtraBagsPerPassenger: 3, currency: "EUR" } };

// Vitest cannot render the async child inside <Suspense>: find it and await it directly
async function resolve(node: ReactNode): Promise<ReactNode> {
  if (!isValidElement(node)) return node;
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (el.type === Suspense) {
    const child = el.props.children as ReactElement;
    return (child.type as (p: unknown) => Promise<ReactNode>)(child.props);
  }
  if (typeof el.type === "function") return resolve((el.type as (p: unknown) => ReactNode)(el.props));
  const kids = el.props.children;
  if (kids === undefined) return el;
  const resolved = await Promise.all((Array.isArray(kids) ? kids : [kids]).map(resolve));
  return { ...el, props: { ...el.props, children: Array.isArray(kids) ? resolved : resolved[0] } };
}

/** The Suspense fallback of the page (what is shown while the policy loads). */
function fallbackOf(node: ReactNode): ReactNode {
  if (!isValidElement(node)) return undefined;
  const el = node as ReactElement<{ children?: ReactNode; fallback?: ReactNode }>;
  if (el.type === Suspense) return el.props.fallback;
  for (const kid of [el.props.children].flat()) {
    const found = fallbackOf(kid);
    if (found) return found;
  }
  return undefined;
}

function asModerator(user: object = MODERATOR) {
  requireUser.mockResolvedValue(user);
  getUnreadCount.mockResolvedValue(0);
}
async function show() {
  render(await resolve(await Page()));
}

// source: PDF .md roles table "Airline Moderator"; Excel FLT-08 actor
test("only airline moderators open the page", async () => {
  asModerator();
  backendJson.mockResolvedValue(AIRLINE);
  await show();
  expect(requireUser).toHaveBeenCalledTimes(1);
  expect(requireUser).toHaveBeenCalledWith(["airline_moderator"]);
});

// source: PDF .md section 8 "GET /api/airlines/:id"; Excel ACC-13 (exactly one airline)
test("the moderator's own airline is loaded, once", async () => {
  asModerator();
  backendJson.mockResolvedValue(AIRLINE);
  await show();
  expect(backendJson.mock.calls).toEqual([["/api/airlines/a1"]]);
});

// source: Excel FLT-08, PAY-04 (the saved policy with its currency fills the form)
test("the saved policy fills the form", async () => {
  asModerator();
  backendJson.mockResolvedValue(AIRLINE);
  await show();
  expect((screen.getByLabelText(/^Extra bag price \(EUR\)/) as HTMLInputElement).value).toBe("45.50");
  expect((screen.getByLabelText(/^Maximum extra bags per passenger/) as HTMLInputElement).value).toBe("3");
});

// source: user decision 29 Nov; Excel ACC-15 (deactivated airline: the backend answers 404, backendJson null)
test("a deactivated airline shows the deactivated message and no form", async () => {
  asModerator();
  backendJson.mockResolvedValue(null);
  await show();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Baggage policy");
  expect(screen.queryByRole("heading", { level: 2, name: "Your airline is deactivated" })).not.toBeNull();
  expect(
    screen.queryByText("This page is not available while your airline is deactivated. Contact an admin for help."),
  ).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Save baggage policy" })).toBeNull();
});

// source: Excel GEN-16 error feedback with recovery
test("a failed load shows the error and a Try again link to the page", async () => {
  asModerator();
  backendJson.mockRejectedValue(new Error("GET failed with 500"));
  await show();
  expect(
    screen.queryByText("We couldn't load your airline's baggage policy. Check your connection and try again."),
  ).not.toBeNull();
  expect(screen.getByRole("link", { name: "Try again" }).getAttribute("href")).toBe("/airline/baggage-policy");
});

// source: Excel ACC-13 (a moderator manages exactly one airline); an account without one gets a message
test("an account without an airline sees a message and nothing is loaded", async () => {
  asModerator({ ...MODERATOR, airlineId: null });
  await show();
  expect(
    screen.queryByText("This moderator account is not linked to an airline. Contact your administrator to correct the account."),
  ).not.toBeNull();
  expect(backendJson).not.toHaveBeenCalled();
});

// source: Excel GEN-16 loading feedback
test("a loading state is shown while the policy loads", async () => {
  asModerator();
  render(fallbackOf(await Page()));
  expect(screen.queryByRole("status", { name: "Loading baggage policy" })).not.toBeNull();
});
