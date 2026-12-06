// Helpers for the Phase 7 blog specs (p7-blog-*.spec.ts). Every mutating test makes its own throwaway users
// (audit.<scenario>.<ts>@example.test, through POST /api/auth/register) and its own posts, and deletes the posts at the end.
import { expect, test, type APIRequestContext, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { registerAccount, loginApi, type Account } from "./p7-shell-auth";

type Playwright = PlaywrightWorkerArgs["playwright"];

export const SKIP_MOBILE = "changes shared data (own audit accounts and posts): desktop project only";

/** Brief rule (07-agent-brief, Phase 6 lessons): a test that changes shared data runs in the desktop project only. */
export function desktopOnly(): void {
  const info = test.info();
  if (info.project.name === "mobile") info.skip(true, SKIP_MOBILE);
}

export type Created = { id: string; title: string };

/** A registered user with its own cookie jar (an API context), so several users can act in one test. */
export type Actor = Account & { api: APIRequestContext };

export async function newActor(pw: Playwright, baseURL: string, tag: string): Promise<Actor> {
  const api = await pw.request.newContext({ baseURL });
  const acc = await registerAccount(api, tag);
  expect(await loginApi(api, acc.email, acc.password), `login ${acc.email}`).toBe(200);
  return { ...acc, api };
}

/** A logged-out API context (a guest). */
export async function guest(pw: Playwright, baseURL: string): Promise<APIRequestContext> {
  return pw.request.newContext({ baseURL });
}

/** Logs the page's browser in as `actor` (cookies in the page's context, like a real login). */
export async function loginPageAs(page: Page, actor: Account): Promise<void> {
  expect(await loginApi(page.request, actor.email, actor.password), `page login ${actor.email}`).toBe(200);
}

/** POST /api/posts (BLG-01) as `api`'s user; the title carries a unique token so a keyword search finds only it. */
export async function createPost(
  api: APIRequestContext,
  data: { title: string; body?: string; status?: "draft" | "published"; tags?: string[] },
): Promise<Created> {
  const res = await api.post("/api/posts", { data: { body: "Body written by a Phase 7 audit test.", status: "published", tags: [], ...data } });
  expect(res.status(), `create post ${data.title}`).toBe(201);
  return { id: ((await res.json()) as { id: string }).id, title: data.title };
}

export async function deletePost(api: APIRequestContext, id: string): Promise<void> {
  await api.delete(`/api/posts/${id}`);
}

/** A one-word unique token (letters and digits only) for titles, tags and keywords. */
export const token = (prefix: string) => `${prefix}x${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;

export type PostJson = {
  id: string;
  title: string;
  body: string;
  status: string;
  hidden: boolean;
  tags: string[];
  images: { id: string; url: string }[];
  likeCount: number;
  likedByMe?: boolean;
  commentCount: number;
  itineraryId: string | null;
  author: { id: string; name: string };
  comments: { id: string; text: string; author: { id: string; name: string }; hidden: boolean }[];
};

export async function getPost(api: APIRequestContext, id: string, commentsPage = 1): Promise<PostJson> {
  const res = await api.get(`/api/posts/${id}?commentsPage=${commentsPage}`);
  expect(res.status(), `GET /api/posts/${id}`).toBe(200);
  return (await res.json()) as PostJson;
}

/** All comments of a post, oldest first (GET /api/posts/{id} pages of 10). */
export async function allComments(api: APIRequestContext, id: string): Promise<PostJson["comments"]> {
  const out: PostJson["comments"] = [];
  for (let page = 1; page <= 30; page++) {
    const { comments, commentCount } = await getPost(api, id, page);
    out.push(...comments);
    if (comments.length === 0 || out.length >= commentCount) break;
  }
  return out;
}

/** POST /api/posts/{id}/comments answers 201 without a body: the id is found by reading the comments back. */
export async function addComment(api: APIRequestContext, postId: string, text: string): Promise<string> {
  const res = await api.post(`/api/posts/${postId}/comments`, { data: { text } });
  expect(res.status(), "add comment").toBe(201);
  const found = (await allComments(api, postId)).find((c) => c.text === text);
  expect(found, "the new comment is listed").toBeDefined();
  return found!.id;
}

/** The open reports of one content type, newest first (GET /api/admin/reports as admin). */
export async function openReports(admin: APIRequestContext, contentType: string): Promise<{ id: string; contentId: string; reason: string; reporter: { id: string } }[]> {
  const res = await admin.get(`/api/admin/reports?contentType=${contentType}&page=1`);
  expect(res.status(), "GET /api/admin/reports").toBe(200);
  return ((await res.json()) as { items: { id: string; contentId: string; reason: string; reporter: { id: string } }[] }).items;
}

/** Dismisses (resolves) every open report of this content so the admin list is left as it was. */
export async function dismissReportsOf(admin: APIRequestContext, contentType: string, contentId: string): Promise<void> {
  for (const report of await openReports(admin, contentType)) {
    if (report.contentId === contentId) await admin.patch(`/api/admin/reports/${report.id}`, { data: { action: "dismiss", note: "Phase 7 audit cleanup" } });
  }
}

/** A multipart image part for POST /api/posts/{id}/images. */
export function imagePart(name: string, mimeType: string, buffer: Buffer) {
  return { image: { name, mimeType, buffer } };
}

/** A valid 1x1 PNG. */
export const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

/** A real PNG signature followed by zeros up to `bytes` (the backend reads the file's first bytes and its size). */
export function bigPng(bytes: number): Buffer {
  const out = Buffer.alloc(bytes);
  PNG_1X1.copy(out, 0, 0, 8);
  return out;
}

/** A GIF (not JPG or PNG). */
export const GIF_1X1 = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/** null when the page fits its width; otherwise the page width and the innermost elements that stick out (as in responsive.spec.ts). */
export async function sidewaysOverflow(page: Page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const width = doc.clientWidth;
    if (doc.scrollWidth <= width) return null;
    const inScrollBox = (el: Element) => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).overflowX !== "visible") return true;
      return false;
    };
    const out = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right > width + 1 && !inScrollBox(el);
    };
    const describe = (el: Element) => {
      const cls = typeof el.className === "string" ? el.className.split(/\s+/).slice(0, 4).join(".") : "";
      return `${el.tagName.toLowerCase()}.${cls} right=${Math.round(el.getBoundingClientRect().right)} "${(el.textContent ?? "").trim().slice(0, 40)}"`;
    };
    const culprits = [...document.body.querySelectorAll("*")].filter((el) => out(el) && ![...el.children].some(out)).slice(0, 5).map(describe);
    return { scrollWidth: doc.scrollWidth, width, culprits };
  });
}
