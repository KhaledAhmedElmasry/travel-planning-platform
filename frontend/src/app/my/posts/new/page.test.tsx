// P-34 new post page (BLG-01). The async page is rendered directly; the session, the itineraries and the shell are faked.
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const requireUser = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/session", () => ({ requireUser, getUnreadCount: async () => 0 }));
vi.mock("@/components/app/blog/my-itineraries", () => ({ loadMyItineraries: async () => [] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

import Page from "./page";

afterEach(cleanup);

// source: Excel BLG-01 actor "Registered User", "create a post with a required title and body"
test("only registered users can open the page, with an empty title and body", async () => {
  requireUser.mockResolvedValue({ id: "u1", name: "Me", email: "me@x.io", role: "user", mustChangePassword: false });
  render(await Page());
  expect(requireUser).toHaveBeenCalledWith(["user"]);
  const boxes = [/title/i, /body/i].map((name) => (screen.getByRole("textbox", { name }) as HTMLInputElement).value);
  expect(boxes).toEqual(["", ""]);
});
