// AuthorHeader (P-32, BLG-12): name, join date and how many published posts and public itineraries.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { AuthorHeader } from "./author-header";

afterEach(cleanup);

// field names: openapi PublicAuthorPageResponse.author
const AUTHOR = { id: "665f1c2a9b1e8a0012345678", name: "Mona Hassan", createdAt: "2026-10-10T09:00:00.000Z" };

// source: Excel BLG-12 "the author's name, join date"
test("shows the name as the page's h1 and the join date", () => {
  render(<AuthorHeader author={AUTHOR} />);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Mona Hassan");
  const time = document.querySelector("time");
  expect(time?.getAttribute("dateTime")).toBe(AUTHOR.createdAt);
  expect(time?.textContent).toBe("10 Oct 2026");
  expect(time?.parentElement?.textContent).toBe("Joined 10 Oct 2026");
});

// source: team leader 29 Nov 2026 (header counts stay as built)
test.each([
  [0, 0, "0 published posts", "0 public itineraries"],
  [1, 1, "1 published post", "1 public itinerary"],
  [25, 12, "25 published posts", "12 public itineraries"],
])("%i posts and %i itineraries", (posts, itineraries, postText, itineraryText) => {
  render(<AuthorHeader author={AUTHOR} postCount={posts} itineraryCount={itineraries} />);
  expect(screen.getByText(postText)).toBeTruthy();
  expect(screen.getByText(itineraryText)).toBeTruthy();
});
