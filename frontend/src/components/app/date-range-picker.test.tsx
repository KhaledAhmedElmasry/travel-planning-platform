// Date range picker: when one-day ranges are allowed (minNights 0), the first click must not finish the range.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { DateRangePicker, type DateRangeValue } from "./date-range-picker";

afterEach(cleanup);

function setup(minNights: number, initial: DateRangeValue = {}) {
  const onChange = vi.fn();
  function Harness() {
    const [value, setValue] = useState<DateRangeValue>(initial);
    return (
      <DateRangePicker
        aria-label="Dates"
        value={value}
        min="2027-03-01"
        minNights={minNights}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Dates" }));
  return onChange;
}
const day = (name: RegExp) => screen.findByRole("button", { name });
const isClosed = () => waitFor(() => expect(screen.queryByRole("grid")).toBeNull());

// source: Excel HTL-04 "date ranges"; user decision 29 Nov: the first click sets the first night, the picker stays open
test("with one-day ranges allowed, the first click only sets the first day and the picker stays open", async () => {
  const onChange = setup(0);
  fireEvent.click(await day(/March 5th, 2027/));
  expect(onChange.mock.calls).toEqual([[{ from: "2027-03-05", to: undefined }]]);
  expect(screen.queryAllByRole("grid")).toHaveLength(2);
});

// source: user decision 29 Nov: the second click sets the last night
test("the second click sets the last day and closes the picker", async () => {
  const onChange = setup(0);
  fireEvent.click(await day(/March 5th, 2027/));
  fireEvent.click(await day(/March 8th, 2027/));
  expect(onChange).toHaveBeenLastCalledWith({ from: "2027-03-05", to: "2027-03-08" });
  await isClosed();
});

// source: user decision 29 Nov: clicking the same day twice gives one night
test("clicking the same day twice gives a one-day range", async () => {
  const onChange = setup(0);
  fireEvent.click(await day(/March 5th, 2027/));
  fireEvent.click(await day(/March 5th, 2027/));
  expect(onChange).toHaveBeenLastCalledWith({ from: "2027-03-05", to: "2027-03-05" });
  await isClosed();
});

// source: user decision 29 Nov: the first click sets the first night (also when a range was already chosen)
test("a click on a complete range starts a new range", async () => {
  const onChange = setup(0, { from: "2027-03-05", to: "2027-03-08" });
  fireEvent.click(await day(/March 12th, 2027/));
  expect(onChange.mock.calls).toEqual([[{ from: "2027-03-12", to: undefined }]]);
  expect(screen.queryAllByRole("grid")).toHaveLength(2);
});

// source: Excel HTL-11 "Check-out must be after check-in"
test("hotel stays still need two different days", async () => {
  const onChange = setup(1);
  fireEvent.click(await day(/March 5th, 2027/));
  fireEvent.click(await day(/March 5th, 2027/));
  expect(onChange.mock.calls.map(([value]) => value.to)).toEqual([undefined, undefined]);
  expect(screen.queryAllByRole("grid")).toHaveLength(2);
});
