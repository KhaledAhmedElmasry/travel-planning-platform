// Toasts must stay inside a phone screen.
// source: Requirements UPDATED.xlsx Mandatory GEN-16 "The interface shall be responsive across desktop, tablet,
// and mobile screen sizes"; Project description updated.md "responsive public and authenticated pages".
// On screens up to 600 px sonner's own CSS gives the toast list `left: 16px; width: 100%`, so the list ends
// 16 px past the right edge (391 px on a 375 px screen) and each toast is `width: calc(100% - 32px)`.
// jsdom has no layout, so these tests check the classes that override those widths for the same media query
// (list fills the space between its 16 px offsets, toast fills the list); the 375 px page-width check is the
// Playwright e2e. Only the real sonner is used; nothing is faked.
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, expect, test } from "vitest";
import { Toaster } from "./sonner";

afterEach(() => {
  act(() => toast.dismiss());
  cleanup();
});

// sonner adds a toast in a setTimeout, so wait for it to appear.
async function showToast() {
  render(<Toaster />);
  act(() => {
    toast.success("Comment posted");
  });
  return waitFor(() => {
    const list = document.querySelector("[data-sonner-toaster]");
    const item = document.querySelector("[data-sonner-toast]");
    if (!list || !item) throw new Error("the toast was not rendered");
    return { list, item };
  });
}

test("on a phone screen the toast list is not wider than the space between its side offsets (GEN-16)", async () => {
  const { list } = await showToast();
  expect(list.classList.contains("[@media(max-width:600px)]:w-auto!")).toBe(true);
});

test("on a phone screen each toast fills the toast list, so it stays centred inside the screen (GEN-16)", async () => {
  const { item } = await showToast();
  expect(item.classList.contains("[@media(max-width:600px)]:w-full!")).toBe(true);
});
