// Helpers for the Phase 7 cross-cutting specs (p7-cross-cutting-*.spec.ts): the role logins, the list of every page route
// with who may open it (01d §4 role table, ACC-11, GEN-13) and the ids that dynamic routes need (read through the
// Swagger-documented GET endpoints, nothing is created). Demo accounts: npm run seed:demo, the admin: npm run seed.
import { expect, type APIRequestContext, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { demoFlight } from "./bookings";
import { loginAsAdmin, loginAsDemo } from "./login";
import { adminApi, day, demoApi, guestApi } from "./p7-hotels";

export type Playwright = PlaywrightWorkerArgs["playwright"];
export type Role = "guest" | "user" | "airline" | "hotel" | "admin";
export const ROLES: Role[] = ["guest", "user", "airline", "hotel", "admin"];

export const EMAIL: Record<Exclude<Role, "guest" | "admin">, string> = {
  user: "demo.user@yallaway.local",
  airline: "demo.airline@yallaway.local",
  hotel: "demo.hotel.cairo@yallaway.local",
};

/** The role a session cookie is for, set on the page's browser context (guest = no login). */
export async function loginAs(page: Page, role: Role): Promise<void> {
  if (role === "guest") return;
  if (role === "admin") return loginAsAdmin(page);
  return loginAsDemo(page, EMAIL[role]);
}

/** An API client logged in as the role (or without cookies for the guest). */
export async function apiAs(pw: Playwright, baseURL: string, role: Role): Promise<APIRequestContext> {
  if (role === "guest") return guestApi(pw, baseURL);
  if (role === "admin") return adminApi(pw, baseURL);
  return demoApi(pw, baseURL, EMAIL[role]);
}

export type Ids = {
  flightId: string | null;
  hotelId: string | null;
  hotelRoomId: string | null;
  postId: string | null;
  authorId: string | null;
  publicItineraryId: string | null;
  myItineraryId: string | null;
  myPostId: string | null;
  flightBookingId: string | null;
  hotelBookingId: string | null;
  airlineFlightId: string | null;
  roomId: string | null;
};

async function firstId(request: APIRequestContext, url: string): Promise<string | null> {
  const res = await request.get(url);
  if (!res.ok()) return null;
  const items = ((await res.json()) as { items?: { id: string }[] }).items ?? [];
  return items[0]?.id ?? null;
}

let memo: Promise<Ids> | undefined;
/** Ids of existing demo records for the dynamic routes (null when the demo data has none: the route is then skipped). */
export function sampleIds(pw: Playwright, baseURL: string): Promise<Ids> {
  memo ??= (async () => {
    const guest = await guestApi(pw, baseURL);
    const user = await demoApi(pw, baseURL, EMAIL.user);
    const airline = await demoApi(pw, baseURL, EMAIL.airline);
    const hotel = await demoApi(pw, baseURL, EMAIL.hotel);
    try {
      const posts = (await (await guest.get("/api/posts?page=1")).json()) as { items: { id: string; author: { id: string } }[] };
      const airlineMe = (await (await airline.get("/api/auth/me")).json()) as { airlineId?: string };
      const hotelMe = (await (await hotel.get("/api/auth/me")).json()) as { hotelId?: string };
      let flightId: string | null = null;
      try {
        flightId = (await demoFlight(guest)).id;
      } catch {
        flightId = null;
      }
      const hotelId = await firstId(guest, `/api/hotels/search?city=cairo&checkIn=${day(10)}&checkOut=${day(12)}&guests=1`);
      return {
        flightId,
        hotelId,
        hotelRoomId: hotelId ? await firstId(guest, `/api/hotels/${hotelId}/rooms/available?checkIn=${day(10)}&checkOut=${day(12)}&page=1`) : null,
        postId: posts.items[0]?.id ?? null,
        authorId: posts.items[0]?.author.id ?? null,
        publicItineraryId: await firstId(guest, "/api/itineraries/public/search"),
        myItineraryId: await firstId(user, "/api/itineraries"),
        myPostId: await firstId(user, "/api/posts/mine?page=1"),
        flightBookingId: await firstId(user, "/api/flight-bookings"),
        hotelBookingId: await firstId(user, "/api/hotel-bookings"),
        airlineFlightId: airlineMe.airlineId ? await firstId(airline, `/api/airlines/${airlineMe.airlineId}/flights?page=1`) : null,
        roomId: hotelMe.hotelId ? await firstId(hotel, `/api/hotels/${hotelMe.hotelId}/rooms?page=1`) : null,
      };
    } finally {
      await Promise.all([guest.dispose(), user.dispose(), airline.dispose(), hotel.dispose()]);
    }
  })();
  return memo;
}

/**
 * Who may open a page (01d §4 role table, ACC-11, GEN-13):
 * - missing: a page that does not exist: 404 for everybody (GEN-16 friendly not-found page);
 * - public: everybody (guest included);
 * - login: every logged-in role (profile, password, notifications: ACC-05, ACC-06; a guest is sent to log in);
 * - user: only the Registered User (books, itineraries, posts, favourites: 01d §4 "yes" only in that column, BON-02);
 * - user-soft: a Registered User page whose wrong-role outcome the sources do not state (/home): recorded, not asserted;
 * - airline / hotel / admin: only that role.
 */
export type Access = "missing" | "public" | "login" | "user" | "user-soft" | "airline" | "hotel" | "admin";
export type RouteDef = { path: string | ((ids: Ids) => string | null); access: Access };

export const ROUTES: RouteDef[] = [
  { path: "/", access: "public" },
  { path: "/flights", access: "public" },
  { path: (i) => i.flightId && `/flights/${i.flightId}`, access: "public" },
  { path: "/hotels", access: "public" },
  { path: (i) => i.hotelId && `/hotels/${i.hotelId}`, access: "public" },
  { path: "/itineraries", access: "public" },
  { path: (i) => i.publicItineraryId && `/itineraries/${i.publicItineraryId}`, access: "public" },
  { path: "/blog", access: "public" },
  { path: (i) => i.postId && `/blog/${i.postId}`, access: "public" },
  { path: "/blog/tags/travel", access: "public" },
  { path: (i) => i.authorId && `/authors/${i.authorId}`, access: "public" },
  { path: "/forgot-password", access: "public" },
  { path: "/reset-password?token=x", access: "public" },
  { path: "/verify-email?token=x", access: "public" },
  { path: "/terms", access: "public" },
  { path: "/forbidden", access: "public" },
  { path: "/no-such-page-xc", access: "missing" },
  { path: "/account", access: "login" },
  { path: "/account/password", access: "login" },
  { path: "/notifications", access: "login" },
  { path: "/home", access: "user-soft" },
  { path: "/bookings", access: "user" },
  { path: (i) => i.flightBookingId && `/bookings/flights/${i.flightBookingId}`, access: "user" },
  { path: (i) => i.hotelBookingId && `/bookings/hotels/${i.hotelBookingId}`, access: "user" },
  { path: (i) => i.hotelBookingId && `/checkout/hotel/${i.hotelBookingId}`, access: "user" },
  { path: (i) => i.hotelBookingId && `/checkout/hotel/${i.hotelBookingId}/done`, access: "user" },
  { path: "/favourites", access: "user" },
  { path: (i) => i.flightId && `/flights/${i.flightId}/book?cabinClass=economy&adults=1`, access: "user" },
  { path: (i) => i.hotelId && i.hotelRoomId && `/hotels/${i.hotelId}/book?checkIn=${day(10)}&checkOut=${day(12)}&roomIds=${i.hotelRoomId}&guests=1`, access: "user" },
  { path: "/my/itineraries", access: "user" },
  { path: "/my/itineraries/new", access: "user" },
  { path: (i) => i.myItineraryId && `/my/itineraries/${i.myItineraryId}`, access: "user" },
  { path: "/my/posts", access: "user" },
  { path: "/my/posts/new", access: "user" },
  { path: (i) => i.myPostId && `/my/posts/${i.myPostId}/edit`, access: "user" },
  { path: "/airline", access: "airline" },
  { path: "/airline/flights", access: "airline" },
  { path: "/airline/flights/new", access: "airline" },
  { path: (i) => i.airlineFlightId && `/airline/flights/${i.airlineFlightId}`, access: "airline" },
  { path: (i) => i.airlineFlightId && `/airline/flights/${i.airlineFlightId}/bookings`, access: "airline" },
  { path: "/airline/profile", access: "airline" },
  { path: "/airline/baggage-policy", access: "airline" },
  { path: "/airline/cancellation-policy", access: "airline" },
  { path: "/hotel", access: "hotel" },
  { path: "/hotel/profile", access: "hotel" },
  { path: "/hotel/rooms", access: "hotel" },
  { path: (i) => i.roomId && `/hotel/rooms/${i.roomId}`, access: "hotel" },
  { path: "/hotel/availability", access: "hotel" },
  { path: "/hotel/policies", access: "hotel" },
  { path: "/hotel/reservations", access: "hotel" },
  { path: "/hotel/reviews", access: "hotel" },
  { path: "/admin", access: "admin" },
  { path: "/admin/accounts", access: "admin" },
  { path: "/admin/moderators/new", access: "admin" },
  { path: "/admin/providers", access: "admin" },
  { path: "/admin/bookings", access: "admin" },
  { path: "/admin/reports", access: "admin" },
  { path: "/admin/audit-log", access: "admin" },
  { path: "/admin/analytics", access: "admin" },
];

export type Outcome = "OPEN" | "LOGIN" | "FORBIDDEN" | "404";

/** What the sources require for this role on this page; null = not stated (recorded only). */
export function expected(role: Role, access: Access): Outcome | null {
  if (access === "missing") return "404";
  if (access === "public") return "OPEN";
  if (role === "guest") return "LOGIN";
  if (access === "login") return "OPEN";
  if (access === "user-soft") return role === "user" ? "OPEN" : null;
  const owner: Record<string, Role> = { user: "user", airline: "airline", hotel: "hotel", admin: "admin" };
  return owner[access] === role ? "OPEN" : "FORBIDDEN";
}

/**
 * Opens a path and classifies the answer once the page has settled: a protected page may send the browser on after the first
 * answer (the guest through /resume-session to /login, the wrong role to /forbidden, some pages by a client-side redirect).
 */
export async function visit(page: Page, path: string, want?: Outcome | null): Promise<{ outcome: Outcome; status: number; finalPath: string }> {
  const response = await page.goto(path, { waitUntil: "load" });
  const status = response?.status() ?? 0;
  // networkidle never settles on pages that keep polling, so wait for the redirect itself: a guest goes through /resume-session
  // (one refresh, resume-session.tsx) to /login, a wrong role to /forbidden, some pages only after a client-side check.
  if (want === "LOGIN" || want === "FORBIDDEN") {
    const target = want === "LOGIN" ? "/login" : "/forbidden";
    await page.waitForURL((u) => u.pathname === target, { timeout: 20_000 }).catch(() => undefined); // not reached = classified below
  } else if (new URL(page.url()).pathname === "/resume-session") {
    await page.waitForURL((u) => u.pathname !== "/resume-session", { timeout: 20_000 });
  }
  const url = new URL(page.url());
  const finalPath = url.pathname + url.search;
  if (url.pathname === "/login") return { outcome: "LOGIN", status, finalPath };
  if (url.pathname === "/forbidden" && !path.startsWith("/forbidden")) return { outcome: "FORBIDDEN", status, finalPath };
  return { outcome: status === 404 ? "404" : "OPEN", status, finalPath };
}

/** Collects what goes wrong while a page loads: uncaught page errors and 5xx answers (GEN-16: no broken page). */
export function watchProblems(page: Page): { problems: string[] } {
  const seen = { problems: [] as string[] };
  page.on("pageerror", (error) => seen.problems.push(`pageerror: ${error.message.slice(0, 160)}`));
  page.on("response", (response) => {
    if (response.status() >= 500) seen.problems.push(`${response.status()} ${response.request().method()} ${response.url().slice(0, 120)}`);
  });
  return seen;
}

/** Expects every element marked aria-invalid to have a visible linked message (GEN-02 field-level validation). */
export async function expectFieldErrors(page: Page, atLeast: number): Promise<string[]> {
  const invalid = page.locator('main [aria-invalid="true"]');
  await expect(invalid.first()).toBeVisible();
  const count = await invalid.count();
  expect(count, "fields with an error").toBe(atLeast);
  const messages: string[] = [];
  for (let n = 0; n < count; n++) {
    const field = invalid.nth(n);
    const describedBy = ((await field.getAttribute("aria-describedby")) ?? "").split(" ")[0];
    expect(describedBy, `aria-describedby of invalid field ${n + 1}`).toMatch(/^field-.+-error$/);
    const message = page.locator(`[id="${describedBy}"]`);
    await expect(message).toBeVisible();
    messages.push(((await message.textContent()) ?? "").trim());
  }
  return messages;
}
