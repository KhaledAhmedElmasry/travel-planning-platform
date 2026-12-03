// P-28 public itinerary: the budget in the logged-in viewer's preferred currency (ITN-18, Q33). The page
// is cached for everyone (ISR), so this block asks the backend in the browser, with the session cookie
// (Q-fe-ITN-2 answer "ISR + client block"). Faked: fetch (backend).
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ViewerBudget } from "./viewer-budget";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function stubFetch(response: () => Response | Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(async () => response());
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
// Intl puts a no-break space between the currency code and the amount.
const text = (el: Element) => (el.textContent ?? "").replace(/ /g, " ");
const rowTotal = (section: HTMLElement, label: string) => text(within(section).getByText(label).nextElementSibling!);

// source: openapi PublicItinerary.budget (BudgetSummary.convertedTotal: ConvertedBudgetSummary)
const converted = {
  currency: "EUR", rateDate: "2027-02-28", ratesStale: false, ratesNotice: null,
  totalsByCategory: { food: { EUR: 55.2 }, accommodation: {}, in_city_transport: {}, activities: { EUR: 18.4 } },
  totalsByDay: [], totalsByCityGroup: [], intercityTransport: { EUR: 13.8 }, grandTotal: { EUR: 87.4 },
};

test("a logged-in viewer sees the budget converted to their preferred currency with the rate date", async () => {
  // source: Excel UPDATED ITN-18 "convert all itinerary budget amounts to the user's preferred currency ... and show the
  // rate date"; ITN-21 "view a public itinerary read-only with ... budget"; Q33 answer (public view uses the logged-in
  // viewer's preferred currency); Q-fe-ITN-2 answer (client block on the ISR page). Heading wording is not in source (Q0).
  const fetchMock = stubFetch(() => reply({ id: "it1", budget: { convertedTotal: converted } }));
  render(<ViewerBudget itineraryId="it1" />);

  const section = (await screen.findByRole("heading", { name: "Converted to EUR" })).closest("section")!;
  expect(within(section).getByText(/28 Feb 2027/)).toBeTruthy();
  expect(rowTotal(section, "Food")).toBe("EUR 55.20");
  expect(rowTotal(section, "Activities")).toBe("EUR 18.40");
  expect(rowTotal(section, "Intercity transport")).toBe("EUR 13.80");
  expect(rowTotal(section, "Grand total")).toBe("EUR 87.40");
  expect(within(section).queryByText("Accommodation")).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe("/api/itineraries/public/it1");
  expect(fetchMock.mock.calls[0][1]?.credentials).toBe("include");
});

test("the stale-rates notice is shown when the last cached rates were used", async () => {
  // source: Excel UPDATED ITN-18 "If the API is unavailable, the last cached rates are used"; openapi
  // ConvertedBudgetSummary.ratesNotice
  stubFetch(() => reply({ budget: { convertedTotal: { ...converted, ratesStale: true, ratesNotice: "Showing the last saved rates." } } }));
  render(<ViewerBudget itineraryId="it1" />);

  expect((await screen.findByRole("status")).textContent).toBe("Showing the last saved rates.");
});

test("a guest gets no converted budget and sees nothing extra", async () => {
  // source: Q-fe-ITN-2 answer "guests see the original currency"; openapi GET /api/itineraries/public/{id}
  // (no viewer and no currency -> budget.convertedTotal null)
  const fetchMock = stubFetch(() => reply({ budget: { convertedTotal: null } }));
  const { container } = render(<ViewerBudget itineraryId="it1" />);

  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(container.innerHTML).toBe("");
});

test("when the request fails nothing extra is shown (the budget as entered stays)", async () => {
  // source: Excel UPDATED ITN-21 "view a public itinerary read-only with ... budget" (the server-rendered budget is
  // always there); behaviour on a failed request is not in source (Q0)
  const fetchMock = stubFetch(() => reply({ statusCode: 503, message: "Exchange rate for EUR is unavailable." }, 503));
  const { container } = render(<ViewerBudget itineraryId="it1" />);

  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(container.innerHTML).toBe("");
});
