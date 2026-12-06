// A-B29 (last): deactivate the account. Uses a dedicated fresh account, not the main test account.
import { test, expect, register, apiLogin, formLogin, dayAt, OUT } from "./fixtures";
import { makeFlight, ECO, paidFlight } from "./tx";

test("A-B29 deactivate: refused with an upcoming booking, works after cancelling; content hidden, comment shows Deleted user", async ({ page, browser, baseURL, ev }) => {
  test.setTimeout(6 * 60_000);
  const a = await register(page.request, "deact");
  await apiLogin(page.request, a.email, a.password);
  const me = (await (await page.request.get("/api/users/me")).json()) as { id: string; name?: string; fullName?: string };

  // before: a published post, a public itinerary, a comment on another user's post
  const post = await page.request.post("/api/posts", { data: { title: "Tester A farewell post", body: "A short post written before deactivating this account.", status: "published", tags: ["testing"] } });
  expect(post.status(), `post: ${await post.text()}`).toBe(201);
  const postId = ((await post.json()) as { id: string }).id;
  const it = await page.request.post("/api/itineraries", { data: { title: "Tester A public trip", countryCodes: ["EG"], startDate: dayAt(90) } });
  expect(it.status(), `itinerary: ${await it.text()}`).toBe(201);
  const itId = ((await it.json()) as { id: string }).id;
  const pub = await page.request.patch(`/api/itineraries/${itId}`, { data: { visibility: "public" } });
  expect(pub.ok(), `public: ${await pub.text()}`).toBe(true);
  const posts = (await (await page.request.get("/api/posts?page=1")).json()) as { items: { id: string; author?: { id: string } }[] };
  const otherPost = posts.items.find((p) => p.id !== postId && p.author?.id !== me.id)!;
  expect(otherPost, "another user's post").toBeTruthy();
  const cm = await page.request.post(`/api/posts/${otherPost.id}/comments`, { data: { text: "Comment from Tester A before deactivating." } });
  expect(cm.status(), `comment: ${await cm.text()}`).toBe(201);
  // check they are visible as a guest first
  const guest = await browser.newContext({ baseURL });
  const g = await guest.newPage();
  await g.goto(`/blog/${postId}`);
  await expect(g.getByRole("main")).toContainText("Tester A farewell post");
  await g.goto(`/itineraries/${itId}`);
  await expect(g.getByRole("main")).toContainText("Tester A public trip");
  ev.note("before: post, public itinerary (seen by a guest) and a comment on another user's post created (setup through the API)");
  ev.note("own review: optional, not done (no own Completed stay possible within one day)");

  // an upcoming confirmed booking blocks deactivation
  const f = await makeFlight("CAI", "DXB", 30, [ECO(20, 15000)]);
  const b = await paidFlight(page.request, f);
  await page.goto("/account");
  await page.getByRole("button", { name: "Deactivate account" }).click();
  const dlg = page.getByRole("alertdialog");
  await expect(dlg).toContainText("Deactivate your account?");
  await dlg.getByRole("button", { name: "Deactivate account" }).click();
  const err = page.locator("[data-sonner-toast][data-type=error]").first();
  await expect(err).toBeVisible();
  ev.note(`with upcoming booking ${b.reference}: refused - "${(await err.innerText()).trim()}"`);
  await page.screenshot({ path: `${OUT}/A-B29-refused.png` });
  await dlg.getByRole("button", { name: "Keep my account" }).click().catch(() => {});

  // cancel it, then deactivation works
  await page.goto(`/bookings/flights/${b.id}`);
  await page.getByRole("button", { name: "Cancel booking" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel booking" }).click();
  await expect(page.getByText("Booking cancelled").first()).toBeVisible({ timeout: 30_000 });
  await page.goto("/account");
  await page.getByRole("button", { name: "Deactivate account" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate account" }).click();
  await expect(page.getByText("Your account has been deactivated")).toBeVisible();
  await page.screenshot({ path: `${OUT}/A-B29-deactivated.png` });
  ev.note("after cancelling the booking: \"Your account has been deactivated\"");

  // can no longer log in
  await page.goto("/login");
  await formLogin(page, a.email, a.password);
  const al = page.getByRole("alert").and(page.locator(":not(#__next-route-announcer__)")).first();
  await expect(al).toBeVisible();
  ev.note(`login afterwards: "${(await al.innerText()).trim()}"`);
  await expect(page).not.toHaveURL(/\/home/);
  await page.screenshot({ path: `${OUT}/A-B29-login.png` });

  // as a guest (a fresh browser, nothing cached): post and itinerary gone, also from the author page; comment shows Deleted user
  const guest2 = await browser.newContext({ baseURL });
  const g2 = await guest2.newPage();
  ev.use(g2);
  const apiPost = (await g2.request.get(`/api/posts/${postId}`)).status();
  const apiIt = (await g2.request.get(`/api/itineraries/public/${itId}`)).status();
  const inList = ((await (await g2.request.get("/api/posts?page=1")).json()) as { items: { id: string }[] }).items.some((p) => p.id === postId);
  await g2.goto(`/blog/${postId}`);
  await g2.waitForLoadState("networkidle");
  const postGone = !(await g2.getByRole("main").innerText()).includes("Tester A farewell post");
  await g2.screenshot({ path: `${OUT}/A-B29-post.png` });
  await g2.goto(`/itineraries/${itId}`);
  await g2.waitForLoadState("networkidle");
  const itGone = !(await g2.getByRole("main").innerText()).includes("Tester A public trip");
  await g2.screenshot({ path: `${OUT}/A-B29-itinerary.png` });
  await g2.goto(`/authors/${me.id}`);
  const authorTxt = await g2.getByRole("main").innerText();
  await g2.screenshot({ path: `${OUT}/A-B29-author.png` });
  await g2.goto(`/blog/${otherPost.id}`);
  const c = g2.getByText("Comment from Tester A before deactivating.").first();
  await c.scrollIntoViewIfNeeded();
  const block = c.locator("xpath=ancestor::*[self::li or self::article][1]");
  const by = (await block.innerText()).replace(/\s+/g, " ");
  ev.note(`post ${postId}: API ${apiPost}, in public list ${inList}, page hides it ${postGone} (A-B29-post.png); itinerary ${itId}: API ${apiIt}, page hides it ${itGone} (A-B29-itinerary.png); author page lists the post: ${authorTxt.includes("Tester A farewell post")}; comment block: "${by.slice(0, 120)}"`);
  // the earlier guest window (it had opened both pages before): does it still show them?
  await g.goto(`/blog/${postId}`);
  ev.note(`the first guest window, reloading the post: ${(await g.getByRole("main").innerText()).includes("Tester A farewell post") ? "still shows it" : "gone"}`);
  expect(postGone).toBe(true);
  expect(itGone).toBe(true);
  expect(authorTxt).not.toContain("Tester A farewell post");
  expect(by).toContain("Deleted user");
});
