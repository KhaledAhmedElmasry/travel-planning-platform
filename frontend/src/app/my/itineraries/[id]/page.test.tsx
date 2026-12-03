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
vi.mock("./itinerary-actions", () => ({ ItineraryActions: () => null, ItineraryLoadError: ({ title }: { title?: string }) => <p>Load error: {title ?? "itinerary"}</p> }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
const itineraryDays = vi.hoisted(() => vi.fn<(props: { convertedGroups?: unknown }) => null>(() => null));
vi.mock("./itinerary-days", () => ({ ItineraryDays: itineraryDays }));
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
  itineraryDays.mockClear();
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

function arrange(itinerary: Response | Promise<Response>) {
  requireUser.mockResolvedValue(USER);
  getUnreadCount.mockResolvedValue(0);
  backendFetch.mockImplementation(() => Promise.resolve(itinerary));
  backendJson.mockResolvedValue({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 1 });
}
const open = (id: string) => Page({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) });
const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status });

// source: Excel ACC-11 - unknown resources are rejected with 404; openapi GET /api/itineraries/{id} 404 and 400 (the
// id is not a valid id; the call has no query, so a 400 can only come from the id). Khaled decision 1 Dec 2026 (ITN-01,
// ITN-05): a real HTTP 404, so the page itself calls notFound() before its Suspense boundary (Next.js 16 docs,
// streaming guide "The HTTP contract")
test.each([
  ["665f1c2a9b1e8a00123400a1", 404, "Itinerary not found."],
  ["not-an-itinerary", 400, "Validation failed (ObjectId is expected)"],
])("itinerary %s answering %i makes the page itself call notFound()", async (id, status, message) => {
  arrange(json({ statusCode: status, message }, status));
  await expect(open(id)).rejects.toThrow("NEXT_NOT_FOUND");
  expect(backendFetch.mock.calls[0][0]).toBe(`/api/itineraries/${encodeURIComponent(id)}`);
});

// source: Excel GEN-16 errors are understandable - any other failure keeps today's load error, not the 404 page
test.each([
  ["answers 500", () => json({ statusCode: 500 }, 500)],
  ["cannot be reached", () => Promise.reject(new Error("not reachable"))],
])("when the itinerary %s, the page shows the load error", async (_case, reply) => {
  arrange(reply());
  render(await resolve(await open("665f1c2a9b1e8a00123400a1")));
  expect(screen.getByText("Load error: itinerary")).not.toBeNull();
});

// source: Excel GEN-16 loading feedback - the rest of the editor still loads behind the skeleton
test("a found itinerary keeps the loading skeleton for the rest of the editor", async () => {
  arrange(json(details("665f1c2a9b1e8a00123400a1"), 200));
  const tree = await open("665f1c2a9b1e8a00123400a1");
  const shell = tree as ReactElement<{ children: ReactElement<{ fallback: ReactNode }> }>;
  expect(shell.props.children.type).toBe(Suspense);
  render(shell.props.children.props.fallback);
  expect(screen.getByLabelText("Loading itinerary")).not.toBeNull();
});

// source: Excel UPDATED ITN-18 "convert all itinerary budget amounts to the user's preferred currency"; ITN-09 "budget
// subtotal"; Q33 answer (city-group subtotals converted); openapi ConvertedBudgetSummary.totalsByCityGroup
test("the days list gets the converted city-group subtotals of the budget summary", async () => {
  const converted = [{ cityId: "cairo", firstDay: 1, lastDay: 1, dayIds: ["d1"], totals: { USD: 3.1 } }];
  requireUser.mockResolvedValue(USER);
  getUnreadCount.mockResolvedValue(0);
  backendFetch.mockResolvedValue(json(details("665f1c2a9b1e8a00123400a1"), 200));
  const list = (items: unknown[]) => ({ items, page: 1, pageSize: 10, total: items.length, totalPages: 1 });
  backendJson.mockImplementation(async (path: string) => {
    if (path.includes("/budget-summary")) {
      return { totalsByCategory: {}, totalsByDay: [], intercityTransport: {}, grandTotal: {},
        convertedTotal: { currency: "USD", rateDate: "2027-01-01", ratesNotice: null, totalsByCategory: {}, totalsByDay: [],
          totalsByCityGroup: converted, intercityTransport: {}, grandTotal: {} } };
    }
    if (path.startsWith("/api/cities")) return list([{ cityId: "cairo", name: "Cairo" }]);
    if (path.startsWith("/api/currencies")) return list([{ code: "EGP", name: "Egyptian pound" }]);
    return list([]);
  });
  render(await resolve(await open("665f1c2a9b1e8a00123400a1")));

  expect(itineraryDays).toHaveBeenCalledTimes(1);
  expect(itineraryDays.mock.calls[0][0].convertedGroups).toEqual(converted);
});
