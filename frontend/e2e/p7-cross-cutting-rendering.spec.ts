// Phase 7 browser pass, area cross-cutting: rendering strategy proof (XC-14, XC-15, XC-16), SEO metadata (XC-22) and a timing note
// (XC-23). Sources: Project description updated section 9 (rendering table, "The entire application should not use a single rendering
// strategy", "Students must justify their rendering decisions", "Public pages should include appropriate metadata for SEO"),
// quoted in .claude/notes/full-audit/01c-endpoints.md C1..C18. The headers x-nextjs-cache / Cache-Control exist only on the
// PRODUCTION build (npm run build && npm run start -- -p 3001): on `next dev` these tests fail by design.
// Read-only except XC-14 (revalidation), which creates one audit.* account and one post and deletes them again. Desktop project only.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { loginAs, sampleIds, apiAs } from "./support/p7-cross";
import { NEW_PASSWORD, loginApi, registerAccount } from "./support/p7-shell-auth";

type Headers = { cache: string | undefined; control: string };

/** The cache headers of a page request (no redirect followed, so a redirect shows as such). */
async function headersOf(request: APIRequestContext, path: string): Promise<Headers & { status: number }> {
  const res = await request.get(path, { maxRedirects: 0 });
  return { status: res.status(), cache: res.headers()["x-nextjs-cache"], control: res.headers()["cache-control"] ?? "" };
}

// XC-14. source: Desc 9 table rows "Published Blog Post / Public Author Page / Public Itinerary Detail: ISR / Static Rendering"
// (C1, C3, C6). The page is cached and shared: the second request is a HIT (or a STALE one being refreshed) with s-maxage=60
// (docs/RENDERING.md). The revalidation interval is not in the source (Q0): the team uses 60 s.
test("XC-14 the published post, the author page, the public itinerary and the home page are served from the ISR cache", async ({ playwright, baseURL }) => {
  const ids = await sampleIds(playwright, baseURL!);
  const guest = await apiAs(playwright, baseURL!, "guest");
  try {
    const pages = [
      ["/", "home"],
      [ids.postId && `/blog/${ids.postId}`, "published post (C1)"],
      [ids.authorId && `/authors/${ids.authorId}`, "author page (C3)"],
      [ids.publicItineraryId && `/itineraries/${ids.publicItineraryId}`, "public itinerary (C6)"],
    ] as const;
    for (const [path, name] of pages) {
      expect(typeof path, `demo data for the ${name}`).toBe("string");
      await headersOf(guest, path!); // the first visit may fill the cache
      const second = await headersOf(guest, path!);
      expect(second.status, name).toBe(200);
      expect(["HIT", "STALE"], `x-nextjs-cache of the ${name}`).toContain(second.cache);
      expect(second.control, `cache-control of the ${name}`).toContain("s-maxage=60");
      // tdd-allow: the exact directives vary with the Next version; only the absence of private/no-store matters
      expect(second.control, name).not.toMatch(/no-store|private/);
    }
  } finally {
    await guest.dispose();
  }
});

// XC-14 (second half). source: Desc 9 C1 + BLG-04 (edits show) + GEN-10: when the author edits a published post the cached page changes
// at once (the backend calls POST /revalidate), not only after the 60 s timer.
test("XC-14 editing a published post refreshes its cached page at once", async ({ playwright, baseURL }) => {
  const author = await playwright.request.newContext({ baseURL });
  const guest = await apiAs(playwright, baseURL!, "guest");
  let postId: string | undefined;
  try {
    const account = await registerAccount(author, "xc14");
    expect(await loginApi(author, account.email, NEW_PASSWORD)).toBe(200);
    const stamp = Date.now();
    const created = await author.post("/api/posts", { data: { title: `Cache first ${stamp}`, body: "ISR check body.", status: "published" } });
    expect(created.status()).toBe(201);
    postId = ((await created.json()) as { id: string }).id;
    const html = async () => (await guest.get(`/blog/${postId}`)).text();
    await expect.poll(html, { timeout: 30_000 }).toContain(`Cache first ${stamp}`);
    await html(); // now cached
    expect((await author.patch(`/api/posts/${postId}`, { data: { title: `Cache second ${stamp}` } })).status()).toBe(200);
    await expect.poll(html, { timeout: 30_000, message: "the cached page shows the new title without waiting 60 s" }).toContain(`Cache second ${stamp}`);
    expect(await html()).not.toContain(`Cache first ${stamp}`);
  } finally {
    if (postId) await author.delete(`/api/posts/${postId}`);
    await author.dispose();
    await guest.dispose();
  }
});

// XC-15. source: Desc 9 rows "Blog Listing / Search, Public Itinerary Search, Flight / Hotel Search: Dynamic SSR"; "Private Itinerary
// Detail, User Booking Pages, Admin / Moderator Dashboards: Dynamic SSR" (C2, C4, C7..C12): rendered per request, never a shared
// cache hit.
test("XC-15 the search pages, the user pages and the dashboards are rendered per request (no shared cache)", async ({ playwright, baseURL }) => {
  const ids = await sampleIds(playwright, baseURL!);
  const check = async (role: "guest" | "user" | "airline" | "hotel" | "admin", paths: (string | null)[]) => {
    const api = await apiAs(playwright, baseURL!, role);
    try {
      for (const path of paths) {
        expect(typeof path, `demo data for a ${role} page`).toBe("string");
        const h = await headersOf(api, path!);
        expect(h.status, `${role} ${path}`).toBe(200);
        // tdd-allow: Next sends "private, no-cache, no-store" or a variant; the source only requires "not shared"
        expect(h.control, `cache-control of ${role} ${path}`).toMatch(/no-store|private/);
        expect(h.cache, `x-nextjs-cache of ${role} ${path}`).not.toBe("HIT");
        expect(h.cache, `x-nextjs-cache of ${role} ${path}`).not.toBe("STALE");
      }
    } finally {
      await api.dispose();
    }
  };
  await check("guest", ["/blog", "/itineraries", "/flights", "/hotels", ids.flightId && `/flights/${ids.flightId}`, ids.hotelId && `/hotels/${ids.hotelId}`]);
  await check("user", ["/bookings", "/home", "/my/itineraries", "/my/posts", ids.myItineraryId && `/my/itineraries/${ids.myItineraryId}`, ids.myPostId && `/my/posts/${ids.myPostId}/edit`]);
  await check("airline", ["/airline", "/airline/flights"]);
  await check("hotel", ["/hotel", "/hotel/rooms"]);
  await check("admin", ["/admin", "/admin/accounts", "/admin/bookings"]);
});

// XC-16. source: Desc 9 "Students must justify their rendering decisions" (C16), "The entire application should not use a single
// rendering strategy" (C14). docs/RENDERING.md ("Proof from a running production server") lists the strategy and headers of
// pages: each documented row must equal what the running server sends, and more than one strategy must be in use.
test("XC-16 every row of the rendering proof table in docs/RENDERING.md equals the running server; more than one strategy is used", async ({ playwright, baseURL }) => {
  const ids = await sampleIds(playwright, baseURL!);
  const doc = readFileSync(join(__dirname, "..", "..", "docs", "RENDERING.md"), "utf8");
  const start = doc.indexOf("## Proof from a running production server");
  const section = doc.slice(start, doc.indexOf("\n## ", start + 5));
  const rows = section.split(/\r?\n/).filter((l) => /^\|\s*`\//.test(l)).map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
  expect(rows, "rows in the proof table of docs/RENDERING.md").toHaveLength(4);
  const guest = await apiAs(playwright, baseURL!, "guest");
  const strategies = new Set<string>();
  try {
    for (const [pages, strategy, cacheCell, controlCell] of rows) {
      strategies.add(strategy);
      for (const raw of pages.match(/`([^`]+)`/g) ?? []) {
        let path = raw.replaceAll("`", "");
        if (path.includes("<id>")) path = path.replace("<id>", ids.publicItineraryId ?? "missing");
        await headersOf(guest, path); // fills the cache of a cached page
        const h = await headersOf(guest, path);
        const wanted = controlCell.replaceAll("`", "").split(",").map((d) => d.trim());
        for (const directive of wanted) expect(h.control, `${path} (${strategy}) cache-control`).toContain(directive);
        const cache = cacheCell.replaceAll("`", "").trim();
        if (cache.startsWith("(none)")) expect(h.cache, `${path} x-nextjs-cache`).toBeUndefined();
        else expect(["HIT", "STALE"], `${path} x-nextjs-cache`).toContain(h.cache);
      }
    }
  } finally {
    await guest.dispose();
  }
  expect([...strategies].sort(), "ISR, Static and Dynamic SSR (C14)").toEqual(["Dynamic SSR", "ISR", "Static"]);
});

// XC-22. source: Desc 9 "Public pages should include appropriate metadata for SEO where applicable" (C18). Which pages are
// "public" and which metadata is "appropriate" is not in the source: a page-specific <title> and a description on every public page.
test("XC-22 public pages have their own title and a description", async ({ playwright, baseURL }) => {
  const ids = await sampleIds(playwright, baseURL!);
  const guest = await apiAs(playwright, baseURL!, "guest");
  try {
    const paths = ["/", "/flights", "/hotels", "/itineraries", "/blog", "/login", "/signup", "/terms", ids.postId && `/blog/${ids.postId}`, ids.authorId && `/authors/${ids.authorId}`, ids.publicItineraryId && `/itineraries/${ids.publicItineraryId}`];
    const titles = new Map<string, string>();
    for (const path of paths) {
      expect(typeof path, "demo data for a public page").toBe("string");
      const html = await (await guest.get(path!)).text();
      const title = /<title[^>]*>([^<]*)<\/title>/.exec(html)?.[1]?.trim() ?? "";
      const description = /<meta[^>]+name="description"[^>]+content="([^"]*)"/.exec(html)?.[1]?.trim() ?? /<meta[^>]+content="([^"]*)"[^>]+name="description"/.exec(html)?.[1]?.trim() ?? "";
      // tdd-allow: the title wording is not in the source (Q0), only that one exists can be asserted
      expect(title, `<title> of ${path}`).toMatch(/\S/);
      // tdd-allow: the description wording is not in the source (Q0), only that one exists can be asserted
      expect(description, `meta description of ${path}`).toMatch(/\S{3}/);
      expect(titles.get(title), `${path} has the same title as ${titles.get(title)}`).toBeUndefined();
      titles.set(title, path!);
    }
  } finally {
    await guest.dispose();
  }
});

// XC-23. source: none (Phase 2 finding F-p5-3: pages that took more than 3 s on the production build). Report only: the time from
// the click on an itinerary card to its page being readable is written into the test annotations, three runs; nothing is asserted.
test("XC-23 timing of the click from /itineraries to a public itinerary page (reported, not asserted)", async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, "user");
  const timings: number[] = [];
  for (let run = 1; run <= 3; run++) {
    await page.goto("/itineraries");
    const link = page.getByRole("main").getByRole("link").filter({ has: page.getByRole("heading") }).first();
    await expect(link).toBeVisible();
    const started = Date.now();
    await link.click();
    await page.waitForURL(/\/itineraries\/[a-f0-9]{24}/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    timings.push(Date.now() - started);
  }
  const description = `${timings.map((ms) => `${ms} ms`).join(", ")}${timings.some((ms) => ms > 3000) ? " (OVER 3 s)" : ""}`;
  test.info().annotations.push({ type: "XC-23 click to readable page", description });
  console.log(`XC-23 /itineraries -> /itineraries/<id>: ${description}`);
});
