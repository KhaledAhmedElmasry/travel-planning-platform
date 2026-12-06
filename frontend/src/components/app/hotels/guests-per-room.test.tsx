// GuestsPerRoom steppers (HTL-16): the Adults and Children steppers of one room stop at its maximum occupancy.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { GuestsPerRoom, type RoomGuests } from "./guests-per-room";

afterEach(cleanup);

const show = (maxOccupancy: number, value: RoomGuests) =>
  render(<GuestsPerRoom roomNumber="101" maxOccupancy={maxOccupancy} value={value} onChange={() => {}} />);
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

// source: Excel HTL-16 "assigning adults and children (ages 0-17) to each room ... No room's guests may exceed its maximum occupancy"
test("More adults is disabled when the children already fill the room", () => {
  show(2, { adults: 1, childrenAges: [4] });
  expect(button("More adults").disabled).toBe(true);
});

// source: Excel HTL-16 "No room's guests may exceed its maximum occupancy" (boundary: one place left)
test("More adults stays enabled while the room has a place left", () => {
  show(3, { adults: 1, childrenAges: [4] });
  expect(button("More adults").disabled).toBe(false);
});

// source: Excel HTL-16 "No room's guests may exceed its maximum occupancy" (the Children stepper, symmetric)
test("More children is disabled when the adults already fill the room and enabled with a place left", () => {
  show(2, { adults: 2, childrenAges: [] });
  expect(button("More children").disabled).toBe(true);
  cleanup();
  show(2, { adults: 1, childrenAges: [] });
  expect(button("More children").disabled).toBe(false);
});
