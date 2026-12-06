// providerLabel (ACC-13 Create Moderator, BON-01 Analytics): the shared provider option label.
import { expect, test } from "vitest";
import { providerLabel } from "./provider-label";

// source: Mock Data countries (EG, Egypt) and cities (cairo, Cairo, EG)
const NAMES = { countryNames: { EG: "Egypt" }, cityNames: { cairo: "Cairo" } };

// source: Khaled decision 1 Dec 2026 "airlines: Name (code)"; openapi ProviderListItem example (Nile Air, code NA)
test("an airline is labelled Name (code)", () => {
  expect(providerLabel({ id: "a1", type: "airline", name: "Nile Air", code: "NA", active: true }, NAMES)).toBe("Nile Air (NA)");
});

// source: Khaled decision 1 Dec 2026 "hotels: Name (City, Country) with full city and country names"; Mock Data cairo/EG
test("a hotel is labelled Name (City, Country) with the full names", () => {
  expect(
    providerLabel({ id: "h1", type: "hotel", name: "Nile Hotel", cityId: "cairo", countryCode: "EG", active: true }, NAMES),
  ).toBe("Nile Hotel (Cairo, Egypt)");
});

// source: Khaled decision 1 Dec 2026 (create moderator: "a failed list leaves the raw ids"); Mock Data cairo/EG
test("a hotel whose city and country are not in the name lists shows the raw ids", () => {
  expect(
    providerLabel(
      { id: "h1", type: "hotel", name: "Nile Hotel", cityId: "cairo", countryCode: "EG", active: true },
      { countryNames: {}, cityNames: {} },
    ),
  ).toBe("Nile Hotel (cairo, EG)");
});

// source: Khaled decision 1 Dec 2026 "add (inactive) for inactive providers"
test("an inactive provider is marked (inactive)", () => {
  expect(providerLabel({ id: "a1", type: "airline", name: "Nile Air", code: "NA", active: false }, NAMES)).toBe(
    "Nile Air (NA) (inactive)",
  );
  expect(
    providerLabel({ id: "h1", type: "hotel", name: "Nile Hotel", cityId: "cairo", countryCode: "EG", active: false }, NAMES),
  ).toBe("Nile Hotel (Cairo, Egypt) (inactive)");
});
