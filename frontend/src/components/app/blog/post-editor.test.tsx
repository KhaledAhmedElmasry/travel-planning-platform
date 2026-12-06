// P-34 post editor (BLG-01, BLG-04, BLG-08, BLG-10, BLG-13). Only fetch, the router, the toast and the browser's
// blob URLs are faked. Request field names (title, body, tags, status, image, itineraryId) are the openapi contract.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import type { ItinerarySummary } from "@/components/app/shared/itinerary-card";
import { PostEditor, type EditablePost } from "./post-editor";

// jsdom lacks these browser APIs; the Radix select and the image previews need them (not our code).
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
  Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const POST: EditablePost = {
  id: "p1",
  title: "Old title",
  body: "Old body",
  tags: ["cairo"],
  images: [{ id: "img1", url: "/uploads/img1.png" }],
  status: "draft",
};
const ITINERARIES = [{ id: "it1", title: "Nile trip", startDate: "2027-03-01", numberOfDays: 3 }] as unknown as ItinerarySummary[];

const ok = (body: unknown = {}) => new Response(JSON.stringify(body), { status: 200 });
const refused = (status: number, message: string, fieldErrors?: { field: string; messages: string[] }[]) =>
  new Response(JSON.stringify({ statusCode: status, error: "x", message, fieldErrors }), { status });

/** Answers by "METHOD path"; anything else succeeds. Creating a post gives id "p9". */
function stubFetch(answers: Record<string, () => Response | Promise<Response>> = {}) {
  const calls: { key: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const key = `${init.method ?? "GET"} ${url}`;
      calls.push({ key, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
      if (answers[key]) return answers[key]();
      if (init.method === "DELETE") return new Response(null, { status: 204 });
      return ok({ id: url === "/api/posts" ? "p9" : "imgNew", url: "/uploads/new.png" });
    }),
  );
  return { calls, keys: () => calls.map((c) => c.key), bodyOf: (key: string) => calls.find((c) => c.key === key)?.body };
}

const newPost = () => render(<PostEditor itineraries={ITINERARIES} />);
const editPost = (over: Partial<EditablePost> = {}, itineraries = ITINERARIES) =>
  render(<PostEditor post={{ ...POST, ...over }} itineraries={itineraries} />);

const box = (name: RegExp) => screen.getByRole("textbox", { name }) as HTMLInputElement;
const type = (name: RegExp, value: string) => fireEvent.change(box(name), { target: { value } });
function fill(title = "My trip", body = "It was great") {
  type(/title/i, title);
  type(/body/i, body);
}
const press = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const publish = () => press(/^publish$/i);
const saveDraft = () => press(/save as draft/i);
function addTag(tag: string) {
  type(/tags/i, tag);
  fireEvent.keyDown(box(/tags/i), { key: "Enter" });
}
function file(name: string, mime = "image/png", size?: number) {
  const f = new File(["x"], name, { type: mime });
  if (size) Object.defineProperty(f, "size", { value: size });
  return f;
}
const choose = (container: HTMLElement, ...files: File[]) =>
  act(async () => {
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files } });
  });
async function pick(option: RegExp) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: /itinerary/i }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
}
/** Presses the confirming (or backing out) button of the open dialog. */
async function inDialog(name: RegExp) {
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name }));
}
const describedText = (el: HTMLElement) =>
  (el.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
const saved = () => waitFor(() => expect(toast.success).toHaveBeenCalled());

// ---- fixes of 29 Nov ----

// source: user decision 29 Nov (#362 item 1): browser Back after Publish must not show the old post; BLG-04
test("publishing drops the old copy of the pages kept by the browser", async () => {
  stubFetch();
  editPost();
  fill("New title", "New body");
  publish();
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/blog/p1"));
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

// source: user decision 29 Nov (#362 item 1): no stale images after adding one; BLG-10
test("adding an image to a saved post drops the old copy of the page", async () => {
  stubFetch();
  const { container } = editPost();
  await choose(container, file("a.png"));
  await saved();
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

// source: user decision 29 Nov (#362 item 1): no stale images, also when only the first of two images was accepted; BLG-10
test("adding two images of which the second is refused still drops the old copy of the page", async () => {
  let n = 0;
  stubFetch({ "POST /api/posts/p1/images": () => (n++ === 0 ? ok({ id: "i9", url: "/uploads/9.png" }) : refused(400, "Too many")) });
  const { container } = editPost();
  await choose(container, file("a.png"), file("b.png"));
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

// source: user decision 29 Nov (#362 item 1): no stale images after removing one; BLG-10
test("removing an image of a saved post drops the old copy of the page", async () => {
  stubFetch();
  editPost();
  press(/^remove image$/i);
  await inDialog(/^remove image$/i);
  await saved();
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

// source: user decision 29 Nov (#362 item 2): nothing can be typed or added while saving; GEN-16 "prevent common input errors"
test("the fields and the images cannot be changed while the post is being saved, and can again after", async () => {
  let finish!: (r: Response) => void;
  stubFetch({ "PATCH /api/posts/p1": () => new Promise((resolve) => (finish = resolve)) });
  editPost();
  const controls = [
    box(/title/i),
    box(/body/i),
    box(/tags/i),
    screen.getByRole("button", { name: /^images$/i }),
    screen.getByRole("button", { name: /^remove image$/i }),
  ];
  saveDraft();
  expect(controls.map((c) => c.matches(":disabled"))).toEqual([true, true, true, true, true]);
  await act(async () => finish(ok()));
  await saved();
  expect(controls.map((c) => c.matches(":disabled"))).toEqual([false, false, false, false, false]);
});

// source: user decision 29 Nov (#362 item 4): no itinerary request on a new post when nothing was chosen
test("a new post without a chosen itinerary sends only POST /api/posts", async () => {
  const net = stubFetch();
  newPost();
  fill();
  publish();
  await saved();
  expect(net.keys()).toEqual(["POST /api/posts"]);
});

// source: user decision 29 Nov (#362 item 5): an attached itinerary can be removed even with 0 itineraries
test("with no itineraries left, the attached itinerary of a post can still be removed", async () => {
  const net = stubFetch();
  editPost({}, []);
  expect((screen.getByRole("combobox", { name: /itinerary/i }) as HTMLButtonElement).disabled).toBe(false);
  await pick(/^no itinerary$/i);
  saveDraft();
  await saved();
  expect(net.bodyOf("PATCH /api/posts/p1/itinerary")).toEqual({ itineraryId: null });
});

// source: user decision 29 Nov (#362 item 6); GEN-16 "understandable error messages"
test("when an image of a new post is refused, the backend's message is shown", async () => {
  stubFetch({ "POST /api/posts/p9/images": () => refused(400, "The file is not a real image") });
  const { container } = newPost();
  fill();
  await choose(container, file("a.png"));
  publish();
  await waitFor(() => expect(router.push).toHaveBeenCalled());
  expect(toast.error.mock.calls.flat().join(" ")).toContain("The file is not a real image");
});

// ---- behaviour kept ----

// source: Excel BLG-01 "required title and body"; GEN-02 "field-level validation messages on all forms"
test.each([
  ["title", "", "text"],
  ["title", "   ", "text"],
  ["body", "Title", ""],
  ["body", "Title", "  \n "],
])("an empty %s (%j / %j) is refused at that field and nothing is sent", (field, title, text) => {
  const net = stubFetch();
  newPost();
  fill(title, text);
  publish();
  expect(box(new RegExp(field, "i")).getAttribute("aria-invalid")).toBe("true");
  expect(net.keys()).toEqual([]);
});

// source: Excel BLG-01 "save it as Draft or Publish"; PDF section 8 "POST /api/posts BLG-01"
test.each([
  ["published", publish],
  ["draft", saveDraft],
])("a new post is created as %s", async (status, save) => {
  const net = stubFetch();
  newPost();
  fill();
  addTag("cairo");
  save();
  await saved();
  expect(net.bodyOf("POST /api/posts")).toEqual({ title: "My trip", body: "It was great", tags: ["cairo"], status });
});

// source: Excel BLG-04 "edit ... their own posts", BLG-08 "edit them later"; PDF section 8 "PATCH /api/posts/:id BLG-04, BLG-08"
test.each([
  ["published", publish],
  ["draft", saveDraft],
])("editing a post sends the new title, body and tags as %s", async (status, save) => {
  const net = stubFetch();
  editPost();
  fill("New title", "New body");
  press(/^remove cairo$/i);
  addTag("giza");
  save();
  await saved();
  expect(net.keys()).toEqual(["PATCH /api/posts/p1"]);
  expect(net.bodyOf("PATCH /api/posts/p1")).toEqual({ title: "New title", body: "New body", tags: ["giza"], status });
});

// source: user decision 29 Nov (#362): "Save as draft" stays on a published post
test("a published post can be saved as a draft", async () => {
  const net = stubFetch();
  editPost({ status: "published" });
  saveDraft();
  await saved();
  expect(net.bodyOf("PATCH /api/posts/p1")).toMatchObject({ status: "draft" });
});

// source: GEN-02 "field-level validation messages on all forms"; GEN-16 "understandable error messages"
test("field errors of the backend are shown at their fields, a tag's error under Tags", async () => {
  stubFetch({
    "POST /api/posts": () =>
      refused(400, "Validation failed", [
        { field: "title", messages: ["title is bad"] },
        { field: "body", messages: ["body is bad"] },
        { field: "tags.1", messages: ["tag is bad"] },
      ]),
  });
  newPost();
  fill();
  publish();
  await waitFor(() => expect(box(/title/i).getAttribute("aria-invalid")).toBe("true"));
  expect(describedText(box(/title/i))).toContain("title is bad");
  expect(describedText(box(/body/i))).toContain("body is bad");
  expect(describedText(box(/tags/i))).toContain("tag is bad");
  expect(router.push).not.toHaveBeenCalled();
});

// source: Excel BLG-08 "up to 5 tags"
test("a sixth tag cannot be added", async () => {
  const net = stubFetch();
  newPost();
  fill();
  ["a", "b", "c", "d", "e", "f"].forEach(addTag);
  publish();
  await saved();
  expect((net.bodyOf("POST /api/posts") as { tags: string[] }).tags).toEqual(["a", "b", "c", "d", "e"]);
});

// source: Excel BLG-08 "max 30 characters each"
test("a tag is at most 30 characters", () => {
  newPost();
  expect(box(/tags/i).maxLength).toBe(30);
});

// source: Excel GEN-08 "JPG or PNG format, up to 5 MB each ... rejected with an error"
test.each([
  ["a GIF", () => file("a.gif", "image/gif")],
  ["a file above 5 MB", () => file("big.png", "image/png", 5 * 1024 * 1024 + 1)],
])("%s is refused with an error and not uploaded", async (_name, make) => {
  const net = stubFetch();
  const { container } = editPost();
  await choose(container, make());
  expect(screen.getByRole("alert").textContent).not.toBe("");
  expect(net.keys()).toEqual([]);
});

// source: Excel GEN-08 "JPG or PNG format, up to 5 MB each"
test.each([
  ["a JPG", () => file("a.jpg", "image/jpeg")],
  ["a PNG of exactly 5 MB", () => file("a.png", "image/png", 5 * 1024 * 1024)],
])("%s is uploaded", async (_name, make) => {
  const net = stubFetch();
  const { container } = editPost();
  await choose(container, make());
  await saved();
  expect(net.keys()).toEqual(["POST /api/posts/p1/images"]);
});

// source: Excel GEN-08 "up to 5 images per post ... rejected with an error"
test("only 5 images per post are accepted", async () => {
  const net = stubFetch();
  const { container } = editPost({ images: [1, 2, 3, 4].map((n) => ({ id: `i${n}`, url: `/uploads/${n}.png` })) });
  await choose(container, file("a.png"), file("b.png"));
  await saved();
  expect(net.keys()).toEqual(["POST /api/posts/p1/images"]);
  expect(screen.getByRole("alert").textContent).not.toBe("");
});

// source: Excel BLG-10 "attach images to a post"; PDF section 8 "POST /api/posts/:id/images BLG-10, GEN-08" (field name: openapi)
test("the images of a new post are sent after it is created, one request per image", async () => {
  const net = stubFetch();
  const { container } = newPost();
  fill();
  await choose(container, file("a.png"), file("b.png"));
  expect(net.keys()).toEqual([]);
  publish();
  await saved();
  expect(net.keys()).toEqual(["POST /api/posts", "POST /api/posts/p9/images", "POST /api/posts/p9/images"]);
  const sent = net.calls.slice(1).map((c) => [...(c.body as FormData).entries()].map(([field, f]) => [field, (f as File).name]));
  expect(sent).toEqual([[["image", "a.png"]], [["image", "b.png"]]]);
});

// source: Excel BLG-10 "and remove them"; GEN-03 "ask for confirmation before destructive actions"; PDF section 8 DELETE image row
test("removing an image asks first", async () => {
  const net = stubFetch();
  editPost();
  press(/^remove image$/i);
  await screen.findByRole("alertdialog");
  expect(net.keys()).toEqual([]);
  await inDialog(/^remove image$/i);
  await saved();
  expect(net.keys()).toEqual(["DELETE /api/posts/p1/images/img1"]);
});

// source: GEN-03 (backing out of the confirmation deletes nothing)
test("backing out of removing an image sends nothing", async () => {
  const net = stubFetch();
  editPost();
  press(/^remove image$/i);
  await inDialog(/go back/i);
  expect(net.keys()).toEqual([]);
});

// source: Excel GEN-16 "prevent common input errors" (a double click must not create two posts)
test("a double click on Publish creates one post", async () => {
  const net = stubFetch();
  newPost();
  fill();
  const button = screen.getByRole("button", { name: /^publish$/i });
  fireEvent.click(button);
  fireEvent.click(button);
  await saved();
  expect(net.keys().filter((key) => key === "POST /api/posts")).toHaveLength(1);
});

// source: Excel BLG-04 "delete their own posts"; GEN-03; PDF section 8 "DELETE /api/posts/:id BLG-04"
test("deleting the post asks first", async () => {
  const net = stubFetch();
  editPost();
  press(/delete post/i);
  await screen.findByRole("alertdialog");
  expect(net.keys()).toEqual([]);
  await inDialog(/delete post/i);
  await saved();
  expect(net.keys()).toEqual(["DELETE /api/posts/p1"]);
});

// source: GEN-03 (backing out of the confirmation deletes nothing)
test("backing out of deleting the post sends nothing", async () => {
  const net = stubFetch();
  editPost();
  press(/delete post/i);
  await inDialog(/go back/i);
  expect(net.keys()).toEqual([]);
});

// source: Excel BLG-13 "attach an itinerary to a post"; PDF section 8 "PATCH /api/posts/:id/itinerary BLG-13"
test("a chosen itinerary is attached to a new post after it is created", async () => {
  const net = stubFetch();
  newPost();
  fill();
  await pick(/nile trip/i);
  publish();
  await saved();
  expect(net.keys()).toEqual(["POST /api/posts", "PATCH /api/posts/p9/itinerary"]);
  expect(net.bodyOf("PATCH /api/posts/p9/itinerary")).toEqual({ itineraryId: "it1" });
});

// source: user decision 29 Nov (#362): attach, detach and "keep" (openapi: itineraryId null detaches)
test("choosing No itinerary on an existing post detaches it", async () => {
  const net = stubFetch();
  editPost();
  await pick(/^no itinerary$/i);
  saveDraft();
  await saved();
  expect(net.bodyOf("PATCH /api/posts/p1/itinerary")).toEqual({ itineraryId: null });
});

// source: user decision 29 Nov (#362): attach, detach and "keep"
test("keeping the current itinerary sends no itinerary request", async () => {
  const net = stubFetch();
  editPost();
  saveDraft();
  await saved();
  expect(net.keys()).toEqual(["PATCH /api/posts/p1"]);
});

// ---- preselected itinerary (1 Dec) ----

const itinerarySelect = () => screen.getByRole("combobox", { name: /itinerary/i });

// source: Khaled decision 1 Dec 2026: "when a user writes a post from an itinerary, the post editor (P-34,
// /my/posts/new) must preselect that attached itinerary"; Excel BLG-13 "attach an itinerary to a post";
// openapi PATCH /api/posts/{id}/itinerary { itineraryId }
test("a new post opened from one of the author's itineraries has it preselected and attaches it", async () => {
  const net = stubFetch();
  render(<PostEditor itineraries={ITINERARIES} itineraryId="it1" />);
  expect(itinerarySelect().textContent).toContain("Nile trip");
  fill();
  publish();
  await saved();
  expect(net.keys()).toEqual(["POST /api/posts", "PATCH /api/posts/p9/itinerary"]);
  expect(net.bodyOf("PATCH /api/posts/p9/itinerary")).toEqual({ itineraryId: "it1" });
});

// source: Khaled decision 1 Dec 2026 (preselect "that attached itinerary"); Excel BLG-13 actor "Registered User",
// "an author ... attach an itinerary"; openapi PATCH /api/posts/{id}/itinerary "Access: the author, with one of
// their own itineraries". An id that is not one of the author's itineraries leaves the select empty.
test("an id that is not one of the author's itineraries is not preselected and nothing is attached", async () => {
  const net = stubFetch();
  render(<PostEditor itineraries={ITINERARIES} itineraryId="someone-elses" />);
  expect(itinerarySelect().textContent).toBe("No itinerary");
  fill();
  publish();
  await saved();
  expect(net.keys()).toEqual(["POST /api/posts"]);
});

// source: Khaled decision 1 Dec 2026; openapi PATCH /api/posts/{id}/itinerary "one of their own itineraries"
// (when the author's itineraries couldn't be loaded, none is known to be theirs)
test("when the author's itineraries couldn't be loaded, nothing is preselected or attached", async () => {
  const net = stubFetch();
  render(<PostEditor itineraries={null} itineraryId="it1" />);
  expect(itinerarySelect().textContent).toBe("No itinerary");
  fill();
  publish();
  await saved();
  expect(net.keys()).toEqual(["POST /api/posts"]);
});

// source: Khaled decision 1 Dec 2026 (the preselection is P-34 /my/posts/new only); user decision 29 Nov (#362):
// an existing post keeps its itinerary unless another choice is made
test("editing a post ignores the itinerary id and keeps the current itinerary", async () => {
  const net = stubFetch();
  render(<PostEditor post={POST} itineraries={ITINERARIES} itineraryId="it1" />);
  expect(itinerarySelect().textContent).toBe("Keep the current itinerary");
  saveDraft();
  await saved();
  expect(net.keys()).toEqual(["PATCH /api/posts/p1"]);
});

// source: Khaled decision 1 Dec 2026; Excel BLG-13 (attaching is the author's choice, the itinerary is optional)
test("the preselected itinerary can be cleared, and then nothing is attached", async () => {
  const net = stubFetch();
  render(<PostEditor itineraries={ITINERARIES} itineraryId="it1" />);
  await pick(/^no itinerary$/i);
  fill();
  publish();
  await saved();
  expect(net.keys()).toEqual(["POST /api/posts"]);
});

// ---- the attached itinerary of an existing post (F-fe-blog-1) ----

const optionNames = async () => {
  fireEvent.keyDown(itinerarySelect(), { key: "Enter" });
  return (await screen.findAllByRole("option")).map((o) => o.textContent);
};

// source: Bonus BLG-13 "The system shall allow an author to attach an itinerary to a post."; audit F-fe-blog-1
// (GET /api/posts/{id} returns itineraryId, the edit page must show the attached one)
test("editing a post shows its attached itinerary in the picker", async () => {
  stubFetch();
  editPost({ itineraryId: "it1" });
  expect(itinerarySelect().textContent).toContain("Nile trip");
});

// source: Bonus BLG-13; user decision 29 Nov (#362): an existing post keeps its itinerary unless another choice is made
test("saving a post with its attached itinerary unchanged sends no itinerary request", async () => {
  const net = stubFetch();
  editPost({ itineraryId: "it1" });
  saveDraft();
  await saved();
  expect(net.keys()).toEqual(["PATCH /api/posts/p1"]);
});

// source: Bonus BLG-13; user decision 29 Nov (#362): detach (openapi: itineraryId null detaches)
test("the attached itinerary shown in the picker can be detached", async () => {
  const net = stubFetch();
  editPost({ itineraryId: "it1" });
  await pick(/^no itinerary$/i);
  saveDraft();
  await saved();
  expect(net.bodyOf("PATCH /api/posts/p1/itinerary")).toEqual({ itineraryId: null });
});

// source: Bonus BLG-13 "attach an itinerary to a post"
test("a post without an itinerary shows No itinerary, and choosing one attaches it", async () => {
  const net = stubFetch();
  editPost({ itineraryId: null });
  expect(itinerarySelect().textContent).toBe("No itinerary");
  await pick(/nile trip/i);
  saveDraft();
  await saved();
  expect(net.bodyOf("PATCH /api/posts/p1/itinerary")).toEqual({ itineraryId: "it1" });
});

// source: not in source (Q0): when the attachment is known and shown, "Keep the current itinerary" is not offered
test.each(["it1", null])("with the attachment known (%s), the picker offers no 'Keep' choice", async (itineraryId) => {
  stubFetch();
  editPost({ itineraryId });
  expect(await optionNames()).toEqual(["No itinerary", expect.stringMatching(/^Nile trip · /)]);
});

// source: not in source (Q0): an attached itinerary that is not in the author's list (it can't be named) keeps "Keep"
test("an attached itinerary missing from the author's list is kept and sends no itinerary request", async () => {
  const net = stubFetch();
  editPost({ itineraryId: "gone" });
  expect(itinerarySelect().textContent).toBe("Keep the current itinerary");
  saveDraft();
  await saved();
  expect(net.keys()).toEqual(["PATCH /api/posts/p1"]);
});
