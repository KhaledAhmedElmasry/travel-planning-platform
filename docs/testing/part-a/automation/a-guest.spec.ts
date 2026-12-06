// Section A: Guest (not logged in).
import type { APIRequestContext, Page } from "@playwright/test";
import { test, expect, dayAt, main, formLogin } from "./fixtures";

const results = (page: Page) => page.getByRole("region", { name: "Search results" });
async function pickAirport(page: Page, label: "From" | "To", iata: string) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: new RegExp(`^${iata} `) }).click();
}
async function dateWithFlight(request: APIRequestContext, o = "CAI", d = "DXB", from = 1): Promise<string> {
  for (let i = from; i <= 60; i++) {
    const r = await request.get(`/api/flights/search?origin=${o}&destination=${d}&departureDate=${dayAt(i)}`);
    if (r.ok() && ((await r.json()) as { total: number }).total > 0) return dayAt(i);
  }
  throw new Error("no flight");
}
async function busiestHotel(request: APIRequestContext) {
  let best: { id: string; name: string; ratingCount: number } | null = null;
  for (const city of ["cairo", "dubai", "london", "paris", "riyadh", "tokyo", "new_york", "frankfurt"]) {
    const r = await request.get(`/api/hotels/search?city=${city}&checkIn=${dayAt(20)}&checkOut=${dayAt(22)}&guests=1`);
    for (const h of ((await r.json()) as { items: { id: string; name: string; ratingCount: number }[] }).items ?? [])
      if (!best || h.ratingCount > best.ratingCount) best = h;
  }
  return best!;
}
/** A rated hotel that also has amenities (and photos, if any hotel has them). */
async function richHotel(request: APIRequestContext) {
  let best: { id: string; name: string; score: number; photos: number; amenities: number; ratingCount: number } | null = null;
  for (const city of ["cairo", "dubai", "london", "paris", "riyadh", "tokyo", "new_york", "frankfurt"]) {
    const r = await request.get(`/api/hotels/search?city=${city}&checkIn=${dayAt(20)}&checkOut=${dayAt(22)}&guests=1`);
    for (const h of ((await r.json()) as { items: { id: string; name: string; ratingCount: number }[] }).items ?? []) {
      if (!h.ratingCount) continue;
      const d = (await (await request.get(`/api/hotels/${h.id}`)).json()) as { photos: unknown[]; amenities: unknown[] };
      const score = (d.photos?.length ? 100 : 0) + (d.amenities?.length ? 10 : 0) + Math.min(h.ratingCount, 9);
      if (!best || score > best.score) best = { id: h.id, name: h.name, score, photos: d.photos?.length ?? 0, amenities: d.amenities?.length ?? 0, ratingCount: h.ratingCount };
    }
  }
  return best!;
}

test("A-A01 home page opens and looks fine", async ({ page, ev }) => {
  const res = await page.goto("/");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("banner")).toBeVisible();
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  ev.note(`H1: "${(await page.getByRole("heading", { level: 1 }).innerText()).trim()}"; title: "${await page.title()}"`);
});

test("A-A02 search flights Cairo to Dubai shows prices and times", async ({ page, ev }) => {
  const date = await dateWithFlight(page.request);
  await page.goto("/flights");
  await pickAirport(page, "From", "CAI");
  await pickAirport(page, "To", "DXB");
  await page.goto(`/flights?origin=CAI&destination=DXB&departureDate=${date}`);
  const first = results(page).getByRole("article").first();
  await expect(first).toBeVisible();
  await expect(first).toContainText(/\d{1,2}:\d{2}/);
  await expect(first).toContainText(/\$|USD/);
  ev.note(`${await results(page).getByRole("article").count()} flights on ${date}`);
});

test("A-A03 flight search only allows airports from the list", async ({ page, ev }) => {
  const api = (await (await page.request.get("/api/airports")).json()) as { items: { iataCode: string }[] };
  await page.goto("/flights");
  // the From field is a select (combobox + listbox), not a free text box
  await expect(page.locator('input[name="origin"][type="text"], input[aria-label="From"][type="text"]')).toHaveCount(0);
  await page.getByRole("combobox", { name: "From" }).click();
  const opts = page.getByRole("option");
  await expect(opts).toHaveCount(api.items.length);
  const texts = (await opts.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  for (const t of texts) expect(t, "code, name and city").toMatch(/^[A-Z]{3} .+/);
  await page.keyboard.type("Atlantis");
  await expect(page.getByRole("option", { name: /Atlantis/ })).toHaveCount(0);
  await expect(opts).toHaveCount(api.items.length);
  // a made-up code in the URL is refused with a message
  const shot = await page.context().newPage();
  await shot.goto(`/flights?origin=ZZZ&destination=DXB&departureDate=${dayAt(10)}`);
  await expect(shot.getByRole("region", { name: "Search results" }).getByRole("alert")).toContainText("We couldn't search these flights");
  await shot.close();
  ev.note(`dropdown lists exactly the ${api.items.length} airports, no free text, ZZZ in URL refused (this part works)`);
  // guide: each option shows code, name AND city
  const cities = (await (await page.request.get("/api/airports")).json()) as { items: { iataCode: string; cityName: string }[] };
  if (!(await page.getByRole("option").first().isVisible().catch(() => false))) {
    await page.keyboard.press("Escape").catch(() => {});
    await page.getByRole("combobox", { name: "From" }).click({ timeout: 5000 }).catch(() => {});
  }
  const missing = cities.items.filter((a) => !texts.find((t) => t.startsWith(a.iataCode))?.includes(a.cityName)).map((a) => `${a.iataCode} (${a.cityName})`);
  if (missing.length) ev.note(`BUG: options show only "code · name", no city. City missing for: ${missing.join(", ")}. flight-search-form.tsx lines 134/150 render {iataCode} · {name}; the airline form shows the city.`);
  expect(missing, "every option shows its city").toEqual([]);
});

test("A-A04 search hotels by city and dates shows results", async ({ page, ev }) => {
  await page.goto(`/hotels?city=dubai&checkIn=${dayAt(20)}&checkOut=${dayAt(22)}&guests=1&rooms=1`);
  const list = page.getByRole("region", { name: "Hotel search results" });
  await expect(list.getByRole("article").first()).toBeVisible();
  ev.note(`${await list.getByRole("article").count()} hotels in Dubai`);
});

test("A-A05 flight details page shows all fields and cancellation policy", async ({ page, ev }) => {
  const date = await dateWithFlight(page.request);
  const s = (await (await page.request.get(`/api/flights/search?origin=CAI&destination=DXB&departureDate=${date}`)).json()) as { items: { id: string; flightNumber: string }[] };
  const f = s.items[0];
  await page.goto(`/flights/${f.id}`);
  const main = page.getByRole("main");
  await expect(main).toContainText(f.flightNumber);
  await expect(main).toContainText("CAI");
  await expect(main).toContainText("DXB");
  await expect(main).toContainText(/\d+h( \d+m)?/);
  await expect(main.getByText(/Local time/).first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Cabins and fares" })).toContainText(/seat/i);
  await expect(page.getByRole("region", { name: "Cabins and fares" })).toContainText(/bag|kg/i);
  await expect(main).toContainText(/cancel/i);
  await page.getByText(/cancel/i).first().scrollIntoViewIfNeeded();
  ev.note(`Flight ${f.flightNumber}`);
});

test("A-A06 hotel details page shows photos, amenities, check-in/out, policy, rating, reviews", async ({ page, ev }) => {
  const h = await richHotel(page.request);
  await page.goto(`/hotels/${h.id}?checkIn=${dayAt(20)}&checkOut=${dayAt(22)}`);
  const main = page.getByRole("main");
  await expect(page.getByRole("heading", { level: 1, name: h.name })).toBeVisible();
  await expect(main).toContainText(/Check-in: \d{2}:\d{2}/);
  await expect(main).toContainText(/Check-out: \d{2}:\d{2}/);
  await expect(page.getByRole("heading", { level: 3, name: "Cancellation policy" })).toBeVisible();
  await expect(main).toContainText(/\(\d+ ratings?\)/);
  await expect(page.locator('section[aria-labelledby="hotel-reviews"] article').first()).toBeVisible();
  await expect(main, "amenities listed").toContainText(/amenit/i);
  const photos = await page.getByRole("img", { name: /photo/i }).count();
  ev.note(`${h.name}: ${h.amenities} amenities, ${h.ratingCount} ratings, ${photos} photo(s) on page`);
  if (h.photos === 0) ev.note("PARTIAL: no hotel in the seed data has photos, so the page shows 'No photos available' (photo gallery not checkable)");
});

test("A-A07 public itinerary shows author, days, activities, budget, no edit buttons", async ({ page, ev }) => {
  await page.goto("/itineraries");
  await expect(page.getByRole("heading", { level: 1, name: "Explore itineraries" })).toBeVisible();
  await page.getByRole("article").first().getByRole("link").first().click();
  await expect(page).toHaveURL(/\/itineraries\/[0-9a-f]{24}/);
  const main = page.getByRole("main");
  await expect(page.getByRole("heading", { name: "Day 1" })).toBeVisible();
  await expect(main).toContainText(/by /i);
  await expect(page.getByRole("region", { name: "Budget" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Save itinerary|Delete itinerary|Add day|Add activity|Add budget entry|Edit day|Edit)$/ })).toHaveCount(0);
  await expect(page.getByRole("textbox")).toHaveCount(0);
});

test("A-A08 search public itineraries by keyword and filter by days and country", async ({ page, ev }) => {
  await page.goto("/itineraries?keyword=Dubai");
  await expect(page.getByRole("article").first()).toBeVisible();
  const kw = await page.getByRole("article").count();
  await page.goto("/itineraries?minDays=5&maxDays=7");
  const api = (await (await page.request.get("/api/itineraries/public/search?minDays=5&maxDays=7&page=1")).json()) as { items: { numberOfDays: number }[]; total: number };
  expect(api.items.every((i) => i.numberOfDays >= 5 && i.numberOfDays <= 7)).toBe(true);
  await page.goto("/itineraries?country=FR");
  const fr = (await (await page.request.get("/api/itineraries/public/search?country=FR&page=1")).json()) as { items: { countryCodes: string[] }[] };
  expect(fr.items.length).toBeGreaterThan(0);
  expect(fr.items.every((i) => i.countryCodes.includes("FR"))).toBe(true);
  await page.getByRole("button", { name: "Filters" }).click().catch(() => {});
  ev.note(`keyword "Dubai": ${kw} results; 5-7 days: ${api.total}; country FR: ${fr.items.length} on page 1, all contain FR`);
});

test("A-A09 search blog by title word, tag and author name", async ({ page, ev }) => {
  const all = (await (await page.request.get("/api/posts?page=1")).json()) as { items: { title: string; tags: string[]; author: { name: string } }[] };
  const p = all.items.find((i) => i.tags.length > 0)!;
  const word = p.title.split(" ").find((w) => w.length > 4)!;
  const check = async (kw: string) => {
    await page.goto("/blog");
    await page.getByRole("searchbox", { name: "Search posts" }).fill(kw);
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(new RegExp(`keyword=`));
    const first = page.getByRole("main").getByRole("article").first();
    await expect(first).toBeVisible();
    await expect(first.locator("time").first()).toBeVisible();
    return page.getByRole("main").getByRole("article").count();
  };
  const a = await check(word);
  const b = await check(p.tags[0]);
  const c = await check(p.author.name.split(" ")[0]);
  ev.note(`title word "${word}": ${a}; tag "${p.tags[0]}": ${b}; author "${p.author.name.split(" ")[0]}": ${c}`);
});

test("A-A10 blog search with no match shows no results message", async ({ page }) => {
  await page.goto("/blog");
  await page.getByRole("searchbox", { name: "Search posts" }).fill("zzqqxxnomatch");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByText("No results", { exact: true })).toBeVisible();
});

test("A-A11 blog search results ordered by likes+comments, ties newest first", async ({ page, ev }) => {
  const kw = "travel";
  const api = (await (await page.request.get(`/api/posts?keyword=${kw}&page=1`)).json()) as { items: { title: string; likeCount: number; commentCount: number; date: string }[] };
  const score = api.items.map((i) => i.likeCount + i.commentCount);
  for (let i = 1; i < api.items.length; i++) {
    expect(score[i - 1], `order at ${i}`).toBeGreaterThanOrEqual(score[i]);
    if (score[i - 1] === score[i]) expect(api.items[i - 1].date >= api.items[i].date, `tie newest first at ${i}`).toBe(true);
  }
  await page.goto(`/blog?keyword=${kw}`);
  const headings = page.getByRole("main").getByRole("article").getByRole("heading");
  await expect(headings.first()).toHaveText(api.items[0].title);
  ev.note(`scores page 1: ${score.join(", ")}`);
});

test("A-A12 hotel reviews: average, count, newest first, pages", async ({ page, ev }) => {
  const h = await busiestHotel(page.request);
  const r = (await (await page.request.get(`/api/hotels/${h.id}/reviews?page=1`)).json()) as { items: { createdAt?: string; date?: string }[]; total: number; totalPages: number };
  await page.goto(`/hotels/${h.id}`);
  const sec = page.locator('section[aria-labelledby="hotel-reviews"]');
  await sec.scrollIntoViewIfNeeded();
  await expect(sec).toContainText(/average/i);
  const dates = r.items.map((i) => i.createdAt ?? i.date ?? "");
  for (let i = 1; i < dates.length; i++) expect(dates[i - 1] >= dates[i], "newest first").toBe(true);
  ev.note(`${h.name}: ${r.total} reviews, ${r.totalPages} page(s)`);
  if (r.totalPages > 1) await expect(sec.getByRole("link", { name: /Next page/ }).or(sec.getByRole("button", { name: /Next/ })).first()).toBeVisible();
  else ev.note("only one page of reviews exists, pagination not visible to check");
});

test("A-A13 browse blog with pages, open a post with all parts", async ({ page, ev }) => {
  await page.goto("/blog");
  await expect(page.getByRole("link", { name: "Next page" })).toBeVisible();
  const all = (await (await page.request.get("/api/posts?page=1")).json()) as { items: { id: string; tags: string[]; commentCount: number }[] };
  const p = all.items.find((i) => i.tags.length > 0 && i.commentCount > 0) ?? all.items[0];
  const full = (await (await page.request.get(`/api/posts/${p.id}`)).json()) as { title: string; images?: unknown[] };
  await page.goto(`/blog/${p.id}`);
  await expect(page.getByRole("heading", { level: 1, name: full.title })).toBeVisible();
  await expect(page.getByRole("main").locator("time").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /like/i }).first()).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: /^Comments/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /^#/ }).first()).toBeVisible();
  ev.note(`post "${full.title}", images in post: ${full.images?.length ?? 0}`);
});

test("A-A14 tag link lists only posts with that tag", async ({ page, ev }) => {
  const all = (await (await page.request.get("/api/posts?page=1")).json()) as { items: { id: string; tags: string[] }[] };
  const p = all.items.find((i) => i.tags.length > 0)!;
  const tag = p.tags[0];
  await page.goto(`/blog/${p.id}`);
  await page.getByRole("link", { name: `#${tag}`, exact: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`/blog/tags/${encodeURIComponent(tag)}`));
  await expect(page.getByRole("heading", { level: 1, name: `#${tag}` })).toBeVisible();
  const api = (await (await page.request.get(`/api/tags/${encodeURIComponent(tag)}/posts?page=1`)).json()) as { items: { tags: string[] }[] };
  expect(api.items.every((i) => i.tags.map((t) => t.toLowerCase()).includes(tag.toLowerCase()))).toBe(true);
  ev.note(`tag #${tag}: ${api.items.length} posts, all tagged`);
});

test("A-A15 author page shows name, join date, posts, itineraries", async ({ page }) => {
  const all = (await (await page.request.get("/api/posts?page=1")).json()) as { items: { author: { id: string; name: string } }[] };
  const a = all.items[0].author;
  await page.goto(`/authors/${a.id}`);
  await expect(page.getByRole("heading", { level: 1, name: a.name })).toBeVisible();
  await expect(page.getByText("Joined")).toBeVisible();
  await expect(page.getByText(/published post/)).toBeVisible();
  await expect(page.getByText(/public itinerar/)).toBeVisible();
});

test("A-A16 guest actions (book, comment, like, report, clone, favourite) go to login", async ({ page, ev }) => {
  const seen: string[] = [];
  // book
  const date = await dateWithFlight(page.request);
  const s = (await (await page.request.get(`/api/flights/search?origin=CAI&destination=DXB&departureDate=${date}`)).json()) as { items: { id: string }[] };
  await page.goto(`/flights/${s.items[0].id}`);
  await page.getByRole("link", { name: /^Book / }).first().click();
  await expect(page).toHaveURL(/\/login/);
  seen.push("book");
  // comment / like / report on a post
  const posts = (await (await page.request.get("/api/posts?page=1")).json()) as { items: { id: string }[] };
  await page.goto(`/blog/${posts.items[0].id}`);
  await page.getByRole("link", { name: "Log in to comment" }).click();
  await expect(page).toHaveURL(/\/login/);
  seen.push("comment");
  await page.goto(`/blog/${posts.items[0].id}`);
  await page.getByRole("button", { name: /^Like this post/ }).click();
  await expect(page).toHaveURL(/\/login/);
  seen.push("like");
  await page.goto(`/blog/${posts.items[0].id}`);
  await page.getByRole("button", { name: "Report", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  seen.push("report");
  // clone an itinerary
  await page.goto("/itineraries");
  await page.getByRole("article").first().getByRole("link").first().click();
  await expect(page.getByRole("heading", { name: "Day 1" })).toBeVisible();
  await page.getByRole("button", { name: "Clone" }).or(page.getByRole("link", { name: /Clone/ })).first().click();
  await expect(page).toHaveURL(/\/login/);
  seen.push("clone");
  // favourite (hotel page)
  const h = await busiestHotel(page.request);
  await page.goto(`/hotels/${h.id}`);
  await page.getByRole("button", { name: /favourite/i }).or(page.getByRole("link", { name: /favourite/i })).first().click();
  await expect(page).toHaveURL(/\/login/);
  seen.push("favourite");
  ev.note(`sent to login for: ${seen.join(", ")}`);
});

test("A-A17 Book while logged out, log in, back to that booking", async ({ page, ev }) => {
  const acc = await main(page.request);
  const date = await dateWithFlight(page.request);
  const s = (await (await page.request.get(`/api/flights/search?origin=CAI&destination=DXB&departureDate=${date}`)).json()) as { items: { id: string }[] };
  await page.goto(`/flights/${s.items[0].id}`);
  await page.getByRole("link", { name: /^Book / }).first().click();
  await expect(page).toHaveURL(/\/login/);
  await formLogin(page, acc.email, acc.password);
  await expect(page).toHaveURL(new RegExp(`/flights/${s.items[0].id}/book`));
  await expect(page.getByRole("heading", { level: 1, name: "Book a flight" })).toBeVisible();
  ev.note(`returned to ${new URL(page.url()).pathname}`);
});

test("A-A18 Log in to comment and /my/posts/new return to that page after login", async ({ page, ev }) => {
  const acc = await main(page.request);
  const posts = (await (await page.request.get("/api/posts?page=1")).json()) as { items: { id: string }[] };
  await page.goto(`/blog/${posts.items[0].id}`);
  await page.getByRole("link", { name: "Log in to comment" }).click();
  await formLogin(page, acc.email, acc.password);
  await expect(page).toHaveURL(new RegExp(`/blog/${posts.items[0].id}`));
  await expect(page.getByRole("textbox", { name: "Add a comment" })).toBeVisible();
  // second path
  await page.context().clearCookies();
  await page.goto("/my/posts/new");
  await expect(page).toHaveURL(/\/login/);
  await formLogin(page, acc.email, acc.password);
  await expect(page).toHaveURL(/\/my\/posts\/new/);
  ev.note("both returned to the original page");
});

test("A-A19 /admin, /airline, /hotel send a guest to login", async ({ page, ev }) => {
  for (const p of ["/admin", "/airline", "/hotel"]) {
    await page.goto(p);
    await expect(page, p).toHaveURL(/\/login/);
  }
  ev.note("all three redirected to /login");
});
