// P-35 my airline server page (FLT-01, ACC-11, ACC-15, GEN-16). The page is rendered directly (it is an async
// function); the session, the backend call, the router and the shell are faked.
import { cleanup, render, screen } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import Page, { metadata } from "./page";

const MODERATOR = { id: "m1", name: "Airline Mod", email: "mod@x.io", role: "airline_moderator", airlineId: "a1", mustChangePassword: false };
// source: openapi GET /api/airlines/{id} example
const AIRLINE = { id: "a1", name: "EgyptAir", code: "MS", logoUrl: null, active: true };

beforeEach(() => {
  requireUser.mockResolvedValue(MODERATOR);
  getUnreadCount.mockResolvedValue(0);
});

afterEach(() => {
  cleanup();
  backendJson.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
});

// Vitest cannot render the async child inside <Suspense>: find it and await it directly
async function resolve(node: ReactNode, pick: "data" | "fallback" = "data"): Promise<ReactNode> {
  if (!isValidElement(node)) return node;
  const el = node as ReactElement<{ children?: ReactNode; fallback?: ReactNode }>;
  if (el.type === Suspense) {
    if (pick === "fallback") return el.props.fallback;
    const child = el.props.children as ReactElement;
    return (child.type as (p: unknown) => Promise<ReactNode>)(child.props);
  }
  if (el.props.children === undefined) return el;
  const kids = el.props.children;
  const resolved = await Promise.all((Array.isArray(kids) ? kids : [kids]).map((kid) => resolve(kid, pick)));
  return { ...el, props: { ...el.props, children: resolved } } as ReactNode;
}

const renderPage = async (pick?: "data" | "fallback") => render(await resolve(await Page(), pick));

// source: Excel ACC-11 / FLT-01 "an airline moderator to edit their airline's profile"
test("only airline moderators may open the page", async () => {
  await Page();
  expect(requireUser).toHaveBeenCalledWith(["airline_moderator"]);
});

// source: Excel ACC-11 - someone else is sent away by requireUser before any airline data is read
test("a visitor refused by requireUser reads no airline data", async () => {
  requireUser.mockRejectedValue(new Error("NEXT_REDIRECT"));
  await expect(Page()).rejects.toThrow("NEXT_REDIRECT");
  expect(backendJson).not.toHaveBeenCalled();
});

// source: MILESTONE2_FRONTEND_SPEC P-35; nav label "My airline"; private pages are not indexed (spec section 1 SEO)
test("the page is called My airline and is not indexed", async () => {
  backendJson.mockResolvedValue(AIRLINE);
  await renderPage();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("My airline");
  expect(metadata).toEqual({ title: "My airline", robots: { index: false } });
});

// source: PDF section 8.3 GET /api/airlines/:id (FLT-01); Excel ACC-11 - the moderator's own airline
test("the moderator's own airline fills the form", async () => {
  backendJson.mockResolvedValue(AIRLINE);
  await renderPage();
  expect(backendJson.mock.calls).toEqual([["/api/airlines/a1"]]);
  expect((screen.getByRole("textbox", { name: /airline name/i }) as HTMLInputElement).value).toBe("EgyptAir");
  expect((screen.getByRole("textbox", { name: /airline code/i }) as HTMLInputElement).value).toBe("MS");
});

// source: Excel GEN-16 - loading feedback
test("while the airline loads a skeleton with a status label is shown", async () => {
  await renderPage("fallback");
  expect(screen.queryByRole("status", { name: "Loading airline profile" })).not.toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
});

// source: Khaled's decision 29 Nov; Excel ACC-15 (a deactivated airline: the backend answers 404, backendJson null)
test("a deactivated airline shows the deactivated message and no form", async () => {
  backendJson.mockResolvedValue(null);
  await renderPage();
  expect(screen.queryByRole("heading", { level: 2, name: "Your airline is deactivated" })).not.toBeNull();
  expect(
    screen.queryByText("This page is not available while your airline is deactivated. Contact an admin for help."),
  ).not.toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
});

// source: Excel GEN-16 error feedback - a failed load says so and offers a way to try again (like P-36)
test("a failed load shows the error with a link that tries again", async () => {
  backendJson.mockRejectedValue(new Error("GET /api/airlines/a1 failed with 500"));
  await renderPage();
  expect(screen.queryByRole("heading", { level: 2, name: "Unable to load airline profile" })).not.toBeNull();
  expect(screen.queryByRole("link", { name: "Try again" })?.getAttribute("href")).toBe("/airline/profile");
  expect(screen.queryByRole("textbox")).toBeNull();
});

// source: Excel ACC-13 (a moderator has exactly one airline); GEN-16 - an account without one shows an error
test("a moderator without an airline sees an error and no airline is requested", async () => {
  requireUser.mockResolvedValue({ ...MODERATOR, airlineId: null });
  await renderPage();
  expect(screen.queryByRole("heading", { level: 2, name: "Airline not assigned" })).not.toBeNull();
  expect(backendJson).not.toHaveBeenCalled();
});
