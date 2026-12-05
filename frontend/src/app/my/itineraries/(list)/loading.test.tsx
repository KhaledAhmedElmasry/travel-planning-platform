// /my/itineraries loading state (loading.tsx, shown by Next.js while the page's server render runs).
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import Loading from "./loading";

afterEach(cleanup);

// source: Excel GEN-16 (Mandatory row 104) "clear feedback for user actions, including loading ... states";
// label text: not in source (Q0), same "Loading <page>" wording as the dashboard skeletons
test("/my/itineraries shows a loading placeholder while the page loads", () => {
  render(<Loading />);
  expect(screen.queryByRole("status")?.getAttribute("aria-label")).toBe("Loading itineraries");
});
