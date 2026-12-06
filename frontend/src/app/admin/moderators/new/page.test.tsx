// P-49 Create moderator server page (ACC-13). The page is rendered directly (it is an async function);
// the session and the shell are faked. The form itself is covered in create-moderator-form.test.tsx.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

const requireUser = vi.hoisted(() => vi.fn());
const getUnreadCount = vi.hoisted(() => vi.fn());
const backendJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount }));
vi.mock("@/lib/server/backend", () => ({ backendJson }));
vi.mock("@/components/layout/dashboard-shell", () => ({ DashboardShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import Page from "./page";

beforeAll(() => {
  // Radix Select needs these in jsdom (same as create-moderator-form.test.tsx)
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  requireUser.mockReset();
  getUnreadCount.mockReset();
  backendJson.mockReset();
});

// source: Mock Data UPDATED.xlsx Countries.csv (EG Egypt, AE United Arab Emirates) and Cities.csv
// (cairo Cairo EG, dubai Dubai AE); openapi PaginatedList (items, page, pageSize 10, total, totalPages)
function referenceLists(path: string) {
  const page = Number(new URL(path, "http://x").searchParams.get("page"));
  if (path.startsWith("/api/countries")) {
    return page === 1
      ? { items: [{ code: "EG", name: "Egypt" }], page: 1, pageSize: 10, total: 2, totalPages: 2 }
      : { items: [{ code: "AE", name: "United Arab Emirates" }], page: 2, pageSize: 10, total: 2, totalPages: 2 };
  }
  return page === 1
    ? { items: [{ cityId: "cairo", name: "Cairo", countryCode: "EG" }], page: 1, pageSize: 10, total: 2, totalPages: 2 }
    : { items: [{ cityId: "dubai", name: "Dubai", countryCode: "AE" }], page: 2, pageSize: 10, total: 2, totalPages: 2 };
}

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

// Vitest cannot render the async child inside <Suspense>: find it and await it directly
async function renderPage() {
  const child = suspense(await Page())!.props.children;
  render(await (child.type as (p: unknown) => Promise<ReactNode>)(child.props));
}

const ADMIN = { id: "a1", name: "Admin", email: "admin@x.io", role: "admin", mustChangePassword: false };

// source: Excel ACC-13 actor "Admin" ("allow an admin to create ... moderator account");
// PDF .md section 4 roles table (Administrator "creates moderator accounts"); openapi POST /api/admin/moderators "Access: admin"
test("only admins open the page, and it shows the create moderator form", async () => {
  requireUser.mockResolvedValue(ADMIN);
  getUnreadCount.mockResolvedValue(0);
  backendJson.mockImplementation(async (path: string) => referenceLists(path));

  await renderPage();

  expect(requireUser.mock.calls).toEqual([[["admin"]]]);
  expect(screen.getByRole("button", { name: "Create moderator" })).toBeTruthy();
});

// source: Excel ACC-11 (unauthorised requests are rejected); openapi POST /api/admin/moderators 403 "Not an admin."
test("when the session check turns the visitor away, nothing of the page is built", async () => {
  // requireUser redirects (throws) for a guest or any role other than admin
  requireUser.mockRejectedValue(new Error("NEXT_REDIRECT"));

  await expect(Page()).rejects.toThrow("NEXT_REDIRECT");
  expect(getUnreadCount).not.toHaveBeenCalled();
});

// source: Khaled decision 1 Dec 2026 - hotel options show the full city and country names, read from
// GET /api/countries and GET /api/cities (every page, GEN-05 page size 10), e.g. "Nile View (Cairo, Egypt)"
test("the page reads every page of the countries and cities and the hotel options show their full names", async () => {
  requireUser.mockResolvedValue(ADMIN);
  getUnreadCount.mockResolvedValue(0);
  backendJson.mockImplementation(async (path: string) => referenceLists(path));
  // openapi ProviderListItem (hotel: cityId, countryCode); the second hotel is in the second page of both lists
  const hotels = [
    { id: "h1", type: "hotel", name: "Nile View", cityId: "cairo", countryCode: "EG", active: true, moderators: [] },
    { id: "h2", type: "hotel", name: "Gulf Stay", cityId: "dubai", countryCode: "AE", active: true, moderators: [] },
  ];
  vi.stubGlobal("fetch", vi.fn(async () =>
    new Response(JSON.stringify({ items: hotels, page: 1, pageSize: 10, total: 2, totalPages: 1 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  ));

  await renderPage();

  expect(backendJson.mock.calls.map(([path]) => path).sort()).toEqual([
    "/api/cities?page=1",
    "/api/cities?page=2",
    "/api/countries?page=1",
    "/api/countries?page=2",
  ]);
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Role" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "Hotel moderator" }));
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Hotel" }).hasAttribute("disabled")).toBe(false));
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Hotel" }), { key: "Enter" });
  const options = (await screen.findAllByRole("option")).map((option) => option.textContent);
  expect(options).toEqual(["Nile View (Cairo, Egypt)", "Gulf Stay (Dubai, United Arab Emirates)"]);
});

// source: Khaled decision 1 Dec 2026 - a name that cannot be found in the lists keeps the raw id (as the
// favourites list does, team leader 24 Nov); a failed list has no names, so the form still opens
test("when the country and city lists fail to load, the form still opens and hotels show the raw ids", async () => {
  requireUser.mockResolvedValue(ADMIN);
  getUnreadCount.mockResolvedValue(0);
  backendJson.mockRejectedValue(new Error("GET /api/countries?page=1 failed with 500"));
  vi.stubGlobal("fetch", vi.fn(async () =>
    new Response(
      JSON.stringify({
        items: [{ id: "h1", type: "hotel", name: "Nile View", cityId: "cairo", countryCode: "EG", active: true, moderators: [] }],
        page: 1, pageSize: 10, total: 1, totalPages: 1,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    ),
  ));

  await renderPage();

  fireEvent.keyDown(screen.getByRole("combobox", { name: "Role" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "Hotel moderator" }));
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Hotel" }).hasAttribute("disabled")).toBe(false));
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Hotel" }), { key: "Enter" });
  const options = (await screen.findAllByRole("option")).map((option) => option.textContent);
  expect(options).toEqual(["Nile View (cairo, EG)"]);
});

// source: Excel GEN-16 (Mandatory row 104) "clear feedback for user actions, including loading ... states";
// label text: not in source (Q0), same wording as the other admin pages ("Loading accounts")
test("a loading placeholder is shown while the country and city names load", async () => {
  requireUser.mockResolvedValue(ADMIN);
  getUnreadCount.mockResolvedValue(0);
  backendJson.mockImplementation(async (path: string) => referenceLists(path));

  const page = await Page();
  render(<>{suspense(page)?.props.fallback}</>);

  expect(screen.queryByRole("status")?.getAttribute("aria-label")).toBe("Loading create moderator form");
});
