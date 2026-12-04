// P-28 public itinerary, read-only (ITN-21): author, days, activities and budget.
// Budget as entered, each amount in its own currency, plus per-category totals per currency
// (team leader decision 24 Nov - P-28 budget). Nothing is faked: plain rendering.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { PublicItineraryView, type PublicItinerary } from "./public-itinerary";

afterEach(cleanup);

// Intl puts a no-break space between the currency code and the amount.
const text = (el: Element) => (el.textContent ?? "").replace(/ /g, " ");

const itinerary: PublicItinerary = {
  id: "665f1c2a9b1e8a00123400a1",
  title: "Nile week",
  countryCodes: ["EG"],
  startDate: "2027-03-01",
  visibility: "public",
  author: { id: "a1", name: "Mona Adel" },
  originalAuthor: null,
  days: [
    {
      id: "d1",
      number: 1,
      date: "2027-03-01",
      cityId: "cairo",
      notes: "Arrive and rest",
      activities: [
        {
          id: "x1",
          name: "Pyramids",
          description: "Giza plateau",
          time: "09:00",
          cost: 20,
          currency: "USD",
          images: [
            { id: "i1", url: "/uploads/images/a1.png" },
            { id: "i2", url: "/uploads/images/b2.png" },
          ],
        },
      ],
      budgets: [
        { id: "b1", dayId: "d1", category: "food", amount: 250, currency: "EGP", description: "Dinner" },
        { id: "b2", dayId: "d1", category: "food", amount: 10.5, currency: "USD", description: "Lunch" },
      ],
    },
    { id: "d2", number: 2, date: "2027-03-02", cityId: "luxor", notes: "", activities: [], budgets: [] },
  ],
  transportCosts: [{ id: "t1", dayId: "d2", mode: "train", fromCityId: "cairo", toCityId: "luxor", amount: 900, currency: "EGP" }],
  budget: {
    totalsByCategory: {
      food: { EGP: 250, USD: 10.5 },
      accommodation: {},
      in_city_transport: {},
      activities: { USD: 20 },
    },
    intercityTransport: { EGP: 900 },
    grandTotal: { EGP: 1150, USD: 30.5 },
  },
};

// source: Excel ITN-21 "view a public itinerary read-only with author"; spec P-28 "Author (links to the author page)"
test("shows the title and the author linked to the author page", () => {
  render(<PublicItineraryView itinerary={itinerary} />);

  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nile week");
  expect(screen.getByRole("link", { name: "Mona Adel" }).getAttribute("href")).toBe("/authors/a1");
});

// source: Excel ITN-21 "days, activities"; openapi PublicItinerary days[].activities
test("lists every day with its date, city, notes and activities", () => {
  render(<PublicItineraryView itinerary={itinerary} />);

  const days = screen.getAllByRole("region", { name: /^Day / });
  expect(days.map((d) => d.getAttribute("aria-label"))).toEqual(["Day 1", "Day 2"]);
  const day1 = within(days[0]);
  expect(day1.getByText("Mon, 1 Mar 2027")).toBeTruthy();
  expect(day1.getByText("cairo")).toBeTruthy();
  expect(day1.getByText("Arrive and rest")).toBeTruthy();
  expect(day1.getByText("Pyramids")).toBeTruthy();
  expect(day1.getByText("09:00")).toBeTruthy();
  expect(day1.getByText("Giza plateau")).toBeTruthy();
  expect(day1.getByText("USD 20.00")).toBeTruthy();
});

// source: team leader decision 24 Nov - P-28 budget "entries AS ENTERED, each in its own currency"
test("shows each budget entry and transport cost in its own currency on its day", () => {
  render(<PublicItineraryView itinerary={itinerary} />);

  const [day1, day2] = screen.getAllByRole("region", { name: /^Day / });
  const rows = within(day1).getAllByRole("listitem").map(text);
  expect(rows).toContain("Food · DinnerEGP 250.00");
  expect(rows).toContain("Food · LunchUSD 10.50");
  expect(text(within(day2).getByRole("listitem"))).toBe("Train · cairo → luxorEGP 900.00");
});

// source: team leader decision 24 Nov - P-28 budget "per-category totals per currency", no conversion;
// team leader answer 24 Nov - grand total per currency below the category totals (openapi BudgetSummary grandTotal)
test("budget totals per category, per currency, empty categories left out, then the grand total per currency", () => {
  render(<PublicItineraryView itinerary={itinerary} />);

  const totals = within(screen.getByRole("region", { name: "Budget" }));
  expect(totals.getAllByRole("row").map(text)).toEqual([
    "CategoryTotal",
    "FoodEGP 250.00USD 10.50",
    "ActivitiesUSD 20.00",
    "Intercity transportEGP 900.00",
    "Grand totalEGP 1,150.00USD 30.50",
  ]);
});

// source: Excel ITN-21 "the clone ... credits the original author" (shown when a clone was made public)
test("a clone credits the original author", () => {
  render(<PublicItineraryView itinerary={{ ...itinerary, originalAuthor: { id: "o9", name: "Sara Ali" } }} />);

  expect(screen.getByRole("link", { name: "Sara Ali" }).getAttribute("href")).toBe("/authors/o9");
});

// source: team leader answer 24 Nov - full country and city names on P-28 (GET /api/countries, GET /api/cities)
test("shows full country and city names when the lists know them", () => {
  render(<PublicItineraryView itinerary={itinerary} countryNames={{ EG: "Egypt" }} cityNames={{ cairo: "Cairo", luxor: "Luxor" }} />);

  expect(screen.getByText(/Egypt · Mon, 1 Mar 2027/)).toBeTruthy();
  const [day1, day2] = screen.getAllByRole("region", { name: /^Day / });
  expect(within(day1).getByText("Cairo")).toBeTruthy();
  expect(within(day2).getByText("Luxor")).toBeTruthy();
  expect(text(within(day2).getByRole("listitem"))).toBe("Train · Cairo → LuxorEGP 900.00");
});

// source: team leader answer 24 Nov - activity images on P-28; openapi Activity.images[] (ImageResponse id, url "/uploads/images/...")
test("shows the images of each activity", () => {
  render(<PublicItineraryView itinerary={itinerary} />);

  const images = within(screen.getAllByRole("region", { name: /^Day / })[0]).getAllByRole("img", { name: "Pyramids" });
  expect(images.map((img) => img.getAttribute("src"))).toEqual(["/uploads/images/a1.png", "/uploads/images/b2.png"]);
});

// source: Excel GEN-05 "The system shall paginate every list longer than 10 rows (page size 10)"; Q28 answer
// (GEN-05 applies to UI lists). Days on P-28: page 1 shows days 1-10, page 2 shows day 11.
test("shows 10 days per page and the next page shows the rest", () => {
  const days = Array.from({ length: 11 }, (_, i) => ({
    id: `d${i + 1}`, number: i + 1, date: "2027-03-01", cityId: "cairo", notes: "", activities: [], budgets: [],
  }));
  render(<PublicItineraryView itinerary={{ ...itinerary, days, transportCosts: [] }} />);

  const shown = () => screen.getAllByRole("region", { name: /^Day / }).map((d) => d.getAttribute("aria-label"));
  expect(shown()).toEqual(Array.from({ length: 10 }, (_, i) => `Day ${i + 1}`));
  expect(screen.getByText("Showing 1–10 of 11")).toBeTruthy();
  fireEvent.click(screen.getByRole("link", { name: "2" }));
  expect(shown()).toEqual(["Day 11"]);
});

// source: Excel GEN-05 "paginate every list longer than 10 rows (page size 10)"; Q28 answer. Activities of one day.
test("shows 10 activities of a day per page and the next page shows the rest", () => {
  const activities = Array.from({ length: 11 }, (_, i) => ({ id: `a${i + 1}`, name: `Activity ${i + 1}`, description: "" }));
  render(<PublicItineraryView itinerary={{ ...itinerary, days: [{ ...itinerary.days[0], activities }], transportCosts: [] }} />);

  const day = within(screen.getByRole("region", { name: "Day 1" }));
  const shown = () => day.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
  expect(shown()).toEqual(Array.from({ length: 10 }, (_, i) => `Activity ${i + 1}`));
  expect(day.getByText("Showing 1–10 of 11")).toBeTruthy();
  fireEvent.click(day.getByRole("link", { name: "2" }));
  expect(shown()).toEqual(["Activity 11"]);
});

// Budget entries and transport costs of one day: one list on P-28, entries first, then transport costs.
// Paging that list as one list is not in source (Q0); the pager stays outside the list.
const entries = (count: number) => Array.from({ length: count }, (_, i) => ({
  id: `b${i + 1}`, dayId: "d1", category: "food" as const, amount: 1, currency: "EGP", description: `Entry ${i + 1}`,
}));
const transports = (count: number) => Array.from({ length: count }, (_, i) => ({
  id: `t${i + 1}`, dayId: "d1", mode: "train", fromCityId: `from${i + 1}`, toCityId: "luxor", amount: 1, currency: "EGP",
}));
const costRows = (day: ReturnType<typeof within>) => within(day.getAllByRole("list")[0]).getAllByRole("listitem").map(text);

// source: Excel GEN-05 "paginate every list longer than 10 rows (page size 10)"; Q28 answer. Budget entries of one day.
test("shows 10 budget entries of a day per page and the next page shows the rest", () => {
  render(<PublicItineraryView itinerary={{ ...itinerary, days: [{ ...itinerary.days[0], activities: [], budgets: entries(11) }], transportCosts: [] }} />);

  const day = within(screen.getByRole("region", { name: "Day 1" }));
  expect(costRows(day)).toEqual(Array.from({ length: 10 }, (_, i) => `Food · Entry ${i + 1}EGP 1.00`));
  expect(day.getByText("Showing 1–10 of 11")).toBeTruthy();
  fireEvent.click(day.getByRole("link", { name: "2" }));
  expect(costRows(day)).toEqual(["Food · Entry 11EGP 1.00"]);
});

// source: Excel GEN-05 "paginate every list longer than 10 rows (page size 10)"; Q28 answer. 9 entries + 2 transport costs = 11 rows.
test("budget entries and transport costs of a day are paged together, 10 rows per page", () => {
  render(<PublicItineraryView itinerary={{ ...itinerary, days: [{ ...itinerary.days[0], activities: [], budgets: entries(9) }], transportCosts: transports(2) }} />);

  const day = within(screen.getByRole("region", { name: "Day 1" }));
  expect(costRows(day)).toEqual([
    ...Array.from({ length: 9 }, (_, i) => `Food · Entry ${i + 1}EGP 1.00`),
    "Train · from1 → luxorEGP 1.00",
  ]);
  expect(day.getByText("Showing 1–10 of 11")).toBeTruthy();
  fireEvent.click(day.getByRole("link", { name: "2" }));
  expect(costRows(day)).toEqual(["Train · from2 → luxorEGP 1.00"]);
});

// source: Excel GEN-05 "longer than 10 rows" -> exactly 10 rows stay on one page, no pager.
test("a day with exactly 10 budget and transport rows shows them all without a pager", () => {
  render(<PublicItineraryView itinerary={{ ...itinerary, days: [{ ...itinerary.days[0], activities: [], budgets: entries(5) }], transportCosts: transports(5) }} />);

  const day = within(screen.getByRole("region", { name: "Day 1" }));
  expect(costRows(day)).toHaveLength(10);
  expect(day.queryByRole("navigation")).toBeNull();
});
