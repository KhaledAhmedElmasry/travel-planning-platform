// Phase 7 blog (07-browser/blog.md): what a reader does on /blog/<id>: like, comment, edit and delete a comment, report, and
// hidden content. Every test makes its own throwaway users and posts (audit.<tag>.<ts>@example.test) and deletes the posts at
// the end; reports it files are dismissed again. Desktop project only (shared database).
// BL-07 (a guest who likes, comments or reports is sent to login and back) is proved by SA-20 in p7-shell-auth-access.spec.ts:312.
// Sources: "WB" = Final_ SP1_Reviewed_Requirements UPDATED.xlsx, "Desc" = Project description updated.md.
import { expect, test, type Page } from "@playwright/test";
import {
  addComment,
  allComments,
  createPost,
  deletePost,
  desktopOnly,
  dismissReportsOf,
  getPost,
  guest,
  loginPageAs,
  newActor,
  openReports,
  token,
} from "./support/p7-blog";
import { adminApi } from "./support/p7-hotels";

const commentList = (page: Page) => page.locator("#comments ol > li");
const commentOf = (page: Page, text: string) => page.locator("#comments").getByRole("article").filter({ hasText: text });

// BL-08. source: WB BLG-06 "like a post once and remove the like, showing the like count"; Desc §6.6 "A user may like a particular post
// at most once". A second like by the API: status code not in source (Q0), the count must stay.
test("BL-08 a user likes once (count +1, still liked after a reload), cannot like twice, unlikes (count -1), and a double click never makes two likes", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl08a"));
  const reader = await newActor(playwright, baseURL!, token("bl08b"));
  const post = await createPost(author.api, { title: `BL-08 ${token("p")}` });
  try {
    await loginPageAs(page, reader);
    await page.goto(`/blog/${post.id}`);
    await page.getByRole("button", { name: "Like this post (0 likes)" }).click();
    const liked = page.getByRole("button", { name: "Unlike this post (1 like)" });
    await expect(liked).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await getPost(reader.api, post.id)).likeCount).toBe(1);
    expect((await getPost(reader.api, post.id)).likedByMe).toBe(true);

    await page.reload();
    await expect(page.getByRole("button", { name: "Unlike this post (1 like)" })).toHaveAttribute("aria-pressed", "true");

    const again = await reader.api.post(`/api/posts/${post.id}/like`);
    expect([200, 201, 409], "status of a second like: not in source (Q0)").toContain(again.status());
    expect((await getPost(reader.api, post.id)).likeCount).toBe(1);

    await page.getByRole("button", { name: "Unlike this post (1 like)" }).click();
    await expect(page.getByRole("button", { name: "Like this post (0 likes)" })).toHaveAttribute("aria-pressed", "false");
    await expect.poll(async () => (await getPost(reader.api, post.id)).likeCount).toBe(0);

    // two clicks at once: whatever the button settled on, the backend has the same state and never more than one like
    await page.getByRole("button", { name: "Like this post (0 likes)" }).dblclick();
    const button = page.getByRole("button", { name: /^(Un)?[Ll]ike this post/ });
    await expect(button).toBeEnabled();
    const pressed = (await button.getAttribute("aria-pressed")) === "true";
    await expect.poll(async () => (await getPost(reader.api, post.id)).likeCount).toBe(pressed ? 1 : 0);
  } finally {
    await deletePost(author.api, post.id);
  }
});

// BL-09. source: WB GEN-16 "clear feedback for user actions, including loading, success, and error states ... recovery options";
// BLG-06. The page reads GET /api/posts/{id} with the session to know the user's own like: when that fails the user sees why
// and can retry (F-fe-blog-3).
test("BL-09 when the read of the user's own like fails the page says so and Try again brings the like button back", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl09a"));
  const reader = await newActor(playwright, baseURL!, token("bl09b"));
  const post = await createPost(author.api, { title: `BL-09 ${token("p")}` });
  const pattern = new RegExp(`/api/posts/${post.id}\\?`);
  try {
    await loginPageAs(page, reader);
    await page.route(pattern, (route) => (route.request().method() === "GET" ? route.abort("failed") : route.continue()));
    await page.goto(`/blog/${post.id}`);

    const main = page.getByRole("main");
    await expect(main.getByText("We couldn't load your like.")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Like this post/ })).toBeDisabled();

    await page.unroute(pattern);
    await main.getByRole("button", { name: "Try again" }).first().click();
    await expect(main.getByText("We couldn't load your like.")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Like this post (0 likes)" })).toBeEnabled();
  } finally {
    await deletePost(author.api, post.id);
  }
});

// BL-10. source: WB BLG-05 "comment on a published post (non-empty, max 500 characters), shown in chronological order"
test("BL-10 a comment written on the page appears at the bottom, after the older comment (oldest first), and is stored", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl10a"));
  const reader = await newActor(playwright, baseURL!, token("bl10b"));
  const other = await newActor(playwright, baseURL!, token("bl10c"));
  const post = await createPost(author.api, { title: `BL-10 ${token("p")}` });
  const older = `Older comment ${token("o")}`;
  const mine = `My new comment ${token("n")}`;
  try {
    await addComment(other.api, post.id, older);
    await loginPageAs(page, reader);
    await page.goto(`/blog/${post.id}`);
    await expect(commentList(page)).toHaveCount(1);

    await page.getByRole("textbox", { name: "Add a comment" }).fill(mine);
    await page.getByRole("button", { name: "Post comment" }).click();

    await expect(commentList(page)).toHaveCount(2);
    await expect(commentList(page).nth(0)).toContainText(older);
    await expect(commentList(page).nth(1)).toContainText(mine);
    await expect(commentList(page).nth(1)).toContainText(reader.name);
    expect((await allComments(reader.api, post.id)).map((c) => c.text)).toEqual([older, mine]);
    await expect(page.getByRole("heading", { level: 2, name: /^Comments/ })).toContainText("(2)");
  } finally {
    await deletePost(author.api, post.id);
  }
});

// BL-11. source: WB BLG-05 scenarios 2 "Empty comment rejected; whitespace-only: UNSPECIFIED whether it counts as empty (Q0)",
// 3 "500 characters accepted; 501 rejected"; GEN-02 field error next to the field.
test("BL-11 an empty or blank comment and a 501-character comment are refused with a field error; 500 characters are accepted", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl11a"));
  const reader = await newActor(playwright, baseURL!, token("bl11b"));
  const post = await createPost(author.api, { title: `BL-11 ${token("p")}` });
  try {
    await loginPageAs(page, reader);
    await page.goto(`/blog/${post.id}`);
    const box = page.getByRole("textbox", { name: "Add a comment" });
    const send = page.getByRole("button", { name: "Post comment" });

    await send.click();
    await expect(page.getByText("Write something first.")).toBeVisible();
    await expect(box).toHaveAttribute("aria-invalid", "true");
    await box.fill("   ");
    await send.click();
    await expect(page.getByText("Write something first.")).toBeVisible();
    expect((await reader.api.post(`/api/posts/${post.id}/comments`, { data: { text: "   " } })).status(), "blank comment (Q0)").toBe(400);
    expect((await reader.api.post(`/api/posts/${post.id}/comments`, { data: { text: "x".repeat(501) } })).status()).toBe(400);
    expect((await getPost(reader.api, post.id)).commentCount).toBe(0);

    // 501 in the browser: the box either stops at 500 or shows the error; in both cases no 501-character comment is stored
    await box.fill("y".repeat(501));
    if ((await box.inputValue()).length > 500) {
      await send.click();
      await expect(page.getByText("Keep it under 500 characters.")).toBeVisible();
    } else {
      expect((await box.inputValue()).length).toBe(500);
    }
    expect((await getPost(reader.api, post.id)).commentCount).toBe(0);

    await box.fill("z".repeat(500));
    await send.click();
    await expect(commentList(page)).toHaveCount(1);
    await expect(commentList(page).first().locator("p.whitespace-pre-line")).toHaveText("z".repeat(500));
    expect((await allComments(reader.api, post.id)).map((c) => c.text.length)).toEqual([500]);
  } finally {
    await deletePost(author.api, post.id);
  }
});

// BL-12. source: WB BLG-07 "edit and delete their own comments"; GEN-03 confirmation before delete.
test("BL-12 a user edits their comment, and deletes it only after confirming (Go back keeps it)", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl12a"));
  const reader = await newActor(playwright, baseURL!, token("bl12b"));
  const post = await createPost(author.api, { title: `BL-12 ${token("p")}` });
  const first = `Before edit ${token("b")}`;
  const edited = `After edit ${token("a")}`;
  try {
    await addComment(reader.api, post.id, first);
    await loginPageAs(page, reader);
    await page.goto(`/blog/${post.id}`);

    await commentOf(page, first).getByRole("button", { name: "Edit" }).click();
    await page.getByRole("textbox", { name: "Edit your comment" }).fill(edited);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(commentOf(page, edited)).toBeVisible();
    await expect(commentOf(page, first)).toHaveCount(0);
    await expect.poll(async () => (await allComments(reader.api, post.id)).map((c) => c.text)).toEqual([edited]);

    await commentOf(page, edited).getByRole("button", { name: "Delete" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Go back" }).click();
    await expect(dialog).toBeHidden();
    await expect(commentOf(page, edited)).toBeVisible();
    expect((await allComments(reader.api, post.id)).map((c) => c.text)).toEqual([edited]);

    await commentOf(page, edited).getByRole("button", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete comment" }).click();
    await expect(commentOf(page, edited)).toHaveCount(0);
    await expect.poll(async () => (await getPost(reader.api, post.id)).commentCount).toBe(0);
    await expect(page.getByText("No comments yet")).toBeVisible();
  } finally {
    await deletePost(author.api, post.id);
  }
});

// BL-13. source: WB BLG-07 scenario 3 "Editing/deleting another user's comment refused" (status code not in source: Q0)
test("BL-13 another user's comment has no Edit or Delete button, and the API refuses to edit or delete it", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl13a"));
  const owner = await newActor(playwright, baseURL!, token("bl13b"));
  const other = await newActor(playwright, baseURL!, token("bl13c"));
  const post = await createPost(author.api, { title: `BL-13 ${token("p")}` });
  const text = `Owned comment ${token("c")}`;
  try {
    const commentId = await addComment(owner.api, post.id, text);
    await loginPageAs(page, other);
    await page.goto(`/blog/${post.id}`);
    const comment = commentOf(page, text);
    await expect(comment).toBeVisible();
    await expect(comment.getByRole("button", { name: "Report this comment" })).toBeVisible(); // viewer is known by now
    await expect(comment.getByRole("button", { name: "Edit" })).toHaveCount(0);
    await expect(comment.getByRole("button", { name: "Delete" })).toHaveCount(0);

    expect((await other.api.patch(`/api/comments/${commentId}`, { data: { text: "hijacked" } })).status()).toBe(403);
    expect((await other.api.delete(`/api/comments/${commentId}`)).status()).toBe(403);
    expect((await allComments(owner.api, post.id)).map((c) => c.text)).toEqual([text]);
  } finally {
    await deletePost(author.api, post.id);
  }
});

// BL-14. source: WB GEN-09 "report a post, comment, review or itinerary with a reason, at most once per item"; GEN-10 admin list of
// open reports. Status code of the repeat (409) and the empty reason message: not in source (Q0).
test("BL-14 a user reports a post and a comment with a reason; reporting the same item again is blocked; an empty reason is refused; the admin API lists them", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl14a"));
  const reporter = await newActor(playwright, baseURL!, token("bl14b"));
  const admin = await adminApi(playwright, baseURL!);
  const post = await createPost(author.api, { title: `BL-14 ${token("p")}` });
  const text = `Reportable comment ${token("c")}`;
  let commentId = "";
  try {
    commentId = await addComment(author.api, post.id, text);
    await loginPageAs(page, reporter);
    await page.goto(`/blog/${post.id}`);

    // the post
    await page.getByRole("button", { name: "Report", exact: true }).click();
    let dialog = page.getByRole("dialog", { name: "Report this post" });
    await dialog.getByRole("button", { name: "Send report" }).click();
    await expect(dialog.getByText("Tell us what is wrong with this post.")).toBeVisible();
    await dialog.getByRole("textbox", { name: "What's wrong?" }).fill("Spam in the post, audit test");
    await dialog.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByText("You reported this post")).toBeVisible();

    // the comment
    await commentOf(page, text).getByRole("button", { name: "Report this comment" }).click();
    dialog = page.getByRole("dialog", { name: "Report this comment" });
    await dialog.getByRole("textbox", { name: "What's wrong?" }).fill("Offensive comment, audit test");
    await dialog.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByText("You reported this comment")).toBeVisible();

    // once per item: the same report again is refused by the API (the page already shows "You reported this ...")
    const repeat = await reporter.api.post("/api/reports", { data: { contentType: "post", contentId: post.id, reason: "again" } });
    expect(repeat.status(), "second report of the same item (Q0)").toBe(409);
    expect((await reporter.api.post("/api/reports", { data: { contentType: "comment", contentId: commentId, reason: "again" } })).status()).toBe(409);
    expect((await reporter.api.post("/api/reports", { data: { contentType: "post", contentId: post.id, reason: "" } })).status()).toBe(400);

    const posts = (await openReports(admin, "post")).filter((r) => r.contentId === post.id);
    expect(posts.map((r) => [r.reason, r.reporter.id])).toEqual([["Spam in the post, audit test", reporter.id]]);
    const comments = (await openReports(admin, "comment")).filter((r) => r.contentId === commentId);
    expect(comments.map((r) => [r.reason, r.reporter.id])).toEqual([["Offensive comment, audit test", reporter.id]]);
  } finally {
    await dismissReportsOf(admin, "post", post.id);
    if (commentId) await dismissReportsOf(admin, "comment", commentId);
    await deletePost(author.api, post.id);
    await admin.dispose();
  }
});

// BL-32. source: WB GEN-10 "hide or delete any post, comment ... directly. Hidden content is visible only to its author and
// admins"; BLG-02 scenario 7 "Hidden post not visible to others". The admin hides through the Swagger-documented endpoint.
test("BL-32 a hidden post and a hidden comment are gone for guests and other users but still visible to their author and to the admin; unhide restores them", async ({ page, playwright, baseURL, browser }) => {
  desktopOnly();
  test.setTimeout(180_000); // two ISR waits of up to 40 s
  const author = await newActor(playwright, baseURL!, token("bl32a"));
  const commenter = await newActor(playwright, baseURL!, token("bl32b"));
  const admin = await adminApi(playwright, baseURL!);
  const visitor = await guest(playwright, baseURL!);
  const word = token("hid");
  const post = await createPost(author.api, { title: `BL-32 ${word} post` });
  const text = `Comment that gets hidden ${token("c")}`;
  try {
    const commentId = await addComment(commenter.api, post.id, text);

    // the comment first
    expect((await admin.patch(`/api/admin/content/comment/${commentId}/hide`, { data: { reason: "Phase 7 audit" } })).status()).toBe(200);
    expect((await allComments(visitor, post.id)).map((c) => c.text)).toEqual([]);
    expect((await allComments(author.api, post.id)).map((c) => c.text)).toEqual([]);
    expect((await allComments(commenter.api, post.id)).map((c) => [c.text, c.hidden])).toEqual([[text, true]]);
    expect((await allComments(admin, post.id)).map((c) => [c.text, c.hidden])).toEqual([[text, true]]);
    await page.goto(`/blog/${post.id}`);
    await expect(page.getByRole("heading", { level: 1, name: post.title })).toBeVisible();
    await expect(page.getByText(text)).toHaveCount(0);
    await loginPageAs(page, commenter);
    await page.goto(`/blog/${post.id}`);
    await expect(commentOf(page, text)).toContainText("Hidden");
    expect((await admin.patch(`/api/admin/content/comment/${commentId}/unhide`)).status()).toBe(200);
    expect((await allComments(visitor, post.id)).map((c) => c.text)).toEqual([text]);

    // then the post
    expect((await admin.patch(`/api/admin/content/post/${post.id}/hide`, { data: { reason: "Phase 7 audit" } })).status()).toBe(200);
    expect((await visitor.get(`/api/posts/${post.id}`)).status()).toBe(404);
    expect((await commenter.api.get(`/api/posts/${post.id}`)).status()).toBe(404);
    expect((await author.api.get(`/api/posts/${post.id}`)).status()).toBe(200);
    expect((await admin.get(`/api/posts/${post.id}`)).status()).toBe(200);
    expect((await listPosts(visitor, word)).items).toHaveLength(0);
    await expect.poll(async () => (await visitor.get(`/blog/${post.id}`)).status(), { timeout: 40_000 }).toBe(404);

    await loginPageAs(page, author);
    await page.goto(`/blog/${post.id}`);
    await expect(page.getByRole("heading", { level: 1, name: post.title })).toBeVisible();
    await expect(page.getByRole("main").getByText("Hidden", { exact: true })).toBeVisible();

    const adminPage = await (await browser.newContext({ baseURL })).newPage();
    const adminCookies = await admin.storageState();
    await adminPage.context().addCookies(adminCookies.cookies);
    await adminPage.goto(`/blog/${post.id}`);
    await expect(adminPage.getByRole("heading", { level: 1, name: post.title })).toBeVisible();
    await adminPage.context().close();

    expect((await admin.patch(`/api/admin/content/post/${post.id}/unhide`)).status()).toBe(200);
    expect((await visitor.get(`/api/posts/${post.id}`)).status()).toBe(200);
    expect((await listPosts(visitor, word)).items.map((p) => p.id)).toEqual([post.id]);
  } finally {
    await deletePost(author.api, post.id);
    await admin.dispose();
  }
});

async function listPosts(api: import("@playwright/test").APIRequestContext, keyword: string): Promise<{ items: { id: string }[] }> {
  const res = await api.get(`/api/posts?keyword=${keyword}&page=1`);
  expect(res.status()).toBe(200);
  return (await res.json()) as { items: { id: string }[] };
}
