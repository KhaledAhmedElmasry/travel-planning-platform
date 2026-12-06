// Phase 7 browser pass, area admin: reports, direct moderation, audit log (/admin/reports, /admin/audit-log, the hide / delete
// buttons on post, comment and itinerary pages). Sources: Requirements UPDATED.xlsx GEN-09, GEN-10 ("view the list of open
// reports and resolve each by dismissing it, hiding the content or deleting it, and to hide or delete any post, comment, review
// or itinerary directly. Hidden content is visible only to its author and admins"), GEN-07 ("audit log of admin actions
// (suspensions, deletions)"), GEN-03, GEN-16; quoted in .claude/notes/full-audit/01a-mandatory-2.md. Decision Q9 (audit-log view),
// Q34 (unhide). Scenario ids: 07-browser/admin.md. Desktop only.
// Every test creates its own authors, posts, comments, itineraries and reports. Reviews cannot be created in a browser test
// (a review needs a Completed stay), so the review type is BLOCKED (see results-admin.md).
import { expect, test, type Page } from "@playwright/test";
import { loginAsAdmin } from "./support/login";
import { adminApi } from "./support/p7-hotels";
import {
  accountByEmail,
  baseOf,
  bareHotel,
  deactivateProvider,
  findAudit,
  findReport,
  guestStatus,
  newComment,
  newPost,
  newPublicItinerary,
  newUser,
  reportContent,
  stamp,
  type Paged,
} from "./support/p7-admin";
import { adminEmail } from "./support/p7-shell-auth";

const reportRow = (page: Page, text: string) => page.getByRole("table").locator("tbody tr").filter({ hasText: text });

// AD-22. source: GEN-10 "resolve each by ... hiding the content"; "Hidden content is visible only to its author and admins".
test("AD-22 hiding the reported content from the reports page resolves the report, hides it from the public and links to the parent pages", async ({ page, playwright, baseURL }) => {
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const author = await newUser(playwright, base, "ad22a");
  const reporter = await newUser(playwright, base, "ad22r");
  const title = `AD-22 post ${stamp()}`;
  try {
    const postId = await newPost(author.api, title);
    const commentText = `AD-22 comment ${stamp()}`;
    const commentId = await newComment(author.api, postId, commentText);
    await reportContent(reporter.api, "post", postId, "Phase 7 AD-22 post");
    await reportContent(reporter.api, "comment", commentId, "Phase 7 AD-22 comment");

    await loginAsAdmin(page);
    await page.goto("/admin/reports");
    // the comment's preview links to the post's comment section (Khaled decision 1 Dec 2026)
    await expect(reportRow(page, commentText).getByRole("link", { name: commentText })).toHaveAttribute("href", `/blog/${postId}#comments`);
    const row = reportRow(page, title);
    await expect(row).toContainText("Post");
    await expect(row).toContainText("Phase 7 AD-22 post");
    await expect(row).toContainText(reporter.email);
    await expect(row.getByRole("link", { name: title })).toHaveAttribute("href", `/blog/${postId}`);

    await row.getByRole("button", { name: "Hide content" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Hide this post?");
    await dialog.getByLabel("Reason (optional)").fill("Phase 7 hide reason");
    await dialog.getByRole("button", { name: "Hide post" }).click();
    await expect(page.getByText("Content hidden.")).toBeVisible();
    await expect(reportRow(page, title)).toHaveCount(0); // no longer an open report

    await expect.poll(async () => (await findReport(admin, "content_hidden", postId))?.status).toBe("content_hidden");
    expect(await guestStatus(playwright, base, `/api/posts/${postId}`), "hidden from the public").toBe(404);
    expect((await author.api.get(`/api/posts/${postId}`)).status(), "visible to its author").toBe(200);
    expect((await admin.get(`/api/posts/${postId}`)).status(), "visible to admins").toBe(200);
    await expect.poll(async () => (await findAudit(admin, "hide_content", postId))?.item.admin.email).toBe(adminEmail());
  } finally {
    await Promise.all([author.api.dispose(), reporter.api.dispose(), admin.dispose()]);
  }
});

// AD-23. source: GEN-10 "resolve each by dismissing it" (content unchanged).
test("AD-23 dismissing a report closes it and leaves the content visible", async ({ page, playwright, baseURL }) => {
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const author = await newUser(playwright, base, "ad23a");
  const reporter = await newUser(playwright, base, "ad23r");
  const title = `AD-23 post ${stamp()}`;
  try {
    const postId = await newPost(author.api, title);
    await reportContent(reporter.api, "post", postId, "Phase 7 AD-23");
    await loginAsAdmin(page);
    await page.goto("/admin/reports");
    await reportRow(page, title).getByRole("button", { name: "Dismiss" }).click();
    await expect(page.getByText("Report dismissed.")).toBeVisible();
    await expect(reportRow(page, title)).toHaveCount(0);
    await expect.poll(async () => (await findReport(admin, "dismissed", postId))?.status).toBe("dismissed");
    expect(await guestStatus(playwright, base, `/api/posts/${postId}`)).toBe(200);
    await page.goto("/admin/reports?status=dismissed");
    await expect(reportRow(page, title)).toContainText("Dismissed");
  } finally {
    await Promise.all([author.api.dispose(), reporter.api.dispose(), admin.dispose()]);
  }
});

// AD-24. source: GEN-10 "resolve each by ... deleting it"; GEN-03 (cancel first, then confirm); GEN-07 deletions are audited.
test("AD-24 deleting the reported content asks for confirmation, removes it and resolves the report", async ({ page, playwright, baseURL }) => {
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const author = await newUser(playwright, base, "ad24a");
  const reporter = await newUser(playwright, base, "ad24r");
  const title = `AD-24 post ${stamp()}`;
  try {
    const postId = await newPost(author.api, title);
    await reportContent(reporter.api, "post", postId, "Phase 7 AD-24");
    await loginAsAdmin(page);
    await page.goto("/admin/reports");
    const row = reportRow(page, title);
    await row.getByRole("button", { name: "Delete content" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Delete this content?");
    await dialog.getByRole("button", { name: "Go back" }).click();
    await expect(dialog).toBeHidden();
    expect((await admin.get(`/api/posts/${postId}`)).status(), "cancel deletes nothing").toBe(200);
    await row.getByRole("button", { name: "Delete content" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete content" }).click();
    await expect(page.getByText("Content deleted.")).toBeVisible();
    await expect(reportRow(page, title)).toHaveCount(0);
    expect((await admin.get(`/api/posts/${postId}`)).status(), "the post is gone").toBe(404);
    await expect.poll(async () => (await findReport(admin, "content_deleted", postId))?.status).toBe("content_deleted");
    const audit = (await findAudit(admin, "delete_content", postId)) ?? (await findAudit(admin, "delete_content", (await findReport(admin, "content_deleted", postId))!.id));
    expect(audit?.item.admin.email, "audit entry of the deletion").toBe(adminEmail());
  } finally {
    await Promise.all([author.api.dispose(), reporter.api.dispose(), admin.dispose()]);
  }
});

// AD-25 (post). source: GEN-10 "hide or delete any post ... directly"; Q34 (unhide); GEN-03.
test("AD-25 an admin hides, unhides and deletes a post directly from its page", async ({ page, playwright, baseURL }) => {
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const author = await newUser(playwright, base, "ad25p");
  try {
    const postId = await newPost(author.api, `AD-25 post ${stamp()}`);
    await loginAsAdmin(page);
    await page.goto(`/blog/${postId}`);
    await page.getByRole("button", { name: "Hide", exact: true }).click();
    await expect(page.getByRole("dialog")).toContainText("Hide this post?");
    await page.getByRole("dialog").getByRole("button", { name: "Hide post" }).click();
    await expect(page.getByText("The post is hidden")).toBeVisible();
    await expect(page.getByRole("button", { name: "Unhide" })).toBeVisible();
    expect(await guestStatus(playwright, base, `/api/posts/${postId}`)).toBe(404);
    expect((await author.api.get(`/api/posts/${postId}`)).status()).toBe(200);
    await page.getByRole("button", { name: "Unhide" }).click();
    await expect(page.getByText("The post is visible again")).toBeVisible();
    await expect.poll(() => guestStatus(playwright, base, `/api/posts/${postId}`)).toBe(200);
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Go back" }).click();
    expect((await admin.get(`/api/posts/${postId}`)).status(), "cancel deletes nothing").toBe(200);
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete post" }).click();
    await expect(page).toHaveURL(/\/blog$/);
    expect((await admin.get(`/api/posts/${postId}`)).status()).toBe(404);
  } finally {
    await Promise.all([author.api.dispose(), admin.dispose()]);
  }
});

// AD-25 (comment). source: GEN-10 "hide or delete any ... comment ... directly".
test("AD-25 an admin hides, unhides and deletes a comment directly from the post page", async ({ page, playwright, baseURL }) => {
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const author = await newUser(playwright, base, "ad25c");
  try {
    const postId = await newPost(author.api, `AD-25 comment post ${stamp()}`);
    const text = `AD-25 comment ${stamp()}`;
    const commentId = await newComment(author.api, postId, text);
    const publicIds = async () => {
      const guest = await playwright.request.newContext({ baseURL: base });
      try {
        // there is no GET /api/posts/:id/comments: the public post detail carries the visible comments
        return ((await (await guest.get(`/api/posts/${postId}`)).json()) as { comments: { id: string }[] }).comments.map((c) => c.id);
      } finally {
        await guest.dispose();
      }
    };
    await loginAsAdmin(page);
    await page.goto(`/blog/${postId}`);
    const comment = page.locator("#comments").getByRole("article").filter({ hasText: text });
    await comment.getByRole("button", { name: "Hide", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Hide comment" }).click();
    await expect(page.getByText("The comment is hidden")).toBeVisible();
    await expect.poll(publicIds).toEqual([]);
    await comment.getByRole("button", { name: "Unhide" }).click();
    await expect(page.getByText("The comment is visible again")).toBeVisible();
    await expect.poll(publicIds).toEqual([commentId]);
    await comment.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete comment" }).click();
    await expect(page.getByText(text)).toHaveCount(0);
    await expect.poll(publicIds).toEqual([]);
  } finally {
    await Promise.all([author.api.dispose(), admin.dispose()]);
  }
});

// AD-25 (itinerary). source: GEN-10 "hide or delete any ... itinerary ... directly".
test("AD-25 an admin hides, unhides and deletes a public itinerary directly from its page", async ({ page, playwright, baseURL }) => {
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const author = await newUser(playwright, base, "ad25i");
  try {
    const id = await newPublicItinerary(author.api, `AD-25 trip ${stamp()}`);
    await loginAsAdmin(page);
    await page.goto(`/itineraries/${id}`);
    await page.getByRole("button", { name: "Hide", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Hide itinerary" }).click();
    await expect(page.getByText("The itinerary is hidden")).toBeVisible();
    expect(await guestStatus(playwright, base, `/api/itineraries/public/${id}`)).toBe(404);
    await page.getByRole("button", { name: "Unhide" }).click();
    await expect(page.getByText("The itinerary is visible again")).toBeVisible();
    await expect.poll(() => guestStatus(playwright, base, `/api/itineraries/public/${id}`)).toBe(200);
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete itinerary" }).click();
    await expect(page).toHaveURL(/\/itineraries$/);
    expect((await admin.get(`/api/itineraries/public/${id}`)).status()).toBe(404);
  } finally {
    await Promise.all([author.api.dispose(), admin.dispose()]);
  }
});

// AD-26. source: GEN-07 "audit log of admin actions (suspensions, deletions)"; Q9 (the admin can view it).
test("AD-26 the audit log lists one entry per suspension, hide and deactivation with admin, target and time, filtered and paginated", async ({ page, playwright, baseURL }) => {
  const base = baseOf(baseURL);
  const admin = await adminApi(playwright, base);
  const author = await newUser(playwright, base, "ad26");
  const hotel = await bareHotel(admin, "ad26");
  try {
    const postId = await newPost(author.api, `AD-26 post ${stamp()}`);
    expect((await admin.patch(`/api/admin/accounts/${author.id}/suspend`, { data: { reason: "Phase 7 AD-26" } })).status()).toBe(200);
    expect((await admin.patch(`/api/admin/content/post/${postId}/hide`, { data: { reason: "Phase 7 AD-26" } })).status()).toBe(200);
    await deactivateProvider(admin, "hotel", hotel.id);
    const expected: [string, string, string, string][] = [
      ["suspend_account", author.id, "Suspend account", "Account"],
      ["hide_content", postId, "Hide content", "Post"],
      ["deactivate_hotel", hotel.id, "Deactivate hotel", "Hotel"],
    ];
    await loginAsAdmin(page);
    const adminName = (await accountByEmail(admin, adminEmail())).name;
    for (const [action, targetId, label, targetLabel] of expected) {
      let found: Awaited<ReturnType<typeof findAudit>>;
      await expect.poll(async () => (found = await findAudit(admin, action, targetId))?.item.action).toBe(action);
      expect(Math.abs(Date.now() - new Date(found!.item.createdAt).getTime()), "entry time is recent (ms)").toBeLessThan(10 * 60_000); // tdd-allow: only "recent" is knowable
      await page.goto(`/admin/audit-log?action=${action}&page=${found!.page}`);
      const row = page.getByRole("table", { name: "Audit log entries" }).locator("tbody tr").filter({ hasText: targetId });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(label);
      await expect(row).toContainText(targetLabel);
      await expect(row).toContainText(adminName);
    }
    // pagination of the API: 10 per page, and the same action filter through the form
    const all = (await (await admin.get("/api/admin/audit-logs?page=1")).json()) as Paged<{ id: string }>;
    expect(all.pageSize).toBe(10);
    await page.goto("/admin/audit-log");
    await page.getByRole("combobox", { name: "Action" }).click();
    await page.getByRole("option", { name: "Hide content", exact: true }).click();
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page).toHaveURL(/action=hide_content/);
    const rows = page.getByRole("table", { name: "Audit log entries" }).locator("tbody tr");
    await expect(rows.first()).toContainText("Hide content");
    await expect(rows.filter({ hasNotText: "Hide content" })).toHaveCount(0);
  } finally {
    await Promise.all([author.api.dispose(), admin.dispose()]);
  }
});

// AD-33. source: GEN-16 "loading, success, and error states" (empty states with a message). The loading skeleton (the Suspense
// fallback of each admin page) is rendered on the server while it fetches, so a browser test cannot slow that fetch down: that
// half is BLOCKED (see results-admin.md).
test("AD-33 admin lists with no match show a friendly empty state instead of an empty table", async ({ page, playwright, baseURL }) => {
  const admin = await adminApi(playwright, baseOf(baseURL));
  try {
    await loginAsAdmin(page);
    await page.goto("/admin/audit-log?from=2099-01-01&to=2099-01-02");
    await expect(page.getByRole("heading", { name: "No entries match these filters" })).toBeVisible();
    await page.goto("/admin/bookings?from=2099-01-01&to=2099-01-02");
    await expect(page.getByRole("heading", { name: "No bookings match these filters" })).toBeVisible();
    await page.goto(`/admin/providers?type=hotel&search=${encodeURIComponent(`no-such-provider-${stamp()}`)}`);
    await expect(page.getByRole("heading", { name: "No providers match these filters" })).toBeVisible();
    await page.goto(`/admin/accounts?search=${encodeURIComponent(`no-such-account-${stamp()}`)}`);
    await expect(page.getByRole("heading", { name: "No accounts match these filters" })).toBeVisible();
    // reports: the first resolved-status / type combination without any report
    let empty: string | undefined;
    for (const status of ["dismissed", "content_hidden", "content_deleted"]) {
      for (const contentType of ["review", "itinerary", "comment", "post"]) {
        const total = ((await (await admin.get(`/api/admin/reports?status=${status}&contentType=${contentType}`)).json()) as Paged<unknown>).total;
        if (total === 0 && !empty) empty = `status=${status}&contentType=${contentType}`;
      }
    }
    expect(empty, "a status/type combination without reports (needed for the empty state)").toMatch(/^status=/); // tdd-allow: which status/type pair has no reports depends on the shared database; only that such a pair exists is stable
    await page.goto(`/admin/reports?${empty}`);
    await expect(page.getByRole("heading", { name: "No reports match these filters" })).toBeVisible();
  } finally {
    await admin.dispose();
  }
});
