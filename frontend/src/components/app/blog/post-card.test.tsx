// PostCard (P-29): content, links, tags and counts of one published post (BLG-02, BLG-08, BLG-09).
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { PostCard, type PostSummary } from "./post-card";

afterEach(cleanup);

// field names: openapi PostSummary
const POST: PostSummary = {
  id: "665f1c2a9b1e8a0012345601",
  title: "Three days in Aswan",
  author: { id: "665f1c2a9b1e8a0012345699", name: "Omar Ali" },
  date: "2026-11-20T10:00:00.000Z",
  excerpt: "A week by the river.",
  tags: ["egypt", "nile"],
  likeCount: 7,
  commentCount: 4,
};

// source: Excel BLG-09 "showing title, author, date and excerpt"
test("the card shows title, author, date and excerpt", () => {
  render(<PostCard post={POST} />);
  const card = screen.getByRole("article");
  expect(within(card).getByRole("heading").textContent).toBe("Three days in Aswan");
  expect(within(card).getByText("Omar Ali")).toBeDefined();
  expect(card.querySelector("time")?.getAttribute("dateTime")).toBe(POST.date);
  expect(card.querySelector("time")?.textContent).toBe("20 Nov 2026"); // kit formatDate
  expect(within(card).getByText("A week by the river.")).toBeDefined();
});

// source: team leader 29 Nov 2026 (heading order): h2 on /blog, h3 below a list's own h2 (P-32)
test("the title is an h2 unless the page asks for an h3", () => {
  const { unmount } = render(<PostCard post={POST} />);
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Three days in Aswan");
  unmount();
  render(<PostCard post={POST} heading="h3" />);
  expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("Three days in Aswan");
});

// source: Excel BLG-02 "open a post page" (route app/blog/[id]); BLG-12 "a public author page" (route app/authors/[id])
test("the title opens the post and the author opens the author page", () => {
  render(<PostCard post={POST} />);
  expect(screen.getByRole("link", { name: "Three days in Aswan" }).getAttribute("href")).toBe(`/blog/${POST.id}`);
  expect(screen.getByRole("link", { name: "Omar Ali" }).getAttribute("href")).toBe(`/authors/${POST.author.id}`);
});

// source: Excel BLG-08 "up to 5 tags ... clickable to list matching posts" (route app/blog/tags/[tag])
test("every tag links to its own tag page", () => {
  const tags = ["egypt", "nile", "food", "desert", "history"];
  render(<PostCard post={{ ...POST, tags }} />);
  const links = within(screen.getByRole("list")).getAllByRole("link");
  expect(links.map((a) => a.getAttribute("href"))).toEqual(tags.map((tag) => `/blog/tags/${tag}`));
  links.forEach((a, i) => expect(a.textContent).toContain(tags[i]));
});

// source: Excel BLG-08 tags are clickable: special characters must stay inside the one [tag] path segment
test.each([
  ["new york", "/blog/tags/new%20york"],
  ["bed/breakfast", "/blog/tags/bed%2Fbreakfast"],
  ["why?", "/blog/tags/why%3F"],
  ["a#b", "/blog/tags/a%23b"],
])("tag %j is encoded in its link", (tag, href) => {
  render(<PostCard post={{ ...POST, tags: [tag] }} />);
  expect(within(screen.getByRole("list")).getByRole("link").getAttribute("href")).toBe(href);
});

// source: Excel BLG-01 tags are optional
test("a post without tags shows no tag list", () => {
  render(<PostCard post={{ ...POST, tags: [] }} />);
  expect(screen.queryByRole("list")).toBeNull();
});

// source: Excel BLG-02 like count and comments; BLG-09 interaction score (likes + comments); openapi likeCount, commentCount
test("the like and comment counts are shown, each with its meaning", () => {
  render(<PostCard post={POST} />);
  expect(screen.getByText("7")).toBeDefined();
  expect(screen.getByText("4")).toBeDefined();
  expect(screen.getByText(/^7 like/i)).toBeDefined();
  expect(screen.getByText(/^4 comment/i)).toBeDefined();
});

// source: openapi likeCount / commentCount minimum 0
test("zero likes and comments are shown as 0", () => {
  render(<PostCard post={{ ...POST, likeCount: 0, commentCount: 0 }} />);
  expect(screen.getAllByText("0")).toHaveLength(2);
});

// source: Excel BLG-08 "max 30 characters each"; team leader 29 Nov 2026: a 30-character unbroken tag must not overflow a
// phone (jsdom has no layout: this only checks the classes that let the badge wrap)
test("a tag without spaces can wrap inside its badge", () => {
  render(<PostCard post={{ ...POST, tags: ["W".repeat(30)] }} />);
  const classes = screen.getByRole("link", { name: `#${"W".repeat(30)}` }).classList;
  expect(classes.contains("wrap-anywhere")).toBe(true);
  expect(classes.contains("whitespace-nowrap")).toBe(false);
});
