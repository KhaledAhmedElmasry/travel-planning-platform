// H. Blog and community (own traveler account). Content that will be reported (and later hidden or deleted by the
// admin in K18) is written by a second Tester B account ("other"), never by the seeded demo users.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { APIRequestContext, Page } from "@playwright/test";
import { test, expect, loginMain, main, apiLogin, dayAt, uniq, OUT } from "./fixtures";
import { toast, dialog, alertDialog, img, bigImg, gifFile, newItin, choose, asTraveler1, other, ctxAs, saveState, loadState } from "./b";
import { cairoHotelId, makeFlight, ECO, paidFlight } from "./tx";

type Post = { id: string; title: string; status: string; tags: string[]; images: { id: string }[]; likeCount?: number; commentCount?: number; itinerary?: unknown };
const shot = (page: Page, name: string) => page.screenshot({ path: join(OUT, `${name}.png`) });

async function writePost(page: Page, o: { title?: string; body?: string; tags?: string[]; images?: string[]; itinerary?: string }) {
  await page.goto("/my/posts/new");
  if (o.title !== undefined) await page.getByRole("textbox", { name: "Title" }).fill(o.title);
  if (o.body !== undefined) await page.getByRole("textbox", { name: "Body" }).fill(o.body);
  for (const t of o.tags ?? []) {
    await page.getByRole("textbox", { name: "Tags" }).fill(t);
    await page.getByRole("textbox", { name: "Tags" }).press("Enter");
  }
  if (o.images?.length) await page.locator('input[type="file"]').setInputFiles(o.images);
  if (o.itinerary) await choose(page, page, "Attach an itinerary (optional)", o.itinerary);
}
async function myPosts(r: APIRequestContext) {
  return ((await (await r.get("/api/posts/mine?page=1")).json()) as { items: Post[] }).items;
}
/** The full post (the "mine" list has no tags or images). */
async function postOf(r: APIRequestContext, id: string) {
  return (await (await r.get(`/api/posts/${id}`)).json()) as Post & { comments: { id: string; text: string }[] };
}
/** The post's report button ("Report" next to the post, "Report this comment" etc. as icon buttons). */
async function reportButton(page: Page, noun: string) {
  await page.getByRole("button", { name: /^Report/ }).first().waitFor();
  const specific = page.getByRole("button", { name: `Report this ${noun}`, exact: true });
  return (await specific.count()) ? specific.first() : page.getByRole("button", { name: "Report", exact: true }).first();
}
async function otherCtx(page: Page) {
  const o = await other(page.request);
  return { o, r: await ctxAs(o.email, o.password) };
}
/** A published post (and a comment on it) written by the "other" Tester B account. */
async function otherPost(page: Page, label: string) {
  const { o, r } = await otherCtx(page);
  const res = await r.post("/api/posts", { data: { title: `Tester B other: ${label} ${uniq()}`, body: `Post by the second Tester B account (${label}).`, status: "published", tags: ["testing"] } });
  expect(res.status(), await res.text()).toBe(201);
  const p = (await res.json()) as Post;
  return { o, r, post: p };
}

test("B-H01 write a post (title, text, tags, images), save as draft, then publish: in the blog and search", async ({ page, ev }) => {
  await loginMain(page);
  const title = `Tester B Cairo story ${uniq()}`;
  await writePost(page, { title, body: "Three days in Cairo: pyramids, museum and the Nile.", tags: ["egypt", "cairo"], images: [img(0), img(1)] });
  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect(toast(page)).toContainText("Draft saved", { timeout: 60_000 });
  const id = (await myPosts(page.request)).find((x) => x.title === title)!.id;
  saveState("h01", { id, title });
  let p = await postOf(page.request, id);
  ev.note(`draft saved: status ${p.status}, tags ${p.tags.join(", ")}, ${p.images.length} images`);
  expect(p.status).toBe("draft");
  expect(p.images).toHaveLength(2);
  await page.goto(`/my/posts/${p.id}/edit`);
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(toast(page)).toContainText(/Post published|Changes saved/, { timeout: 60_000 });
  p = await postOf(page.request, id);
  expect(p.status).toBe("published");
  await page.goto("/blog");
  await expect(page.getByRole("main")).toContainText(title, { timeout: 60_000 });
  await page.goto(`/blog?keyword=${encodeURIComponent(title)}`);
  await expect(page.getByRole("main")).toContainText(title);
  ev.note("published: listed on /blog (newest first) and found by the blog search");
});

test("B-H02 a draft is not in the blog list or the search", async ({ page, ev }) => {
  await loginMain(page);
  const title = `Tester B draft only ${uniq()}`;
  await writePost(page, { title, body: "Not ready yet.", tags: ["draft"] });
  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect(toast(page)).toContainText("Draft saved");
  await page.goto("/blog");
  const inList = (await page.getByRole("main").innerText()).includes(title);
  await page.goto(`/blog?keyword=${encodeURIComponent(title)}`);
  const inSearch = (await page.getByRole("main").innerText()).includes(title);
  const api = ((await (await page.request.get(`/api/posts?keyword=${encodeURIComponent(title)}`)).json()) as { items: unknown[] }).items.length;
  ev.note(`draft "${title}": in /blog ${inList}, in search ${inSearch}, API search results ${api}`);
  expect(inList || inSearch || api > 0).toBe(false);
  saveState("h02", { title });
});

test("B-H03 a post without a title or without text is refused with a message", async ({ page, ev }) => {
  await loginMain(page);
  await writePost(page, { body: "Text but no title." });
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Enter a title.").first()).toBeVisible();
  await shot(page, "B-H03-no-title");
  await writePost(page, { title: "Title but no text" });
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Write the text of your post.").first()).toBeVisible();
  const api = await page.request.post("/api/posts", { data: { title: "", body: "", status: "published" } });
  ev.note(`no title: "Enter a title."; no text: "Write the text of your post."; API with both empty: ${api.status()} ${JSON.stringify(((await api.json()) as { message: unknown }).message)}`);
  expect(api.status()).toBe(400);
});

test("B-H04 more than 5 tags or a tag over 30 characters is refused", async ({ page, ev }) => {
  await loginMain(page);
  await writePost(page, { title: `Tester B tags ${uniq()}`, body: "Tag limits.", tags: ["one", "two", "three", "four", "five"] });
  const input = page.getByRole("textbox", { name: "Tags" });
  const disabled = await input.isDisabled();
  if (!disabled) {
    await input.fill("six");
    await input.press("Enter");
  }
  const sixMsg = (await page.getByRole("main").innerText()).split("\n").filter((l) => /tag/i.test(l) && /5|five|at most|up to/i.test(l)).join(" / ");
  const chips = await page.getByRole("main").getByText(/^six$/).count();
  ev.note(`6th tag: field disabled ${disabled}; "six" added ${chips > 0}; text: "${sixMsg}"`);
  expect(chips).toBe(0);
  await shot(page, "B-H04-six");
  await writePost(page, { title: `Tester B tags ${uniq()}`, body: "Long tag." });
  await page.getByRole("textbox", { name: "Tags" }).fill("x".repeat(31));
  await page.getByRole("textbox", { name: "Tags" }).press("Enter");
  const typed = (await page.getByRole("textbox", { name: "Tags" }).inputValue()).length;
  const longMsg = (await page.getByRole("main").innerText()).split("\n").filter((l) => /30/.test(l)).join(" / ");
  const a1 = await page.request.post("/api/posts", { data: { title: "t", body: "b", status: "draft", tags: ["a", "b", "c", "d", "e", "f"] } });
  const a2 = await page.request.post("/api/posts", { data: { title: "t", body: "b", status: "draft", tags: ["x".repeat(31)] } });
  ev.note(`31-character tag: field holds ${typed} characters; text: "${longMsg}"; API: 6 tags ${a1.status()}, 31-char tag ${a2.status()}`);
  expect(a1.status()).toBe(400);
  expect(a2.status()).toBe(400);
});

test("B-H05 a non-JPG/PNG file, an image over 5 MB or a 6th image is refused with a message", async ({ page, ev }) => {
  await loginMain(page);
  await writePost(page, { title: `Tester B images ${uniq()}`, body: "Image limits." });
  const input = page.locator('input[type="file"]');
  await input.setInputFiles(gifFile());
  const m1 = await page.getByRole("main").getByRole("alert").first().innerText().catch(() => "");
  await input.setInputFiles(bigImg());
  const m2 = await page.getByRole("main").getByRole("alert").first().innerText().catch(() => "");
  await input.setInputFiles([img(0), img(1), img(2), img(3), img(4), img(5)]);
  const m3 = await page.getByRole("main").getByRole("alert").first().innerText().catch(() => "");
  const counter = await page.getByText(/of 5 · JPG or PNG/).innerText();
  ev.note(`GIF: "${m1}"; 6 MB PNG: "${m2}"; 6 images at once: "${m3}"; counter "${counter}"`);
  expect(m1).toMatch(/JPG|PNG/);
  expect(m2).toMatch(/5 MB/);
  expect(m3).toMatch(/Only 5/);
  expect(counter).toMatch(/^5 of 5/);
});

test("B-H06 My posts lists my posts, drafts too, with title, status, date, likes and comments", async ({ page, ev }) => {
  await loginMain(page);
  await page.goto("/my/posts");
  const rows = page.getByRole("main").getByRole("article");
  await expect(rows.first()).toBeVisible();
  const text = (await page.getByRole("main").innerText()).replace(/\s+/g, " ");
  const pub = loadState<{ title: string }>("h01")?.title ?? "";
  const draft = loadState<{ title: string }>("h02")?.title ?? "";
  ev.note(`${await rows.count()} rows; published "${pub}" listed ${text.includes(pub)}, draft "${draft}" listed ${text.includes(draft)}; first row: "${(await rows.first().innerText()).replace(/\s+/g, " ").slice(0, 160)}"`);
  expect(text).toContain(pub);
  expect(text).toContain(draft);
  expect(text).toMatch(/Draft/);
  expect(text).toMatch(/Published/);
  await expect(page.getByRole("main").getByLabel("Post engagement").first()).toBeVisible();
});

test("B-H07 attach one of my itineraries to the post; the post page shows it", async ({ page, ev }) => {
  await loginMain(page);
  const it = await newItin(page.request, `Tester B trip for a post ${uniq()}`, dayAt(60), ["cairo", "cairo"]);
  expect((await page.request.patch(`/api/itineraries/${it.id}`, { data: { visibility: "public" } })).ok()).toBe(true);
  const title = `Tester B post with trip ${uniq()}`;
  await writePost(page, { title, body: "My trip is attached.", tags: ["trip"], itinerary: it.title });
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(toast(page)).toContainText("Post published");
  const p = (await myPosts(page.request)).find((x) => x.title === title)!;
  await page.goto(`/blog/${p.id}`);
  await expect(page.getByRole("main")).toContainText(it.title);
  const link = page.getByRole("main").getByRole("link", { name: new RegExp(it.title) });
  ev.note(`post page shows the itinerary "${it.title}" (link to ${await link.first().getAttribute("href").catch(() => "?")})`);
  saveState("h07", { post: p.id, itinerary: it.id });
});

test("B-H08 edit my post: change its tags and remove an image; saved", async ({ page, ev }) => {
  await loginMain(page);
  const s = loadState<{ id: string }>("h01");
  expect(s).toBeTruthy();
  await page.goto(`/my/posts/${s!.id}/edit`);
  await page.getByRole("button", { name: /Remove (tag )?cairo/i }).first().click();
  await page.getByRole("textbox", { name: "Tags" }).fill("nile");
  await page.getByRole("textbox", { name: "Tags" }).press("Enter");
  await page.getByRole("button", { name: /Remove image/ }).first().click();
  const confirm = page.getByRole("alertdialog");
  if (await confirm.isVisible().catch(() => false)) await confirm.getByRole("button", { name: /Remove/ }).click();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/blog/${s!.id}$`), { timeout: 30_000 });
  const p = await postOf(page.request, s!.id);
  ev.note(`after edit: tags ${p.tags.join(", ")}, images ${p.images.length} (was 2)`);
  expect(p.tags.sort()).toEqual(["egypt", "nile"]);
  expect(p.images).toHaveLength(1);
  await page.goto(`/blog/${s!.id}`);
});

test("B-H09 write a second short post and delete it (confirm)", async ({ page, ev }) => {
  await loginMain(page);
  const title = `Tester B delete me ${uniq()}`;
  await writePost(page, { title, body: "Short post to delete." });
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(toast(page)).toContainText("Post published");
  await page.goto("/my/posts");
  const row = page.getByRole("main").getByRole("article").filter({ hasText: title });
  await row.getByRole("button", { name: /Delete/ }).click();
  await expect(alertDialog(page)).toContainText("Delete this post?");
  await shot(page, "B-H09-confirm");
  await alertDialog(page).getByRole("button", { name: "Delete post" }).click();
  await expect(toast(page)).toContainText("The post was deleted");
  await expect(page.getByRole("main")).not.toContainText(title);
  ev.note(`"${title}" deleted after "Delete this post?"; the first post is kept`);
});

test("B-H10 on someone else's post or comment there is no edit or delete button", async ({ page, ev }) => {
  await loginMain(page);
  const { r, post } = await otherPost(page, "no edit");
  await r.post(`/api/posts/${post.id}/comments`, { data: { text: "A comment by the other account." } });
  await page.goto(`/blog/${post.id}`);
  await expect(page.getByText("A comment by the other account.")).toBeVisible();
  const btns = await page.getByRole("main").getByRole("button", { name: /^(Edit|Delete)/ }).count();
  const links = await page.getByRole("main").getByRole("link", { name: /Edit/ }).count();
  ev.note(`another user's post with their comment: ${btns} edit/delete buttons, ${links} edit links`);
  expect(btns + links).toBe(0);
});

test("B-H11 comment on someone else's post; edit and delete my comment", async ({ page, ev }) => {
  await loginMain(page);
  const { post } = await otherPost(page, "comments");
  await page.goto(`/blog/${post.id}`);
  await page.getByRole("textbox", { name: "Add a comment" }).fill("Great trip, thanks for sharing!");
  await page.getByRole("button", { name: /^(Post comment|Comment|Send|Post)$/ }).click();
  await expect(toast(page)).toContainText("Comment posted");
  const item = page.getByRole("main").getByRole("listitem").filter({ hasText: "Great trip, thanks for sharing!" });
  await item.getByRole("button", { name: "Edit" }).click();
  await item.getByRole("textbox").fill("Great trip, thanks for sharing! (edited)");
  await item.getByRole("button", { name: "Save" }).click();
  await expect(toast(page)).toContainText("Comment updated");
  await shot(page, "B-H11-edited");
  const item2 = page.getByRole("main").getByRole("listitem").filter({ hasText: "(edited)" });
  await item2.getByRole("button", { name: "Delete" }).click();
  await alertDialog(page).getByRole("button", { name: "Delete comment" }).click();
  await expect(toast(page)).toContainText("Comment deleted");
  await expect(page.getByText("thanks for sharing")).toHaveCount(0);
  ev.note("comment posted, edited (\"Comment updated\") and deleted after \"Delete this comment?\"");
});

test("B-H12 an empty comment or one over 500 characters is refused", async ({ page, ev }) => {
  await loginMain(page);
  const { post } = await otherPost(page, "comment limits");
  await page.goto(`/blog/${post.id}`);
  const box = page.getByRole("textbox", { name: "Add a comment" });
  const send = page.getByRole("button", { name: /^(Post comment|Comment|Send|Post)$/ });
  await box.fill("   ");
  const disabled = await send.isDisabled();
  if (!disabled) await send.click();
  const emptyMsg = (await page.getByRole("main").innerText()).split("\n").filter((l) => /write|empty|required/i.test(l)).join(" / ");
  await box.fill("x".repeat(501));
  const len = (await box.inputValue()).length;
  const a1 = await page.request.post(`/api/posts/${post.id}/comments`, { data: { text: "" } });
  const a2 = await page.request.post(`/api/posts/${post.id}/comments`, { data: { text: "x".repeat(501) } });
  ev.note(`empty: button disabled ${disabled}, message "${emptyMsg}"; 501 characters: the box keeps ${len}; API empty ${a1.status()}, 501 chars ${a2.status()} ${JSON.stringify(((await a2.json()) as { message: unknown }).message)}`);
  expect(a1.status()).toBe(400);
  expect(a2.status()).toBe(400);
  expect(len).toBeLessThanOrEqual(500);
});

test("B-H13 comments are shown oldest first", async ({ page, ev }) => {
  await loginMain(page);
  const { r, post } = await otherPost(page, "comment order");
  for (const t of ["First comment", "Second comment", "Third comment"]) {
    await r.post(`/api/posts/${post.id}/comments`, { data: { text: t } });
    await page.waitForTimeout(1100);
  }
  await page.goto(`/blog/${post.id}`);
  await expect(page.getByText("Third comment")).toBeVisible();
  const order = await page.getByText(/^(First|Second|Third) comment$/).allInnerTexts();
  ev.note(`written First, Second, Third; shown: ${order.join(", ")}`);
  expect(order).toEqual(["First comment", "Second comment", "Third comment"]);
});

test("B-H14 my public author page shows my name, join date, posts and public itineraries", async ({ page, ev }) => {
  const acc = await loginMain(page);
  const me = (await (await page.request.get("/api/users/me")).json()) as { id: string };
  const pub = loadState<{ title: string }>("h01")?.title ?? "";
  // the author page is cached (ISR, 60 s), so a post published a moment ago can take up to a minute to show
  const t0 = Date.now();
  let t = "";
  for (let i = 0; i < 12; i++) {
    await page.goto(`/authors/${me.id}`);
    t = (await page.getByRole("main").innerText()).replace(/\s+/g, " ");
    if (t.includes(pub)) break;
    await page.waitForTimeout(10_000);
  }
  ev.note(`the post "${pub}" appeared on the author page after ${Math.round((Date.now() - t0) / 1000)} s (page cached up to 60 s)`);
  ev.note(`/authors/${me.id}: "${t.slice(0, 300)}"`);
  expect(t).toContain(acc.name);
  expect(t).toMatch(/Joined|Member since|joined/i);
  expect(t).toContain(pub);
  expect(t).toMatch(/itinerar/i);
});

test("B-H15 like a post (+1), click again (back), cannot like twice", async ({ page, ev }) => {
  await loginMain(page);
  const { post } = await otherPost(page, "likes");
  await page.goto(`/blog/${post.id}`);
  const like = page.getByRole("button", { name: /^(Like|Unlike) this post/ });
  const n0 = await like.getAttribute("aria-label");
  await like.click();
  await expect(like).toHaveAttribute("aria-pressed", "true");
  const n1 = await like.getAttribute("aria-label");
  await shot(page, "B-H15-liked");
  const twice = await page.request.post(`/api/posts/${post.id}/like`);
  const count = ((await (await page.request.get(`/api/posts/${post.id}`)).json()) as { likeCount: number }).likeCount;
  await like.click();
  await expect(like).toHaveAttribute("aria-pressed", "false");
  const n2 = await like.getAttribute("aria-label");
  ev.note(`"${n0}" -> "${n1}" -> "${n2}"; liking again through the API: ${twice.status()}, count stays ${count}`);
  expect(count).toBe(1);
});

test("B-H16 report a post, a comment, a review and an itinerary with a reason; each only once", async ({ page, ev }) => {
  await loginMain(page);
  const { r, post } = await otherPost(page, "reported post");
  const del = await otherPost(page, "post to delete in K18");
  const cText = `Reported comment ${uniq()}`;
  expect((await r.post(`/api/posts/${post.id}/comments`, { data: { text: cText } })).status()).toBe(201);
  const comment = (await postOf(r, post.id)).comments.find((c) => c.text === cText)!;
  const it = await newItin(r, `Tester B other public trip ${uniq()}`, dayAt(60), ["cairo"]);
  await r.patch(`/api/itineraries/${it.id}`, { data: { visibility: "public" } });
  async function report(noun: string, reason: string) {
    await (await reportButton(page, noun)).click();
    const d = dialog(page);
    await d.getByRole("textbox", { name: /What's wrong/ }).fill(reason);
    await d.getByRole("button", { name: "Send report" }).click();
    const t = page.locator("[data-sonner-toast]").last();
    await expect(t).toBeVisible();
    return (await t.innerText()).trim();
  }
  await page.goto(`/blog/${post.id}`);
  const a = await report("post", "Tester B: spam test (post)");
  const b = await report("comment", "Tester B: offensive test (comment)");
  await page.goto(`/blog/${del.post.id}`);
  const a2 = await report("post", "Tester B: report to delete in K18");
  await page.goto(`/itineraries/${it.id}`);
  const c = await report("itinerary", "Tester B: false information test (itinerary)");
  // a review: one of the seeded reviews of Demo Hotel Cairo (only reported; the admin dismisses it in K18)
  const hotelId = await cairoHotelId(page.request);
  const reviews = ((await (await page.request.get(`/api/hotels/${hotelId}/reviews?page=1`)).json()) as { items: { id: string; comment?: string }[] }).items;
  await page.goto(`/hotels/${hotelId}`);
  const d = await report("review", "Tester B: test report (review)");
  await page.goto(`/blog/${post.id}`);
  await page.waitForTimeout(800);
  const again = await report("post", "Second report of the same post");
  ev.note(`post: "${a}"; comment: "${b}"; second post: "${a2}"; itinerary: "${c}"; review: "${d}"; same post again: "${again}"`);
  const api = await page.request.post("/api/reports", { data: { contentType: "post", contentId: post.id, reason: "again" } });
  ev.note(`same post again through the API: ${api.status()}`);
  expect(again).toMatch(/already reported/i);
  saveState("h16", { post: post.id, deletePost: del.post.id, comment: comment.id, itinerary: it.id, review: reviews[0]?.id, hotelId });
});

test("B-H17 a report with an empty reason is refused", async ({ page, ev }) => {
  await loginMain(page);
  const { post } = await otherPost(page, "empty report");
  await page.goto(`/blog/${post.id}`);
  await (await reportButton(page, "post")).click();
  const d = dialog(page);
  await d.getByRole("button", { name: "Send report" }).click();
  await page.waitForTimeout(800);
  const msg = (await d.innerText()).split("\n").filter((l) => /reason|write|enter|tell/i.test(l) && !/What's wrong/.test(l)).join(" / ");
  const api = await page.request.post("/api/reports", { data: { contentType: "post", contentId: post.id, reason: "" } });
  ev.note(`empty reason: dialog still open ${await d.isVisible()}, message "${msg}"; API ${api.status()}`);
  expect(await d.isVisible()).toBe(true);
  expect(api.status()).toBe(400);
});

test("B-H18 save a hotel and a public itinerary to Favourites; open the list and remove one", async ({ page, ev }) => {
  await loginMain(page);
  const hotelId = await cairoHotelId(page.request);
  // start from a clean state: nothing saved (an earlier run may have saved them)
  for (const f of ((await (await page.request.get("/api/favourites?page=1")).json()) as { items: { id: string }[] }).items) await page.request.delete(`/api/favourites/${f.id}`);
  await page.goto(`/hotels/${hotelId}`);
  await expect(page.getByRole("button", { name: "Save to favourites" })).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Save to favourites" }).click();
  await expect(page.getByRole("button", { name: "Save to favourites" })).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(1000);
  const t1 = await asTraveler1();
  const pub = ((await (await t1.get("/api/itineraries")).json()) as { items: { id: string; title: string; visibility: string }[] }).items.find((i) => i.visibility === "public")!;
  await page.goto(`/itineraries/${pub.id}`);
  await expect(page.getByRole("button", { name: "Save to favourites" })).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Save to favourites" }).click();
  await expect(page.getByRole("button", { name: "Save to favourites" })).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(1000);
  await page.goto("/favourites");
  await expect(page.getByRole("tabpanel")).toContainText("Demo Hotel Cairo");
  await shot(page, "B-H18-hotels");
  await page.getByRole("tab", { name: "Itineraries" }).click();
  await expect(page.getByRole("tabpanel")).toContainText(pub.title);
  await page.getByRole("tabpanel").getByRole("button", { name: /Remove|Save to favourites/ }).first().click();
  const confirm = page.getByRole("alertdialog");
  if (await confirm.isVisible().catch(() => false)) await confirm.getByRole("button", { name: /Remove/ }).click();
  await expect(page.getByRole("tabpanel")).not.toContainText(pub.title);
  const favs = (await (await page.request.get("/api/favourites")).json()) as { items: { type?: string; targetType?: string }[] };
  ev.note(`saved Demo Hotel Cairo and "${pub.title}"; removed the itinerary from the list; favourites left: ${favs.items.length}`);
});

test("B-H19 the bell shows the unread count; mark one as read (count goes down), then mark all as read", async ({ page, ev }) => {
  await loginMain(page);
  // two fresh unread notifications: two paid test bookings on a new Demo Air flight
  const f = await makeFlight("CAI", "DXB", 75, [ECO(10, 9000)]);
  await paidFlight(page.request, f);
  await paidFlight(page.request, f);
  const count = async () => ((await (await page.request.get("/api/notifications/unread-count")).json()) as { count?: number; unread?: number; unreadCount?: number });
  const c0 = await count();
  await page.goto("/home");
  const bell = page.getByRole("button", { name: /^Notifications/ });
  const l0 = await bell.getAttribute("aria-label");
  await bell.click();
  await expect(page.getByRole("dialog", { name: "Notifications" }).or(page.locator('[aria-label="Notifications"][role="dialog"]'))).toBeVisible();
  await shot(page, "B-H19-bell");
  await page.goto("/notifications");
  await page.waitForLoadState("networkidle");
  const marked = page.waitForResponse((r) => /\/api\/notifications\/[0-9a-f]{24}\/read/.test(r.url()) && r.request().method() === "PATCH");
  await page.getByRole("button", { name: "Mark as read" }).first().click();
  ev.note(`"Mark as read" -> PATCH ${(await marked).status()}`);
  await page.waitForTimeout(1000);
  await page.reload();
  const l1 = await page.getByRole("button", { name: /^Notifications/ }).getAttribute("aria-label");
  const c1 = await count();
  await page.getByRole("button", { name: "Mark all as read" }).click();
  await page.waitForTimeout(1500);
  await page.reload();
  const l2 = await page.getByRole("button", { name: /^Notifications/ }).getAttribute("aria-label");
  const c2 = await count();
  ev.note(`bell "${l0}" (${JSON.stringify(c0)}) -> after "Mark as read" "${l1}" (${JSON.stringify(c1)}) -> after "Mark all as read" "${l2}" (${JSON.stringify(c2)})`);
  const n = (x: Record<string, number | undefined>) => x.count ?? x.unread ?? x.unreadCount ?? -1;
  expect(n(c0)).toBeGreaterThan(1);
  expect(n(c1)).toBe(n(c0) - 1);
  expect(n(c2)).toBe(0);
});
