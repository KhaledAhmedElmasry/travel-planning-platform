// P-41 cancellation policy server page (FLT-09). The page is rendered directly (it is an async function);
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

const MODERATOR = { id: "m1", name: "Air Mod", email: "mod@x.io", role: "airline_moderator", airlineId: "a1", mustChangePassword: false };
const AIRLINE = {
  id: "a1",
  name: "Demo Air",
  cancellationTiers: [
    { daysBefore: 30, refundPercentage: 100 },
    { daysBefore: 7, refundPercentage: 50 },
  ],
};

type Boundary = ReactElement<{ fallback: ReactNode; children: ReactElement }>;

function suspense(node: ReactNode): Boundary | null {
  if (!isValidElement(node)) return null;
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (el.type === Suspense) return el as Boundary;
  const kids = el.props.children;
  for (const kid of Array.isArray(kids) ? kids : [kids]) {
    const found = suspense(kid);
    if (found) return found;
  }
  return null;
}

function setup(user: Record<string, unknown> = MODERATOR) {
  requireUser.mockResolvedValue(user);
  getUnreadCount.mockResolvedValue(0);
}

// Vitest cannot render the async child inside <Suspense>: find it and await it directly
async function renderData() {
  const boundary = suspense(await Page());
  if (!boundary) throw new Error("no Suspense in the page");
  const child = boundary.props.children;
  render(await (child.type as (p: unknown) => Promise<ReactNode>)(child.props));
}

// source: Excel FLT-09 actor "Airline Moderator"; Excel ACC-11 (unauthorised requests are rejected)
test("only airline moderators load the page", async () => {
  setup();
  await Page();
  expect(requireUser.mock.calls).toEqual([[["airline_moderator"]]]);
});

// source: spec P-41 "Cancellation policy"
test("the page title is Cancellation policy", async () => {
  setup({ ...MODERATOR, airlineId: null });
  render(await Page());
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Cancellation policy");
});

// source: page header "GET /api/airlines/{id}"; PDF .md section 8; Excel FLT-09
test("the moderator's own airline is read and its tiers fill the editor", async () => {
  setup();
  backendJson.mockResolvedValue(AIRLINE);
  await renderData();
  expect(backendJson.mock.calls).toEqual([["/api/airlines/a1"]]);
  expect((screen.getAllByLabelText("Days before departure") as HTMLInputElement[]).map((i) => i.value)).toEqual(["30", "7"]);
  expect((screen.getAllByLabelText("Refund %") as HTMLInputElement[]).map((i) => i.value)).toEqual(["100", "50"]);
});

// source: Excel FLT-09 "if no tier applies, the refund is 0%"; Excel GEN-04 friendly empty states
test("an airline without tiers shows that every cancellation gets 0%", async () => {
  setup();
  backendJson.mockResolvedValue({ ...AIRLINE, cancellationTiers: [] });
  await renderData();
  expect(screen.queryByText("No tiers yet: every cancellation would get 0%.")).not.toBeNull();
  expect(screen.queryAllByLabelText("Days before departure")).toEqual([]);
});

// source: team leader decision 29 Nov (deactivated airline); Excel ACC-15 (GET answers 404, backendJson null)
test("a deactivated airline shows the message instead of the form", async () => {
  setup();
  backendJson.mockResolvedValue(null);
  await renderData();
  expect(screen.queryByRole("heading", { level: 2, name: "Your airline is deactivated" })).not.toBeNull();
  expect(
    screen.queryByText("This page is not available while your airline is deactivated. Contact an admin for help."),
  ).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Save policy" })).toBeNull();
});

// source: Excel GEN-16 "error states ... understandable error messages"
test("when the airline cannot be loaded the page says so", async () => {
  setup();
  backendJson.mockRejectedValue(new Error("GET failed with 500"));
  await renderData();
  expect(screen.getByRole("alert").textContent).toContain("Unable to load cancellation policy");
  expect(screen.queryByRole("button", { name: "Save policy" })).toBeNull();
});

// source: Excel GEN-16 "recovery options"
test("when the airline cannot be loaded a Try again link reloads the page", async () => {
  setup();
  backendJson.mockRejectedValue(new Error("GET failed with 500"));
  await renderData();
  expect(screen.queryByRole("link", { name: "Try again" })?.getAttribute("href")).toBe("/airline/cancellation-policy");
});

// source: Excel ACC-13 (a moderator manages exactly one airline); Excel GEN-16 error states
test("a moderator without an airline sees an error and nothing is loaded", async () => {
  setup({ ...MODERATOR, airlineId: null });
  render(await Page());
  expect(screen.getByRole("alert").textContent).toContain("Airline not assigned");
  expect(backendJson.mock.calls).toEqual([]);
});

// source: Excel GEN-16 "loading ... states"
test("a loading placeholder is shown while the airline loads", async () => {
  setup();
  const boundary = suspense(await Page());
  render(boundary!.props.fallback);
  expect(screen.getByRole("status").getAttribute("aria-label")).toBe("Loading cancellation policy");
});
