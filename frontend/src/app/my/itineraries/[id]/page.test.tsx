// P-26 Itinerary editor server page. The page is rendered directly (it is an async function); the session,
// the backend helpers, the shell and the interactive Client Components (editor form, days, budget, flights,
// PDF buttons) are faked, so this checks only what the page itself puts in its header.
import { cleanup, render, screen, within } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const backendFetch = vi.hoisted(() => vi.fn());
const backendJson = vi.hoisted(() => vi.fn());
const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/backend", () => ({ backendFetch, backendJson }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("./itinerary-actions", () => ({ ItineraryActions: () => null, ItineraryLoadError: () => null }));
vi.mock("./itinerary-days", () => ({ ItineraryDays: () => null }));
vi.mock("@/components/app/itineraries/find-flights-panel", () => ({ FindFlightsPanel: () => null }));
vi.mock("@/components/app/itineraries/export-pdf-button", () => ({ ExportPdfButton: () => <button type="button">Export PDF</button> }));
vi.mock("@/components/app/itineraries/budget-summary", () => ({ BudgetCurrency: () => null, BudgetSummary: () => null }));

import Page from "./page";

afterEach(() => {
  cleanup();
  backendFetch.mockReset();
  backendJson.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
});

// Vitest cannot render the async child inside <Suspense>: replace each Suspense with its awaited child
// (same helper as admin/analytics/page.test.tsx).
async function resolve(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolve));
  if (!isValidElement(node)) return node;
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (el.type === Suspense) {
    const child = el.props.children as ReactElement;
    return (child.type as (p: unknown) => Promise<ReactNode>)(child.props);
  }
  if (el.props.children === undefined) return el;
  return { ...el, props: { ...el.props, children: await resolve(el.props.children) } };
}

const USER = { id: "u1", name: "Mona", email: "m@x.io", role: "user", mustChangePassword: false };
// openapi ItineraryDetails (only the fields the page reads)
const details = (id: string) => ({
  id, title: "Nile week", countryCodes: ["EG"], startDate: "2027-04-10", visibility: "private",
  days: [], cityGroups: [], transportCosts: [], linkedBookings: [], originalItineraryId: null,
});

async function renderEditor(id: string) {
  requireUser.mockResolvedValue(USER);
  getUnreadCount.mockResolvedValue(0);
  backendFetch.mockResolvedValue(new Response(JSON.stringify(details(id)), { status: 200 }));
  backendJson.mockResolvedValue({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 1 });
  render(await resolve(await Page({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) })));
}

// source: Excel BLG-13 (Bonus) "The system shall allow an author to attach an itinerary to a post";
// Khaled decision 1 Dec 2026 - P-26 has "Write about this trip" in its actions, to /my/posts/new?itineraryId=<id>
test("the editor's header actions link Write about this trip to the post editor with this itinerary", async () => {
  await renderEditor("665f1c2a9b1e8a00123400a1");

  // PageHeader's actions area: the element holding the Export PDF button (ITN-28).
  const actions = screen.getByRole("button", { name: "Export PDF" }).parentElement as HTMLElement;
  const link = within(actions).getByRole("link", { name: "Write about this trip" });
  expect(link.getAttribute("href")).toBe("/my/posts/new?itineraryId=665f1c2a9b1e8a00123400a1");
});

// source: Khaled decision 1 Dec 2026 (BLG-13) - the id is put in the URL encoded (URLSearchParams)
test("the itinerary id in the editor's Write about this trip link is URL-encoded", async () => {
  await renderEditor("a b&c/d?e");

  expect(screen.getByRole("link", { name: "Write about this trip" }).getAttribute("href")).toBe("/my/posts/new?itineraryId=a+b%26c%2Fd%3Fe");
});
