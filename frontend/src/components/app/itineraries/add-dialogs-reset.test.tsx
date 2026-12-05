// The itinerary editor's "Add ..." dialogs start empty again after Save and after Cancel.
// source: Excel UPDATED GEN-16 "The system shall provide clear feedback for user actions ... prevent common input errors"
// (a value kept from the last entry is a double-entry risk); audit finding F-fe-itineraries U-1
// (03-frontend-itineraries.md GEN-16 UNSURE), confirmed as a bug by the team leader (Phase 7 e2e IT-17).
// Faked: fetch (backend), the router and the toast.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { ActivityCard } from "./activity-card";
import { BudgetRow } from "./budget-row";
import { DayForm } from "./day-card";
import { TransportRow } from "./transport-row";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function stubCreated() {
  const fetchMock = vi.fn<typeof fetch>(async () => new Response("{}", { status: 201, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function open(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
  return screen.getByRole("dialog");
}

function type(dialog: HTMLElement, label: RegExp | string, value: string) {
  fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
}

// Submits the form directly: jsdom does not let a required Radix Select be filled, and the faked backend accepts the entry.
async function save(dialog: HTMLElement) {
  fireEvent.submit(dialog.querySelector("form")!);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

function cancel(dialog: HTMLElement) {
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
}

test("Add activity: the name typed before Cancel is gone when the dialog opens again", () => {
  // source: Excel UPDATED ITN-10 "add ... activities for an itinerary day, including name, description"; GEN-16 (header).
  render(<ActivityCard dayPath="/api/itineraries/it1/days/d1" currencies={[]} />);
  type(open("Add activity"), /^Name/, "Typed then cancelled");
  cancel(screen.getByRole("dialog"));

  const dialog = open("Add activity");
  expect(within(dialog).getByLabelText(/^Name/)).toHaveProperty("value", "");
});

test("Add activity: name and description are empty when the dialog opens again after a successful Save", async () => {
  // source: Excel UPDATED ITN-10; GEN-16 (header).
  stubCreated();
  render(<ActivityCard dayPath="/api/itineraries/it1/days/d1" currencies={[]} />);
  const first = open("Add activity");
  type(first, /^Name/, "Saved activity");
  type(first, /^Description/, "Saved.");
  await save(first);

  const dialog = open("Add activity");
  expect(within(dialog).getByLabelText(/^Name/)).toHaveProperty("value", "");
  expect(within(dialog).getByLabelText(/^Description/)).toHaveProperty("value", "");
});

test("Add budget entry: amount and description are empty when the dialog opens again after a successful Save", async () => {
  // source: Excel UPDATED ITN-14 "add ... non-negative budget entries for each day ... in a selected currency"; GEN-16 (header).
  stubCreated();
  render(<BudgetRow dayPath="/api/itineraries/it1/days/d1" currencies={[{ value: "USD", label: "USD" }]} />);
  const first = open("Add budget entry");
  type(first, /^Amount/, "5");
  type(first, "Description", "old description");
  await save(first);

  const dialog = open("Add budget entry");
  expect(within(dialog).getByLabelText(/^Amount/)).toHaveProperty("value", "");
  expect(within(dialog).getByLabelText("Description")).toHaveProperty("value", "");
});

test("Add budget entry: the amount typed before Cancel is gone when the dialog opens again", () => {
  // source: Excel UPDATED ITN-14; GEN-16 (header).
  render(<BudgetRow dayPath="/api/itineraries/it1/days/d1" currencies={[]} />);
  type(open("Add budget entry"), /^Amount/, "7");
  cancel(screen.getByRole("dialog"));

  expect(within(open("Add budget entry")).getByLabelText(/^Amount/)).toHaveProperty("value", "");
});

// source: Mock Data UPDATED Cities (cairo, dubai)
const cities = [{ value: "cairo", label: "Cairo" }, { value: "dubai", label: "Dubai" }];
const days = [{ value: "d1", label: "Day 1" }];

test("Add transport cost: the amount is empty when the dialog opens again after a successful Save", async () => {
  // source: Excel UPDATED ITN-16 "add ... a transport cost entry (mode, from-city, to-city, amount, currency, day)"; GEN-16 (header).
  stubCreated();
  render(<TransportRow itineraryPath="/api/itineraries/it1" dayId="d1" days={days} cities={cities} currencies={[]} />);
  const first = open("Add transport cost");
  type(first, /^Amount/, "12");
  await save(first);

  expect(within(open("Add transport cost")).getByLabelText(/^Amount/)).toHaveProperty("value", "");
});

test("Add transport cost: the amount typed before Cancel is gone when the dialog opens again", () => {
  // source: Excel UPDATED ITN-16; GEN-16 (header).
  render(<TransportRow itineraryPath="/api/itineraries/it1" dayId="d1" days={days} cities={cities} currencies={[]} />);
  type(open("Add transport cost"), /^Amount/, "9");
  cancel(screen.getByRole("dialog"));

  expect(within(open("Add transport cost")).getByLabelText(/^Amount/)).toHaveProperty("value", "");
});

test("Add day: the notes are empty when the dialog opens again after a successful Save", async () => {
  // source: Excel UPDATED ITN-05 "add days to their itinerary and edit each day's city ... and notes"; GEN-16 (header).
  stubCreated();
  render(<DayForm path="/api/itineraries/it1/days" cities={cities} />);
  const first = open("Add day");
  type(first, "Notes", "typed day note");
  await save(first);

  expect(within(open("Add day")).getByLabelText("Notes")).toHaveProperty("value", "");
});

test("Add day: the notes typed before Cancel are gone when the dialog opens again", () => {
  // source: Excel UPDATED ITN-05; GEN-16 (header).
  render(<DayForm path="/api/itineraries/it1/days" cities={cities} />);
  type(open("Add day"), "Notes", "cancelled note");
  cancel(screen.getByRole("dialog"));

  expect(within(open("Add day")).getByLabelText("Notes")).toHaveProperty("value", "");
});

test("Edit budget entry: after a cancelled change the dialog opens again with the entry's current values", () => {
  // source: Excel UPDATED ITN-14 "edit ... budget entries"; GEN-16 "prevent common input errors" (a cancelled edit is not kept).
  const entry = { id: "b1", category: "food", amount: 5, currency: "USD", description: "lunch" };
  render(<BudgetRow dayPath="/api/itineraries/it1/days/d1" entry={entry} currencies={[{ value: "USD", label: "USD" }]} />);
  const first = open("Edit budget entry");
  type(first, /^Amount/, "99");
  type(first, "Description", "changed");
  cancel(first);

  const dialog = open("Edit budget entry");
  expect(within(dialog).getByLabelText(/^Amount/)).toHaveProperty("value", "5");
  expect(within(dialog).getByLabelText("Description")).toHaveProperty("value", "lunch");
});
