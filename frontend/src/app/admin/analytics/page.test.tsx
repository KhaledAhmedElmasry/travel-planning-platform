// (Bonus) Analytics server page (BON-01). The page is rendered directly (it is an async function);
// the session and the shell are faked, and the backend is faked at the network edge (fetch),
// so the test does not depend on which backend helper the page uses.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ cookies: async () => ({ toString: () => "" }) }));
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import Page from "./page";

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  // jsdom has no layout: the Radix Select needs these to open its options.
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  requireUser.mockReset();
  getUnreadCount.mockReset();
});

const ADMIN = { id: "a1", name: "Admin", email: "admin@x.io", role: "admin", mustChangePassword: false };
// source: openapi ProviderAnalyticsItem example (EgyptAir, 10 bookings, 180000 cents USD)
const EGYPTAIR = {
  providerId: "665f1c2a9b1e8a0012340001", providerName: "EgyptAir", providerType: "airline",
  totalBookings: 10, confirmedBookings: 8, completedBookings: 1, cancelledBookings: 1, pendingBookings: 0,
  totalRevenue: 180000, currency: "USD",
};
// source: openapi AnalyticsSummary example (15 bookings, 250000 cents USD, period 2026-01-01..2026-12-31)
const SUMMARY = {
  totalBookings: 15, confirmedBookings: 12, completedBookings: 1, cancelledBookings: 2, pendingBookings: 0,
  totalRevenue: 250000, currency: "USD", period: { from: "2026-01-01", to: "2026-12-31" },
};
const dashboard = (items: unknown[], extra: Record<string, unknown> = {}) => ({
  summary: SUMMARY, items, page: 1, pageSize: 10, total: items.length, totalPages: items.length ? 1 : 0, ...extra,
});

// Vitest cannot render the async child inside <Suspense>: replace each Suspense with its awaited child,
// leave every other element to React.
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

function respond(status: number, body: unknown) {
  fetchMock.mockImplementation(async (input: string) => {
    const url = new URL(input);
    if (url.pathname === "/api/admin/providers") {
      return providersStatus === 200 ? json(200, providerPage(url)) : json(providersStatus, { statusCode: providersStatus });
    }
    // source: Mock Data countries (EG, Egypt) and cities (cairo, Cairo, EG), one page each
    if (url.pathname === "/api/countries") return json(200, { items: [{ code: "EG", name: "Egypt", currency: "EGP" }], totalPages: 1 });
    if (url.pathname === "/api/cities") return json(200, { items: [{ cityId: "cairo", name: "Cairo", countryCode: "EG" }], totalPages: 1 });
    return json(status, body);
  });
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// GET /api/admin/providers answers from this list, 10 per page (GEN-05); empty unless a test sets it.
type FakeProvider =
  | { id: string; type: "airline"; name: string; code: string; active?: boolean }
  | { id: string; type: "hotel"; name: string; cityId: string; countryCode: string; active?: boolean };
let providers: FakeProvider[] = [];
let providersStatus = 200;
afterEach(() => { providers = []; providersStatus = 200; });
function providerPage(url: URL) {
  const ofType = providers
    .filter((p) => p.type === url.searchParams.get("type"))
    .map((p) => ({ active: true, ...p, moderators: [], createdAt: "2026-11-01T10:00:00.000Z" }));
  const page = Number(url.searchParams.get("page") ?? "1");
  return {
    items: ofType.slice((page - 1) * 10, page * 10), page, pageSize: 10,
    total: ofType.length, totalPages: Math.ceil(ofType.length / 10),
  };
}
const calls = (pathname: string) =>
  fetchMock.mock.calls.map((call) => new URL(call[0] as string)).filter((url) => url.pathname === pathname);

async function renderPage(searchParams: Record<string, string>) {
  requireUser.mockResolvedValue(ADMIN);
  getUnreadCount.mockResolvedValue(0);
  render(await resolve(await Page({ searchParams: Promise.resolve(searchParams) })));
}

function backendUrl() {
  const analytics = calls("/api/admin/analytics");
  expect(analytics).toHaveLength(1);
  return analytics[0];
}

// source: Excel Bonus BON-01 actor "Admin" (admin analytics dashboard); openapi /api/admin/analytics "Access: admin"
test("only admins can open the page", async () => {
  respond(200, dashboard([EGYPTAIR]));
  await renderPage({});
  expect(requireUser).toHaveBeenCalledWith(["admin"]);
});

// source: openapi /api/admin/analytics 403 "Not an admin." - a non-admin is stopped before any data is loaded
test("a non-admin is stopped before the analytics are requested", async () => {
  requireUser.mockRejectedValue(new Error("NEXT_REDIRECT"));
  await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_REDIRECT");
  expect(fetchMock).not.toHaveBeenCalled();
});

// source: openapi path GET /api/admin/analytics (operationId getAdminAnalytics, BON-01)
test("the data is loaded from GET /api/admin/analytics", async () => {
  respond(200, dashboard([EGYPTAIR]));
  await renderPage({});
  expect(backendUrl().pathname).toBe("/api/admin/analytics");
});

// source: Excel BON-01 "over a selected period"; openapi query params from/to (YYYY-MM-DD)
test("the selected period in the URL is sent to the backend", async () => {
  respond(200, dashboard([EGYPTAIR]));
  await renderPage({ from: "2026-01-01", to: "2026-12-31" });
  const url = backendUrl();
  expect(url.searchParams.get("from")).toBe("2026-01-01");
  expect(url.searchParams.get("to")).toBe("2026-12-31");
});

// source: openapi from "First date of the period ... inclusive", to "Last date of the period ... inclusive":
// a one-day period (from = to) is valid
test("a one-day period (from equals to) is sent to the backend", async () => {
  respond(200, dashboard([EGYPTAIR]));
  await renderPage({ from: "2026-06-15", to: "2026-06-15" });
  const url = backendUrl();
  expect(url.searchParams.get("from")).toBe("2026-06-15");
  expect(url.searchParams.get("to")).toBe("2026-06-15");
});

// source: openapi from/to are the first/last date of the period, so from after to is no period;
// GEN-16 "prevent common input errors"; GEN-02 "field-level validation messages"
test("a from date after the to date is not sent and the To field is marked invalid", async () => {
  respond(200, dashboard([EGYPTAIR]));
  await renderPage({ from: "2026-12-31", to: "2026-01-01" });
  // The provider select still loads its options (Khaled decision 1 Dec 2026); only the analytics are not requested.
  expect(calls("/api/admin/analytics")).toHaveLength(0);
  const form = document.querySelector("form") as HTMLFormElement;
  expect(within(form).getByLabelText("To").getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByRole("alert")).toBeTruthy();
});

// source: openapi query params type (ProviderType: hotel, airline), status (BookingStatus), providerId
test("the type, status and provider filters in the URL are sent to the backend", async () => {
  respond(200, dashboard([]));
  await renderPage({ type: "hotel", status: "confirmed", providerId: "665f1c2a9b1e8a0012340001" });
  const url = backendUrl();
  expect(url.searchParams.get("type")).toBe("hotel");
  expect(url.searchParams.get("status")).toBe("confirmed");
  expect(url.searchParams.get("providerId")).toBe("665f1c2a9b1e8a0012340001");
});

// source: openapi dateBy "Defaults to 'created'" (enum created, travel)
test("dateBy defaults to created and travel is passed through", async () => {
  respond(200, dashboard([]));
  await renderPage({});
  expect(backendUrl().searchParams.get("dateBy")).toBe("created");
  cleanup();
  fetchMock.mockClear();
  respond(200, dashboard([]));
  await renderPage({ dateBy: "travel" });
  expect(backendUrl().searchParams.get("dateBy")).toBe("travel");
});

// source: Excel BON-01 "bookings and revenue"; openapi AnalyticsSummary example totalBookings 15,
// totalRevenue 250000 integer cents of the platform currency (PAY-04) = 2,500.00 USD
test("the summary shows total bookings and total revenue for the period", async () => {
  respond(200, dashboard([EGYPTAIR]));
  await renderPage({});
  const summary = screen.getByRole("region", { name: "Booking and revenue summary" });
  expect(within(summary).getByText("15")).toBeTruthy();
  expect(within(summary).getByText("$2,500.00 USD")).toBeTruthy();
});

// source: Excel BON-01 "bookings and revenue per provider"; openapi ProviderAnalyticsItem example
// (EgyptAir, totalBookings 10, totalRevenue 180000 cents = 1,800.00 USD)
test("the provider table shows each provider's bookings and revenue", async () => {
  respond(200, dashboard([EGYPTAIR]));
  await renderPage({});
  const table = screen.getByRole("table", { name: "Analytics by provider" });
  const row = within(table).getAllByRole("row")[1];
  expect(within(row).getByText("EgyptAir")).toBeTruthy();
  expect(within(row).getByText("10")).toBeTruthy();
  expect(row.textContent).toContain("$1,800.00");
  expect(row.textContent).toContain("USD");
});

// source: GEN-04 "friendly empty states when a list or search has no results"
test("no providers shows an empty state instead of the provider table", async () => {
  respond(200, dashboard([]));
  await renderPage({ status: "cancelled" });
  expect(screen.queryByRole("table", { name: "Analytics by provider" })).toBeNull();
});

// source: GEN-05 "paginate every list longer than 10 rows (page size 10)"; openapi Page parameter
test("the page number in the URL is sent to the backend", async () => {
  respond(200, dashboard([EGYPTAIR], { page: 2, total: 11, totalPages: 2 }));
  await renderPage({ page: "2" });
  expect(backendUrl().searchParams.get("page")).toBe("2");
});

// source: GEN-05 "page size 10": 11 providers = 2 pages; the next page keeps the selected period
test("with 11 providers the next page link keeps the filters", async () => {
  respond(200, dashboard([EGYPTAIR], { page: 1, total: 11, totalPages: 2 }));
  await renderPage({ from: "2026-01-01", to: "2026-12-31" });
  const next = within(screen.getByRole("navigation", { name: "Pagination" })).getByRole("link", { name: "Next page" });
  const href = new URL(next.getAttribute("href") as string, "http://x");
  expect(href.pathname).toBe("/admin/analytics");
  expect(href.searchParams.get("page")).toBe("2");
  expect(href.searchParams.get("from")).toBe("2026-01-01");
  expect(href.searchParams.get("to")).toBe("2026-12-31");
});

// source: openapi /api/admin/analytics 400 ValidationError "fieldErrors lists each invalid field (GEN-02)";
// GEN-16 "understandable error messages and recovery options": the backend's message is shown on the page
test("a 400 from the backend shows its field message instead of failing the page", async () => {
  respond(400, {
    statusCode: 400, error: "BAD_REQUEST", message: "Validation failed",
    fieldErrors: [{ field: "providerId", messages: ["providerId must be a valid MongoDB ObjectId"] }],
    path: "/api/admin/analytics", timestamp: "2026-11-01T10:00:00.000Z",
  });
  const shown = await renderPage({ providerId: "abc" }).then(
    () => screen.getByRole("alert").textContent,
    (error: unknown) => `page failed: ${String(error)}`,
  );
  expect(shown).toBe("providerId must be a valid MongoDB ObjectId");
});

// source: GEN-16 "error states": any other backend failure goes to the error page (src/app/error.tsx)
test("a 500 from the backend fails the page so the error page is shown", async () => {
  respond(500, { statusCode: 500, error: "INTERNAL_SERVER_ERROR", message: "Internal server error" });
  requireUser.mockResolvedValue(ADMIN);
  getUnreadCount.mockResolvedValue(0);
  await expect(resolve(await Page({ searchParams: Promise.resolve({}) }))).rejects.toThrow();
});

// ---- Provider select (Khaled decision 1 Dec 2026) ----
// source: openapi ProviderListItem example name "Nile Air"; openapi ProviderAnalyticsItem example
// (EgyptAir, id 665f1c2a9b1e8a0012340001); openapi hotel id example 665f1c2a9b1e8a00123400a1
// ProviderListItem example code "NA", cityId "cairo", countryCode "EG" (Mock Data: Cairo, Egypt)
const EGYPTAIR_PROVIDER = { id: "665f1c2a9b1e8a0012340001", type: "airline" as const, name: "EgyptAir", code: "MS" };
const NILE_AIR = { id: "665f1c2a9b1e8a0012340002", type: "airline" as const, name: "Nile Air", code: "NA" };
const HOTEL = { id: "665f1c2a9b1e8a00123400a1", type: "hotel" as const, name: "Nile Hotel", cityId: "cairo", countryCode: "EG" };

async function providerOptions() {
  const form = document.querySelector("form") as HTMLFormElement;
  fireEvent.keyDown(within(form).getByRole("combobox", { name: "Provider" }), { key: "Enter" });
  return (await screen.findAllByRole("option")).map((option) => option.textContent);
}

// source: Khaled decision 1 Dec 2026 "a select filled from GET /api/admin/providers ... keep an All providers option";
// labels as on the create-moderator form: airline "Name (code)", hotel "Name (City, Country)" with full names
// from GET /api/countries and GET /api/cities; with Type All one merged A-to-Z list (Khaled decision 1 Dec 2026)
test("with no Type chosen airlines and hotels are one A-to-Z list with full labels", async () => {
  providers = [HOTEL, { ...HOTEL, id: "665f1c2a9b1e8a00123400a2", name: "Cairo Inn" }, NILE_AIR, EGYPTAIR_PROVIDER];
  respond(200, dashboard([]));
  await renderPage({});
  expect(await providerOptions()).toEqual([
    "All providers", "Cairo Inn (Cairo, Egypt)", "EgyptAir (MS)", "Nile Air (NA)", "Nile Hotel (Cairo, Egypt)",
  ]);
});

// source: Khaled decision 1 Dec 2026 "add (inactive) for inactive providers; inactive providers stay listed"
test("an inactive provider stays listed and is marked (inactive)", async () => {
  providers = [{ ...NILE_AIR, active: false }];
  respond(200, dashboard([]));
  await renderPage({ type: "airline" });
  expect(await providerOptions()).toEqual(["All providers", "Nile Air (NA) (inactive)"]);
});

// source: Khaled decision 1 Dec 2026 "provider list fails to load: the page must not throw; only All providers
// plus a small notice; the analytics still load"
test("when the provider list fails the select keeps only All providers, shows a notice and the analytics still load", async () => {
  providers = [NILE_AIR];
  providersStatus = 500;
  respond(200, dashboard([EGYPTAIR]));
  await renderPage({});
  expect(backendUrl().pathname).toBe("/api/admin/analytics");
  expect(screen.getByRole("table", { name: "Analytics by provider" })).toBeTruthy();
  const form = document.querySelector("form") as HTMLFormElement;
  expect(within(form).getByText("We couldn't load the provider list.")).toBeTruthy();
  expect(await providerOptions()).toEqual(["All providers"]);
});

// source: Khaled decision 1 Dec 2026 "filtered by the chosen Type when one is set"
test("with a Type chosen only providers of that type are listed", async () => {
  providers = [EGYPTAIR_PROVIDER, NILE_AIR, HOTEL];
  respond(200, dashboard([]));
  await renderPage({ type: "hotel" });
  expect(calls("/api/admin/providers").map((url) => url.searchParams.get("type"))).toEqual(["hotel"]);
  expect(await providerOptions()).toEqual(["All providers", "Nile Hotel (Cairo, Egypt)"]);
});

// source: Khaled decision 1 Dec 2026 "load all pages"; GEN-05 page size 10: 11 airlines = 2 pages
test("all pages of providers are loaded (11 airlines = 2 pages)", async () => {
  providers = Array.from({ length: 11 }, (_, i) => ({
    id: `665f1c2a9b1e8a00123401${String(i).padStart(2, "0")}`, type: "airline" as const, name: `Airline ${String(i + 1).padStart(2, "0")}`, code: `A${i}`,
  }));
  respond(200, dashboard([]));
  await renderPage({ type: "airline" });
  expect(calls("/api/admin/providers").map((url) => url.searchParams.get("page"))).toEqual(["1", "2"]);
  expect(await providerOptions()).toHaveLength(12);
});

// source: Khaled decision 1 Dec 2026 "the value is still sent as the providerId query param" (URL-backed filter)
test("the provider in the URL is preselected in the select", async () => {
  providers = [EGYPTAIR_PROVIDER, NILE_AIR];
  respond(200, dashboard([]));
  await renderPage({ providerId: NILE_AIR.id });
  const form = document.querySelector("form") as HTMLFormElement;
  expect(within(form).getByRole("combobox", { name: "Provider" }).textContent).toBe("Nile Air (NA)");
  expect((form.querySelector("select[name=providerId]") as HTMLSelectElement).value).toBe(NILE_AIR.id);
});

// source: Khaled decision 1 Dec 2026 "keep an All providers option (no providerId)"
test("All providers is selected by default and sends no providerId to the backend", async () => {
  providers = [EGYPTAIR_PROVIDER];
  respond(200, dashboard([]));
  await renderPage({});
  const form = document.querySelector("form") as HTMLFormElement;
  expect(within(form).getByRole("combobox", { name: "Provider" }).textContent).toBe("All providers");
  cleanup();
  fetchMock.mockClear();
  respond(200, dashboard([]));
  await renderPage({ providerId: (form.querySelector("select[name=providerId]") as HTMLSelectElement).value });
  expect(backendUrl().searchParams.has("providerId")).toBe(false);
});

// source: Excel GEN-16 "provide understandable error messages", GEN-17 consistency + Q0 ANSWER (free choice, consistent):
// the same From-after-To message as on All bookings and the Audit log, under "To" and as the alert
test("a from date after the to date shows the shared message under To and as the alert", async () => {
  respond(200, dashboard([EGYPTAIR]));
  await renderPage({ from: "2026-12-31", to: "2026-01-01" });
  const form = document.querySelector("form") as HTMLFormElement;
  expect(within(form).getByText("From date must not be after to date")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toBe("From date must not be after to date");
});

// source: Excel GEN-17 "Menus, buttons, forms, tables ... visually consistent" + Q0 ANSWER (consistent): provider types
// and booking statuses read as on the other admin pages ("Hotel", "Airline", "Pending payment"), not raw values
test("the Type and Status filters and the provider type column show capitalised labels", async () => {
  respond(200, dashboard([EGYPTAIR]));
  await renderPage({ type: "hotel", status: "pending_payment" });
  const form = document.querySelector("form") as HTMLFormElement;
  expect(within(form).getByRole("combobox", { name: "Type" }).textContent).toBe("Hotel");
  expect(within(form).getByRole("combobox", { name: "Status" }).textContent).toBe("Pending payment");
  const table = screen.getByRole("table", { name: "Analytics by provider" });
  expect(within(within(table).getByText("EgyptAir").closest("tr") as HTMLElement).getByText("Airline")).toBeTruthy();
});
