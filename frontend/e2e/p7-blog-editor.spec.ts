// Phase 7 blog (07-browser/blog.md): the author's side: /my/posts/new, /my/posts/<id>/edit, delete, images, tags, attached
// itinerary, access by role, phone width. Every test makes its own throwaway users and posts (audit.<tag>.<ts>@example.test).
// Desktop project only (shared database), the phone width of BL-26 is set by the test.
// Existing e2e that prove other BL rows (read them there): BL-20 my-posts.spec.ts:9 and :70; BL-28 my-posts.spec.ts:90 and :101;
// BL-29 my-posts.spec.ts:50; BL-30 my-posts.spec.ts:57; BL-07 p7-shell-auth-access.spec.ts:312 (SA-20).
// Sources: "WB" = Final_ SP1_Reviewed_Requirements UPDATED.xlsx, "Desc" = Project description updated.md.
import { expect, test, type Page } from "@playwright/test";
import { listPosts } from "./support/blog";
import { loginAsAdmin, loginAsDemo } from "./support/login";
import {
  GIF_1X1,
  PNG_1X1,
  bigPng,
  createPost,
  deletePost,
  desktopOnly,
  getPost,
  guest,
  imagePart,
  loginPageAs,
  newActor,
  sidewaysOverflow,
  token,
} from "./support/p7-blog";

const titleBox = (page: Page) => page.getByRole("textbox", { name: "Title" });
const bodyBox = (page: Page) => page.getByRole("textbox", { name: "Body" });
const tagBox = (page: Page) => page.getByRole("textbox", { name: "Tags" });
const publish = (page: Page) => page.getByRole("button", { name: "Publish", exact: true });
const draftButton = (page: Page) => page.getByRole("button", { name: "Save as draft", exact: true });
const idFromUrl = (url: string) => /\/(?:my\/posts|blog)\/([0-9a-f]{24})/.exec(url)![1];
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]), Buffer.alloc(64)]);

async function addTag(page: Page, tag: string) {
  await tagBox(page).fill(tag);
  await tagBox(page).press("Enter");
}

// BL-15 (and BL-01 "drafts never appear"). source: WB BLG-01 "save it as Draft or Publish" and scenario 1 "created with title and
// body saved as Draft; not visible in the public list/search or author blog"; BLG-03 "list their own posts, including drafts".
test("BL-15 Save as draft stores a draft that is in My posts as Draft and nowhere public (list, search, author page, post page)", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl15"));
  const word = token("drf");
  const visitor = await guest(playwright, baseURL!);
  let id = "";
  try {
    await loginPageAs(page, author);
    await page.goto("/my/posts/new");
    await titleBox(page).fill(`BL-15 ${word} draft`);
    await bodyBox(page).fill("Draft body written in the editor.");
    await addTag(page, "draftag");
    await draftButton(page).click();

    await expect(page).toHaveURL(/\/my\/posts\/[0-9a-f]{24}\/edit$/);
    id = idFromUrl(page.url());
    const mine = (await (await author.api.get("/api/posts/mine?page=1")).json()) as { items: { id: string; status: string; title: string }[] };
    expect(mine.items.map((p) => [p.id, p.status])).toEqual([[id, "draft"]]);

    await page.goto("/my/posts");
    const card = page.getByRole("article").filter({ has: page.getByRole("heading", { name: `BL-15 ${word} draft`, exact: true }) });
    await expect(card.getByText("Draft", { exact: true })).toBeVisible();

    expect((await listPosts(visitor, { keyword: word })).items).toHaveLength(0);
    await page.context().clearCookies();
    await page.goto(`/blog?keyword=${word}`);
    await expect(page.getByText("No results", { exact: true })).toBeVisible();
    expect((await visitor.get(`/api/authors/${author.id}`).then((r) => r.json())).posts.total).toBe(0);
    expect((await visitor.get(`/api/posts/${id}`)).status()).toBe(404);
    expect((await page.goto(`/blog/${id}`))?.status()).toBe(404);
  } finally {
    if (id) await deletePost(author.api, id);
  }
});

// BL-16. source: WB BLG-01 "Published posts appear in the author's blog and in search"; scenario 6 "Publishing a Draft later makes it
// appear in the author's blog and search". GEN-03/GEN-16 success feedback is the redirect to the post.
test("BL-16 Publish opens the post, and it is in the list search, on the author page and in the API as published; publishing a draft later does the same", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl16"));
  const word = token("pub");
  const visitor = await guest(playwright, baseURL!);
  const ids: string[] = [];
  try {
    await loginPageAs(page, author);
    await page.goto("/my/posts/new");
    await titleBox(page).fill(`BL-16 ${word} direct`);
    await bodyBox(page).fill("Published straight from the editor.");
    await publish(page).click();
    await expect(page).toHaveURL(/\/blog\/[0-9a-f]{24}$/);
    const direct = idFromUrl(page.url());
    ids.push(direct);
    await expect(page.getByRole("heading", { level: 1, name: `BL-16 ${word} direct` })).toBeVisible();
    expect((await getPost(author.api, direct)).status).toBe("published");
    expect((await listPosts(visitor, { keyword: word })).items.map((p) => p.id)).toEqual([direct]);

    // a draft published later
    const draft = await createPost(author.api, { title: `BL-16 ${word} later`, status: "draft" });
    ids.push(draft.id);
    expect((await listPosts(visitor, { keyword: word })).items.map((p) => p.id)).toEqual([direct]);
    await page.goto(`/my/posts/${draft.id}/edit`);
    await publish(page).click();
    await expect(page).toHaveURL(`/blog/${draft.id}`);
    expect((await listPosts(visitor, { keyword: word })).items.map((p) => p.id).sort()).toEqual([direct, draft.id].sort());
    await page.goto(`/authors/${author.id}`);
    await expect(page.getByText("2 published posts", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: `BL-16 ${word} later`, exact: true })).toBeVisible();
  } finally {
    for (const id of ids) await deletePost(author.api, id);
  }
});

// BL-17. source: WB BLG-01 scenario 3 "Missing title rejected; missing body rejected"; GEN-02 error next to each field.
test("BL-17 Publish with no title and no body shows a field error under each and saves nothing", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl17"));
  try {
    await loginPageAs(page, author);
    await page.goto("/my/posts/new");
    await publish(page).click();
    await expect(page.getByText("Enter a title.").first()).toBeVisible();
    await expect(page.getByText("Write the text of your post.").first()).toBeVisible();
    await expect(titleBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(bodyBox(page)).toHaveAttribute("aria-invalid", "true");

    await titleBox(page).fill("Only a title");
    await draftButton(page).click();
    await expect(page.getByText("Write the text of your post.").first()).toBeVisible();
    await expect(page).toHaveURL(/\/my\/posts\/new$/);

    expect((await author.api.post("/api/posts", { data: { title: "", body: "b", status: "published" } })).status()).toBe(400);
    expect((await author.api.post("/api/posts", { data: { title: "t", body: "", status: "published" } })).status()).toBe(400);
    expect(((await (await author.api.get("/api/posts/mine?page=1")).json()) as { total: number }).total).toBe(0);
  } finally {
    await author.api.dispose();
  }
});

// BL-18. source: WB BLG-08 "add up to 5 tags (max 30 characters each) to a post and edit them later. Tags are searchable".
// 6th tag and 31st character are blocked by the field itself; the API refuses them too (400).
test("BL-18 the editor takes 5 tags of 30 characters, blocks a 6th and a 31st character, tags can be edited later and are searchable", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl18"));
  const visitor = await guest(playwright, baseURL!);
  const tags = ["a", "b", "c", "d", "e"].map((c) => token("t").padEnd(30, c).slice(0, 30));
  let id = "";
  try {
    expect((await author.api.post("/api/posts", { data: { title: "t", body: "b", status: "draft", tags: [...tags, "sixth"] } })).status()).toBe(400);
    expect((await author.api.post("/api/posts", { data: { title: "t", body: "b", status: "draft", tags: ["x".repeat(31)] } })).status()).toBe(400);

    await loginPageAs(page, author);
    await page.goto("/my/posts/new");
    await titleBox(page).fill(`BL-18 ${token("p")}`);
    await bodyBox(page).fill("Tags test body.");
    await tagBox(page).pressSequentially("w".repeat(31));
    expect((await tagBox(page).inputValue()).length, "the 31st character is not accepted").toBe(30);
    await tagBox(page).fill("");
    for (const tag of tags) await addTag(page, tag);
    await expect(page.getByText("5 of 5 tags")).toBeVisible();
    await expect(tagBox(page)).toBeDisabled();
    await expect(tagBox(page)).toHaveAttribute("placeholder", "Maximum 5 tags");
    await draftButton(page).click();
    await expect(page).toHaveURL(/\/my\/posts\/[0-9a-f]{24}\/edit$/);
    id = idFromUrl(page.url());
    expect((await getPost(author.api, id)).tags).toEqual(tags);

    // edit them later: remove the first tag, add a new one, publish, find the post by the new tag
    const fresh = token("nw");
    await page.getByRole("button", { name: `Remove ${tags[0]}` }).click();
    await addTag(page, fresh);
    await publish(page).click();
    await expect(page).toHaveURL(`/blog/${id}`);
    expect((await getPost(author.api, id)).tags).toEqual([...tags.slice(1), fresh]);
    expect((await listPosts(visitor, { keyword: fresh })).items.map((p) => p.id)).toEqual([id]);
    expect((await listPosts(visitor, { tag: tags[0] })).items).toHaveLength(0);
  } finally {
    if (id) await deletePost(author.api, id);
  }
});

// BL-19. source: WB BLG-10 + GEN-08 "JPG or PNG format, up to 5 MB each, with up to 5 images per post ... stored on the server and
// served by URL. Uploads outside these limits are rejected with an error"; "5 MB" read as 5*1024*1024 bytes: not in source (Q0).
test("BL-19 the editor takes up to 5 JPG/PNG images, refuses a gif, a file over 5 MB and a 6th image, and removing an image deletes it", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  test.setTimeout(120_000); // 5 uploads + a 5 MB file: the 30 s default ran out
  const author = await newActor(playwright, baseURL!, token("bl19"));
  const post = await createPost(author.api, { title: `BL-19 ${token("p")}`, status: "draft" });
  const sizes = await createPost(author.api, { title: `BL-19 sizes ${token("s")}`, status: "draft" });
  const fileInput = page.locator('input[type="file"]');
  try {
    await loginPageAs(page, author);
    await page.goto(`/my/posts/${post.id}/edit`);
    await fileInput.setInputFiles([1, 2, 3, 4, 5].map((n) => ({ name: `bl19-${n}.png`, mimeType: "image/png", buffer: PNG_1X1 })));
    // the editor uploads each file at once (one request per image): wait until the backend has all 5
    await expect.poll(async () => (await getPost(author.api, post.id)).images.length, { timeout: 30_000 }).toBe(5);
    await expect(page.getByText("5 of 5 · JPG or PNG, up to 5 MB each")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Add image" })).toHaveCount(0); // no 6th
    const images = (await getPost(author.api, post.id)).images;
    expect((await page.request.get(images[0].url)).status()).toBe(200);
    expect((await author.api.post(`/api/posts/${post.id}/images`, { multipart: imagePart("six.png", "image/png", PNG_1X1) })).status()).toBe(400);

    // remove one: it asks first, then the image is gone from the post and its URL
    await page.getByRole("button", { name: "Remove image" }).first().click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("button", { name: "Go back" }).click();
    expect((await getPost(author.api, post.id)).images).toHaveLength(5);
    await page.getByRole("button", { name: "Remove image" }).first().click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove image" }).click();
    await expect(page.getByText("4 of 5 · JPG or PNG, up to 5 MB each")).toBeVisible();
    await expect.poll(async () => (await getPost(author.api, post.id)).images.map((i) => i.id)).toEqual(images.slice(1).map((i) => i.id));
    expect((await page.request.get(images[0].url)).status()).toBe(404);

    // refused files, in the browser and by the API: the post keeps its 4 images
    await fileInput.setInputFiles({ name: "a.gif", mimeType: "image/gif", buffer: GIF_1X1 });
    await expect(page.getByText("a.gif: only JPG or PNG images are allowed.")).toBeVisible();
    await fileInput.setInputFiles({ name: "big.png", mimeType: "image/png", buffer: bigPng(6 * 1024 * 1024) });
    await expect(page.getByText("big.png: larger than 5 MB.")).toBeVisible();
    expect((await author.api.post(`/api/posts/${post.id}/images`, { multipart: imagePart("a.gif", "image/gif", GIF_1X1) })).status()).toBe(400);
    expect((await author.api.post(`/api/posts/${post.id}/images`, { multipart: imagePart("big.png", "image/png", bigPng(6 * 1024 * 1024)) })).status()).toBe(400);
    expect((await getPost(author.api, post.id)).images).toHaveLength(4);

    // a JPG is accepted; exactly 5 MB is accepted, 5 MB + 1 byte is not
    expect((await author.api.post(`/api/posts/${post.id}/images`, { multipart: imagePart("ok.jpg", "image/jpeg", JPG) })).status()).toBe(201);
    expect((await author.api.post(`/api/posts/${sizes.id}/images`, { multipart: imagePart("five.png", "image/png", bigPng(5 * 1024 * 1024)) })).status()).toBe(201);
    expect((await author.api.post(`/api/posts/${sizes.id}/images`, { multipart: imagePart("over.png", "image/png", bigPng(5 * 1024 * 1024 + 1)) })).status()).toBe(400);
    // only the author may add or remove
    const stranger = await newActor(playwright, baseURL!, token("bl19x"));
    expect((await stranger.api.post(`/api/posts/${post.id}/images`, { multipart: imagePart("x.png", "image/png", PNG_1X1) })).status()).toBe(403);
  } finally {
    await deletePost(author.api, post.id);
    await deletePost(author.api, sizes.id);
  }
});

// BL-21 (real delete; my-posts.spec.ts:26 answers the DELETE by itself). source: WB BLG-04 "edit and delete their own posts";
// GEN-03 confirmation before delete.
test("BL-21 Delete on My posts asks first, Go back keeps the post, confirming deletes it for real", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl21"));
  const post = await createPost(author.api, { title: `BL-21 ${token("p")}` });
  try {
    await loginPageAs(page, author);
    await page.goto("/my/posts");
    const card = page.getByRole("article").filter({ has: page.getByRole("heading", { name: post.title, exact: true }) });
    await card.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Go back" }).click();
    await expect(card).toBeVisible();
    expect((await author.api.get(`/api/posts/${post.id}`)).status()).toBe(200);

    await card.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete post" }).click();
    await expect(card).toHaveCount(0);
    await expect.poll(async () => (await author.api.get(`/api/posts/${post.id}`)).status()).toBe(404);
    expect((await listPosts(await guest(playwright, baseURL!), { keyword: post.title.split(" ")[1] })).items).toHaveLength(0);
  } finally {
    await deletePost(author.api, post.id);
  }
});

// BL-22. source: WB BLG-04 "edit ... their own posts"; scenario 4 "Edit keeps validations of BLG-01 (title/body required)".
test("BL-22 editing title, body and tags and publishing updates the post page and the API; an empty title or body is refused", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl22"));
  const post = await createPost(author.api, { title: `BL-22 ${token("p")} old`, body: "Old body", tags: ["oldtag"] });
  const newTitle = `BL-22 ${token("n")} new`;
  try {
    await loginPageAs(page, author);
    await page.goto(`/my/posts/${post.id}/edit`);
    await expect(titleBox(page)).toHaveValue(post.title);
    await titleBox(page).fill("");
    await publish(page).click();
    await expect(page.getByText("Enter a title.").first()).toBeVisible();
    await bodyBox(page).fill("");
    await publish(page).click();
    await expect(page.getByText("Write the text of your post.").first()).toBeVisible();
    expect((await getPost(author.api, post.id)).title).toBe(post.title);

    await titleBox(page).fill(newTitle);
    await bodyBox(page).fill("New body of the edited post");
    await page.getByRole("button", { name: "Remove oldtag" }).click();
    await addTag(page, "newtag");
    await publish(page).click();
    await expect(page).toHaveURL(`/blog/${post.id}`);
    const saved = await getPost(author.api, post.id);
    expect([saved.title, saved.body, saved.tags]).toEqual([newTitle, "New body of the edited post", ["newtag"]]);
    await expect.poll(async () => (await (await page.request.get(`/blog/${post.id}`)).text()).includes(newTitle), { timeout: 70_000 }).toBe(true);
    await page.goto(`/blog/${post.id}`);
    await expect(page.getByRole("heading", { level: 1, name: newTitle })).toBeVisible();
    await expect(page.getByText("New body of the edited post")).toBeVisible();
  } finally {
    await deletePost(author.api, post.id);
  }
});

// BL-23. source: WB BLG-04 scenario 3 "Another user editing/deleting is refused" (code not in source: Q0);
// BLG-02 scenario 5 "Opening a draft of another user is refused".
test("BL-23 another user gets the not-found page on someone's edit page and 403 from the API; a draft of another user is not readable", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  const author = await newActor(playwright, baseURL!, token("bl23a"));
  const other = await newActor(playwright, baseURL!, token("bl23b"));
  const post = await createPost(author.api, { title: `BL-23 ${token("p")}` });
  const draft = await createPost(author.api, { title: `BL-23 draft ${token("d")}`, status: "draft" });
  try {
    await loginPageAs(page, other);
    const res = await page.goto(`/my/posts/${post.id}/edit`);
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We can’t find that page" })).toBeVisible();
    expect((await other.api.patch(`/api/posts/${post.id}`, { data: { title: "hijack", body: "b", status: "published", tags: [] } })).status()).toBe(403);
    expect((await other.api.delete(`/api/posts/${post.id}`)).status()).toBe(403);
    expect((await getPost(author.api, post.id)).title).toBe(post.title);

    expect((await other.api.get(`/api/posts/${draft.id}`)).status()).toBe(404);
    expect((await page.goto(`/blog/${draft.id}`))?.status()).toBe(404);
  } finally {
    await deletePost(author.api, post.id);
    await deletePost(author.api, draft.id);
  }
});

// BL-24. source: WB BLG-13 (Bonus) "allow an author to attach an itinerary to a post"; Desc §8.9 PATCH /api/posts/:id/itinerary.
// Which itineraries may be attached and how a private one shows to readers: UNSPECIFIED in the sources (Q0): the test records
// what happens and only requires that a reader never sees a private itinerary.
test("BL-24 an author attaches a public itinerary in the editor: the post page shows it, the edit page remembers it, a stranger cannot attach", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  test.setTimeout(150_000);
  const author = await newActor(playwright, baseURL!, token("bl24a"));
  const stranger = await newActor(playwright, baseURL!, token("bl24b"));
  const visitor = await guest(playwright, baseURL!);
  const itTitle = `BL-24 trip ${token("i")}`;
  const privTitle = `BL-24 private ${token("v")}`;
  const made: string[] = [];
  const make = async (title: string, visibility: "public" | "private") => {
    const created = await author.api.post("/api/itineraries", { data: { title, countryCodes: ["EG"], startDate: "2027-06-01" } });
    expect(created.status()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    made.push(id);
    expect((await author.api.post(`/api/itineraries/${id}/days`, { data: { cityId: "cairo", notes: "BL-24 day" } })).status()).toBe(201);
    if (visibility === "public") expect((await author.api.patch(`/api/itineraries/${id}`, { data: { visibility } })).status()).toBe(200);
    return id;
  };
  let postId = "";
  try {
    const publicId = await make(itTitle, "public");
    const privateId = await make(privTitle, "private");
    await loginPageAs(page, author);

    await page.goto(`/my/posts/new?itineraryId=${publicId}`); // "Write about this trip" preselects it
    const picker = page.getByRole("combobox", { name: /Attach an itinerary/ });
    await expect(picker).toContainText(itTitle);
    await titleBox(page).fill(`BL-24 ${token("p")}`);
    await bodyBox(page).fill("A post about a trip.");
    await publish(page).click();
    await expect(page).toHaveURL(/\/blog\/[0-9a-f]{24}$/);
    postId = idFromUrl(page.url());
    expect((await getPost(author.api, postId)).itineraryId).toBe(publicId);
    await expect(page.getByRole("heading", { level: 2, name: "Itinerary" })).toBeVisible();
    await expect(page.getByRole("link", { name: new RegExp(itTitle) }).first()).toHaveAttribute("href", `/itineraries/${publicId}`);

    await page.goto(`/my/posts/${postId}/edit`);
    await expect(page.getByRole("combobox", { name: /Attach an itinerary/ })).toContainText(itTitle);

    // detach in the editor
    await page.getByRole("combobox", { name: /Attach an itinerary/ }).click();
    await page.getByRole("option", { name: "No itinerary" }).click();
    await publish(page).click();
    await expect(page).toHaveURL(`/blog/${postId}`);
    await expect.poll(async () => (await getPost(author.api, postId)).itineraryId).toBeNull();

    // a stranger cannot attach, a private itinerary is never shown to readers (the code the API answers for it is Q0)
    expect((await stranger.api.patch(`/api/posts/${postId}/itinerary`, { data: { itineraryId: publicId } })).status()).toBe(403);
    const attachPrivate = await author.api.patch(`/api/posts/${postId}/itinerary`, { data: { itineraryId: privateId } });
    expect([200, 400, 403, 404], "attaching a private itinerary: not in source (Q0)").toContain(attachPrivate.status());
    const reader = await (await visitor.get(`/api/posts/${postId}`)).json();
    expect(JSON.stringify(reader)).not.toContain(privTitle);
    await page.context().clearCookies();
    await page.goto(`/blog/${postId}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(privTitle)).toHaveCount(0);
  } finally {
    if (postId) await deletePost(author.api, postId);
    for (const id of made) await author.api.delete(`/api/itineraries/${id}`);
  }
});

// BL-26. source: WB GEN-16 "responsive across desktop, tablet, and mobile ... prevent common input errors"; the page-by-page
// overflow check at 375/768/1440 is responsive.spec.ts:87 (blog rows 88-91, my/posts rows 122-124). Here: the comment box and the editor
// can really be used at 375 px (type, send, no sideways scroll).
test("BL-26 at 375 px a user can comment on a post and write a draft in the editor without sideways scrolling", async ({ page, playwright, baseURL }) => {
  desktopOnly();
  await page.setViewportSize({ width: 375, height: 812 });
  const author = await newActor(playwright, baseURL!, token("bl26a"));
  const reader = await newActor(playwright, baseURL!, token("bl26b"));
  const post = await createPost(author.api, { title: `BL-26 ${token("p")}` });
  const noSideScroll = async () => expect(await sidewaysOverflow(page), "page wider than the 375 px screen: the culprits are listed").toBeNull();
  let draftId = "";
  try {
    await loginPageAs(page, reader);
    await page.goto(`/blog/${post.id}`);
    await page.getByRole("textbox", { name: "Add a comment" }).fill("Typed on a phone");
    await page.getByRole("button", { name: "Post comment" }).click();
    await expect(page.getByRole("region", { name: /^Comments/ }).getByRole("listitem")).toHaveCount(1);
    await noSideScroll();

    await page.goto("/my/posts/new");
    await titleBox(page).fill(`BL-26 draft ${token("d")}`);
    await bodyBox(page).fill("Written on a phone");
    await addTag(page, "phone");
    await noSideScroll();
    await draftButton(page).click();
    await expect(page).toHaveURL(/\/my\/posts\/[0-9a-f]{24}\/edit$/);
    draftId = idFromUrl(page.url());
    await noSideScroll();
  } finally {
    await deletePost(author.api, post.id);
    if (draftId) await deletePost(reader.api, draftId);
  }
});

// BL-36. source: WB BLG-01 "allow a registered user to create a post"; ACC-11 "unauthorised ... resources are rejected with 403";
// the role table of the sources does not name moderators or the admin for posts (Q-p7-bl-1): the observed behavior is recorded:
// the three roles get /forbidden on the author pages and 403 from POST /api/posts.
for (const who of ["admin", "airline", "hotel"] as const) {
  test(`BL-36 ${who} on /my/posts and /my/posts/new gets /forbidden and POST /api/posts answers 403`, async ({ page }) => {
    if (who === "admin") await loginAsAdmin(page);
    else await loginAsDemo(page, who === "airline" ? "demo.airline@yallaway.local" : "demo.hotel.cairo@yallaway.local");
    for (const path of ["/my/posts", "/my/posts/new"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/forbidden$/);
      await expect(page.getByRole("heading", { level: 1, name: "This page isn’t for your account" })).toBeVisible();
    }
    expect((await page.request.post("/api/posts", { data: { title: "t", body: "b", status: "draft" } })).status()).toBe(403);
    expect((await page.request.get("/api/posts/mine?page=1")).status()).toBe(403);
  });
}
