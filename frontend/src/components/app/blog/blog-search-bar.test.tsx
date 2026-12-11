// BlogSearchBar (P-29): keyword and tag go into the URL (BLG-02, BLG-09). Only the router is faked.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { BlogSearchBar } from "./blog-search-bar";

afterEach(() => {
  cleanup();
  router.push.mockReset();
  window.history.replaceState(null, "", "/");
});

const form = () => screen.getByRole("search") as HTMLFormElement;
const keyword = () => screen.getByRole("searchbox") as HTMLInputElement;
const tag = () => screen.getByRole("textbox") as HTMLInputElement;
const search = () => fireEvent.click(form().querySelector("button[type=submit]")!);
const clear = () => form().querySelector("button[type=button]")!;
const type = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });
function pushed() {
  expect(router.push).toHaveBeenCalledTimes(1);
  const url = new URL(router.push.mock.calls[0][0] as string, "http://x");
  return { path: url.pathname, ...Object.fromEntries(url.searchParams) };
}

// source: Excel BLG-09 search by keyword, BLG-02 filter by tag; openapi query names keyword, tag
test("searching puts the keyword and the tag in the URL", () => {
  render(<BlogSearchBar />);
  type(keyword(), "nile & delta");
  type(tag(), "new york");
  search();
  expect(pushed()).toEqual({ path: "/blog", keyword: "nile & delta", tag: "new york" });
});

// source: team leader 29 Nov (#358): the search trims; Excel GEN-16 "prevent common input errors"
test.each([
  ["  nile  ", "   ", { keyword: "nile" }],
  [" ", "  egypt ", { tag: "egypt" }],
])("keyword %j and tag %j are trimmed, blank ones are left out", (typedKeyword, typedTag, expected) => {
  render(<BlogSearchBar />);
  type(keyword(), typedKeyword);
  type(tag(), typedTag);
  search();
  expect(pushed()).toEqual({ path: "/blog", ...expected });
});

// source: team leader 29 Nov (#358): a search resets to page 1; Excel GEN-05
test("a new search starts on page 1", () => {
  window.history.replaceState(null, "", "/blog?keyword=nile&page=3");
  render(<BlogSearchBar initial={{ keyword: "nile" }} />);
  type(keyword(), "aswan");
  search();
  expect(pushed()).toEqual({ path: "/blog", keyword: "aswan" });
});

// source: Excel GEN-16 clear feedback: the fields show the criteria in use; BLG-02, BLG-09
test("the fields start with the criteria of the URL", () => {
  render(<BlogSearchBar initial={{ keyword: "nile", tag: "egypt" }} />);
  expect([keyword().value, tag().value]).toEqual(["nile", "egypt"]);
});

// source: Excel BLG-08 "max 30 characters each"; GEN-16 "prevent common input errors"
test("the tag field accepts at most 30 characters", () => {
  render(<BlogSearchBar />);
  expect(tag().maxLength).toBe(30);
});

// source: team leader 29 Nov (#358): clear; Excel GEN-16 recovery options
test("clear empties the fields and goes back to the whole list", () => {
  render(<BlogSearchBar initial={{ keyword: "nile", tag: "egypt" }} />);
  fireEvent.click(clear());
  expect([keyword().value, tag().value]).toEqual(["", ""]);
  expect(pushed()).toEqual({ path: "/blog" });
});
