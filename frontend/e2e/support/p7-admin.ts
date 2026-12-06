// Helpers for the Phase 7 admin e2e specs (p7-admin-*.spec.ts). Every mutating test creates its own data through the
// Swagger-documented endpoints: new accounts (audit.<tag>.<timestamp>@example.test), own hotels and airlines (no
// moderator until the test creates one), own posts, comments and itineraries, own reports. Passwords are generated
// per run (never stored, never the demo or admin password).
import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type PlaywrightWorkerArgs } from "@playwright/test";
import { guestApi } from "./p7-hotels";

type Playwright = PlaywrightWorkerArgs["playwright"];

export const stamp = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`;
/** A password that meets the rule of ACC-01 (8+ characters, a letter and a digit). */
export const tempPassword = () => `Aa1${randomUUID().replace(/-/g, "").slice(0, 12)}`;
export const baseOf = (baseURL: string | undefined) => baseURL ?? "http://localhost:3001";
export const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export type AdminAccount = { id: string; name: string; email: string; role: string; status: string; registrationDate: string };
export type Paged<T> = { items: T[]; page: number; pageSize: number; total: number; totalPages: number };

/** GET /api/admin/accounts (ACC-14) with the given query. */
export async function accountsApi(admin: APIRequestContext, query: Record<string, string | number>): Promise<Paged<AdminAccount>> {
  const params = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]));
  const res = await admin.get(`/api/admin/accounts?${params}`);
  expect(res.status(), `GET /api/admin/accounts?${params}`).toBe(200);
  return (await res.json()) as Paged<AdminAccount>;
}

export async function accountByEmail(admin: APIRequestContext, email: string): Promise<AdminAccount> {
  const found = (await accountsApi(admin, { search: email })).items.find((a) => a.email === email.toLowerCase());
  expect(found, `account ${email} in GET /api/admin/accounts`).toBeDefined();
  return found!;
}

export type NewUser = { id: string; name: string; email: string; password: string; api: APIRequestContext };

/** A new Registered User (ACC-01) with its own logged-in API context. `name` defaults to "Audit <tag>". */
export async function newUser(pw: Playwright, baseURL: string, tag: string, name = `Audit ${tag}`, login = true): Promise<NewUser> {
  const email = `audit.${tag}.${stamp()}@example.test`;
  const password = tempPassword();
  const api = await guestApi(pw, baseURL);
  const reg = await api.post("/api/auth/register", { data: { name, email, password, acceptTerms: true } });
  expect(reg.status(), `register ${email}`).toBe(201);
  const { id } = (await reg.json()) as { id: string };
  if (login) expect((await api.post("/api/auth/login", { data: { email, password } })).status(), `login ${email}`).toBe(200);
  return { id, name, email, password, api };
}

export async function bareHotel(admin: APIRequestContext, tag: string): Promise<{ id: string; name: string }> {
  const name = `P7 AD ${tag} ${stamp()}`;
  const made = await admin.post("/api/hotels", {
    multipart: { name, address: "1 Audit Street", cityId: "frankfurt", countryCode: "DE", description: "Phase 7 admin audit hotel.", starRating: "3" },
  });
  expect(made.status(), "create hotel").toBe(201);
  return { id: ((await made.json()) as { id: string }).id, name };
}

const CODE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
export async function bareAirline(admin: APIRequestContext, tag: string): Promise<{ id: string; name: string; code: string }> {
  const name = `P7 AD ${tag} ${stamp()}`;
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = Array.from({ length: 3 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join("");
    const made = await admin.post("/api/airlines", { multipart: { name, code } });
    if (made.status() === 409) continue;
    expect(made.status(), "create airline").toBe(201);
    return { id: ((await made.json()) as { id: string }).id, name, code };
  }
  throw new Error("no free airline code after 20 tries");
}

export type Moderator = { id: string; name: string; email: string; password: string };

/** POST /api/admin/moderators (ACC-13) for an existing provider; the moderator has NOT logged in yet. */
export async function newModerator(admin: APIRequestContext, role: "airline_moderator" | "hotel_moderator", providerId: string, tag: string): Promise<Moderator> {
  const email = `audit.${tag}.${stamp()}@example.test`;
  const password = tempPassword();
  const name = `Audit mod ${tag}`;
  const created = await admin.post("/api/admin/moderators", { data: { name, email, role, providerId, temporaryPassword: password } });
  expect(created.status(), `create moderator ${email}`).toBe(201);
  return { id: (await accountByEmail(admin, email)).id, name, email, password };
}

export async function deactivateProvider(admin: APIRequestContext, type: "airline" | "hotel", id: string): Promise<void> {
  await admin.patch(`/api/admin/providers/${type}/${id}/deactivate`, { data: { reason: "Phase 7 audit cleanup" } });
}

export type AuditItem = { id: string; admin: { id: string; name: string; email: string }; action: string; targetType: string; targetId: string; createdAt: string };

/** The audit entry (GEN-07) of `action` on `targetId`, with the page it is on in GET /api/admin/audit-logs?action=<action>. */
export async function findAudit(admin: APIRequestContext, action: string, targetId: string): Promise<{ item: AuditItem; page: number } | undefined> {
  for (let page = 1; page <= 50; page++) {
    const res = await admin.get(`/api/admin/audit-logs?action=${action}&page=${page}`);
    expect(res.status(), "GET /api/admin/audit-logs").toBe(200);
    const body = (await res.json()) as Paged<AuditItem>;
    const item = body.items.find((i) => i.targetId === targetId);
    if (item) return { item, page };
    if (page >= body.totalPages) return undefined;
  }
  return undefined;
}

export type ReportItem = { id: string; contentType: string; contentId: string; contentPreview: string; status: string; reason: string };

/** The report on `contentId` with `status` (GET /api/admin/reports, GEN-10), scanning every page. */
export async function findReport(admin: APIRequestContext, status: string, contentId: string): Promise<ReportItem | undefined> {
  for (let page = 1; page <= 50; page++) {
    const res = await admin.get(`/api/admin/reports?status=${status}&page=${page}`);
    expect(res.status(), "GET /api/admin/reports").toBe(200);
    const body = (await res.json()) as Paged<ReportItem>;
    const item = body.items.find((r) => r.contentId === contentId);
    if (item) return item;
    if (page >= body.totalPages) return undefined;
  }
  return undefined;
}

export async function newPost(api: APIRequestContext, title: string): Promise<string> {
  const res = await api.post("/api/posts", { data: { title, body: "Phase 7 admin audit post.", status: "published", tags: [] } });
  expect(res.status(), "create post").toBe(201);
  return ((await res.json()) as { id: string }).id;
}

export async function newComment(api: APIRequestContext, postId: string, text: string): Promise<string> {
  const res = await api.post(`/api/posts/${postId}/comments`, { data: { text } });
  expect(res.status(), "create comment").toBe(201);
  // POST /api/posts/:id/comments answers 201 with an empty body: read the id from the post detail
  const detail = await api.get(`/api/posts/${postId}`);
  expect(detail.status(), "GET /api/posts/:id").toBe(200);
  const found = ((await detail.json()) as { comments: { id: string; text: string }[] }).comments.find((c) => c.text === text);
  expect(found, `the comment "${text}" is on the post`).toBeDefined(); // tdd-allow: a lookup result is an object whose id is generated by the server; the id is returned right after
  return found!.id;
}

/** A PUBLIC itinerary (only public ones can be reported or moderated, GEN-09). */
export async function newPublicItinerary(api: APIRequestContext, title: string): Promise<string> {
  const res = await api.post("/api/itineraries", { data: { title, countryCodes: ["EG"], startDate: "2027-06-01" } });
  expect(res.status(), "create itinerary").toBe(201);
  const { id } = (await res.json()) as { id: string };
  const pub = await api.patch(`/api/itineraries/${id}`, { data: { visibility: "public" } });
  expect(pub.status(), "make itinerary public").toBe(200);
  return id;
}

export async function reportContent(reporter: APIRequestContext, contentType: "post" | "comment" | "review" | "itinerary", contentId: string, reason: string): Promise<void> {
  const res = await reporter.post("/api/reports", { data: { contentType, contentId, reason } });
  expect(res.status(), `report ${contentType}`).toBe(201);
}

/** Status of GET `path` for a visitor without cookies (read "is it hidden?" as a guest: admins see hidden content, GEN-10). */
export async function guestStatus(pw: Playwright, baseURL: string, path: string): Promise<number> {
  const guest = await guestApi(pw, baseURL);
  try {
    return (await guest.get(path)).status();
  } finally {
    await guest.dispose();
  }
}

/** Notifications of the logged-in user (all pages) whose title or message contains `text`. */
export async function notificationsWith(api: APIRequestContext, text: string): Promise<{ title: string; message: string }[]> {
  const found: { title: string; message: string }[] = [];
  for (let page = 1; page <= 20; page++) {
    const res = await api.get(`/api/notifications?page=${page}`);
    expect(res.status(), "GET /api/notifications").toBe(200);
    const body = (await res.json()) as Paged<{ title: string; message: string }>;
    found.push(...body.items.filter((n) => n.title.includes(text) || n.message.includes(text)));
    if (page >= body.totalPages) break;
  }
  return found;
}
