// P-28 public itinerary server page. The page is rendered directly (it is an async function); the backend
// (fetch), the shell and the browser-side ItineraryActions are faked, so this checks what the page hands them.
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("@/components/layout/public-shell", () => ({ PublicShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("./itinerary-actions", () => ({
  ItineraryActions: ({ itineraryId, authorId }: { itineraryId: string; authorId?: string }) => (
    <span data-testid="actions" data-itinerary={itineraryId} data-author={authorId} />
  ),
}));

vi.mock("./viewer-budget", () => ({
  ViewerBudget: ({ itineraryId }: { itineraryId: string }) => <span data-testid="viewer-budget" data-itinerary={itineraryId} />,
}));

import Page from "./page";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ID = "665f1c2a9b1e8a00123400a1";
// openapi PublicItineraryResponse (only the fields the page reads)
const ITINERARY = {
  id: ID, title: "Nile week", countryCodes: ["EG"], startDate: "2027-04-10", visibility: "public",
  author: { id: "a1", name: "Mona Adel" }, originalAuthor: null, days: [], transportCosts: [],
  budget: { totalsByCategory: { food: {}, accommodation: {}, in_city_transport: {}, activities: {} }, intercityTransport: {}, grandTotal: {} },
};
const EMPTY = { items: [], page: 1, pageSize: 10, total: 0, totalPages: 1 };

// source: Excel BLG-13 (Bonus); Khaled decision 1 Dec 2026 - "Write about this trip" only for the itinerary's
// owner: the page passes the author id to the browser-side actions, which compare it with the viewer.
test("the page gives the actions the itinerary's author, so only its owner gets Write about this trip", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    new Response(JSON.stringify(url.includes("/api/itineraries/public/") ? ITINERARY : EMPTY), { status: 200 })));

  render(await Page({ params: Promise.resolve({ id: ID }) }));

  const actions = screen.getByTestId("actions");
  expect(actions.getAttribute("data-itinerary")).toBe(ID);
  expect(actions.getAttribute("data-author")).toBe("a1");
});

// source: Excel UPDATED ITN-18 "convert all itinerary budget amounts to the user's preferred currency"; Q33 answer (public
// view uses the logged-in viewer's preferred currency); Q-fe-ITN-2 answer "ISR + client block": the cached page fetches
// the itinerary without cookies and puts the browser-side converted budget block inside its Budget section.
test("the page puts the browser-side converted budget block for this itinerary in the Budget section", async () => {
  const fetchMock = vi.fn(async (url: string) =>
    new Response(JSON.stringify(url.includes("/api/itineraries/public/") ? ITINERARY : EMPTY), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);

  render(await Page({ params: Promise.resolve({ id: ID }) }));

  const block = screen.getByTestId("viewer-budget");
  expect(block.getAttribute("data-itinerary")).toBe(ID);
  expect(block.closest("section")?.getAttribute("aria-label")).toBe("Budget");
  const itineraryCall = fetchMock.mock.calls.find(([url]) => url.includes("/api/itineraries/public/")) as unknown as
    [string, RequestInit];
  expect(itineraryCall[1].credentials).toBeUndefined();
  expect(itineraryCall[1].headers).toBeUndefined();
});
