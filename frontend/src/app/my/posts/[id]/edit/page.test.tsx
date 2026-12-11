// P-34 edit post page (BLG-04). The async page is rendered directly; the session, the cookies, the shell and the
// backend's replies are faked.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const requireUser = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount: async () => 0 }));
vi.mock("next/headers", () => ({ cookies: async () => ({ toString: () => "access=x" }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  notFound: () => {
    throw new Error("NOT_FOUND_PAGE");
  },
}));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

import Page from "./page";

const ID = "665f1c2a9b1e8a00123400a1";
const POST = { id: ID, title: "Old title", body: "Old body", tags: ["cairo"], images: [], status: "draft", author: { id: "u1", name: "Me" } };

beforeEach(() => {
  requireUser.mockResolvedValue({ id: "u1", name: "Me", email: "me@x.io", role: "user", mustChangePassword: false });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  requireUser.mockReset();
});

function backend(status: number, post: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.includes("/api/posts/")
        ? new Response(JSON.stringify(post), { status })
        : new Response(JSON.stringify({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 }), { status: 200 }),
    ),
  );
}
const page = (id = ID) => Page({ params: Promise.resolve({ id }) });
const box = (name: RegExp) => screen.getByRole("textbox", { name }) as HTMLInputElement;

// source: user decision 29 Nov (#362 item 3): a malformed id shows the not-found page
test("a post id that is not a valid id shows the not-found page", async () => {
  backend(400, { statusCode: 400, error: "BAD_REQUEST", message: "Invalid id" });
  await expect(page("not-an-id")).rejects.toThrow("NOT_FOUND_PAGE");
});

// source: Excel BLG-04 "their own posts"; GEN-16 "understandable error messages"
test.each([403, 404])("a post the backend does not give (%i) shows the not-found page", async (status) => {
  backend(status, { statusCode: status, error: "x", message: "x" });
  await expect(page()).rejects.toThrow("NOT_FOUND_PAGE");
});

// source: Excel BLG-04 "edit and delete their own posts"
test("someone else's post shows the not-found page", async () => {
  backend(200, { ...POST, author: { id: "u2", name: "Other" } });
  await expect(page()).rejects.toThrow("NOT_FOUND_PAGE");
});

// source: Excel GEN-16 "error states ... recovery options": a server error is not "not found"
test("a backend failure is an error, not the not-found page", async () => {
  backend(500, { statusCode: 500, error: "x", message: "boom" });
  await expect(page()).rejects.not.toThrow("NOT_FOUND_PAGE");
});

// source: Excel BLG-04 actor "Registered User", "edit ... their own posts"
test("only registered users can open the page, and see their post in the form", async () => {
  backend(200, POST);
  render(await page());
  expect(requireUser).toHaveBeenCalledWith(["user"]);
  expect([box(/title/i).value, box(/body/i).value]).toEqual(["Old title", "Old body"]);
});

// source: user decision 29 Nov (#362 items 1 and 2): refreshing the page (an image was added) keeps the typed text
test("typed text is kept when the page is refreshed with a new image", async () => {
  backend(200, POST);
  const view = render(await page());
  fireEvent.change(box(/body/i), { target: { value: "Not saved yet" } });
  backend(200, { ...POST, images: [{ id: "i1", url: "/uploads/i1.png" }] });
  view.rerender(await page());
  expect(box(/body/i).value).toBe("Not saved yet");
});

// source: Bonus BLG-13 "The system shall allow an author to attach an itinerary to a post."; audit F-fe-blog-1
// (the edit page must show the itinerary GET /api/posts/{id} says is attached)
test("the itinerary attached to the post is shown in the picker", async () => {
  const itinerary = { id: "it1", title: "Nile trip", startDate: "2027-03-01", numberOfDays: 3 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.includes("/api/posts/")
        ? new Response(JSON.stringify({ ...POST, itineraryId: "it1" }), { status: 200 })
        : new Response(JSON.stringify({ items: [itinerary], page: 1, pageSize: 10, total: 1, totalPages: 1 }), { status: 200 }),
    ),
  );
  render(await page());
  expect(screen.getByRole("combobox", { name: /itinerary/i }).textContent).toContain("Nile trip");
});
