// P-32 404 page: an unknown or deactivated author (BLG-12, ACC-12).
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("@/components/layout/public-shell", () => ({ PublicShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));

import NotFound, { metadata } from "./not-found";
import { generateMetadata } from "./page";

afterEach(cleanup);

// source: team leader 29 Nov 2026 (404 page title); the title is the one page.tsx gives an author that is not found
test("the 404 page has its own title and the app's 404 message", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 404 })));
  const { title } = await generateMetadata({ params: Promise.resolve({ id: "665f1c2a9b1e8a0012345678" }) });
  vi.unstubAllGlobals();


  expect(metadata.title).toBe("Author not found");
  expect(metadata.title).toBe(title);
  render(<NotFound />);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("We can’t find that page");
});
