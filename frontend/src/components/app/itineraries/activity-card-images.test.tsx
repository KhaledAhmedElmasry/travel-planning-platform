// P-26 activity photos (ITN-12, GEN-08): attach and remove images on an activity.
// Faked: fetch (backend), next/navigation, the toast and the browser's blob URLs.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { ActivityCard } from "./activity-card";

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
  URL.createObjectURL = () => "blob:preview";
  URL.revokeObjectURL = () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// source: Excel UPDATED ITN-12 "attach images to and remove images from an activity"; openapi Activity.images [{id, url}]
const activity = {
  id: "a1", name: "Visit the Giza Pyramids", description: "Guided tour.", images: [] as { id: string; url: string }[],
};
const currencies = [{ value: "USD", label: "USD" }];

function stubFetch(status = 200, message = "Nope") {
  const fetchMock = vi.fn<typeof fetch>(async () =>
    new Response(JSON.stringify(status === 200 ? {} : { statusCode: status, message }), { status, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const fileInput = (container: HTMLElement) => container.querySelector('input[type="file"]') as HTMLInputElement;

// source: PDF 8.8 "POST /api/activities/:id/images (ITN-12, GEN-08)"; Excel ITN-12 scenario 1 "attach a JPG and a PNG image"
test("attaching a JPG and a PNG sends one multipart POST per file to the activity's images, then refreshes", async () => {
  const fetchMock = stubFetch();
  const { container } = render(<ActivityCard dayPath="/api/itineraries/it1/days/d1" activity={activity} currencies={currencies} />);
  const jpg = new File(["a"], "pyramids.jpg", { type: "image/jpeg" });
  const png = new File(["b"], "sphinx.png", { type: "image/png" });

  fireEvent.change(fileInput(container), { target: { files: [jpg, png] } });
  await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));

  expect(fetchMock.mock.calls.map(([url, init]) => [String(url), init?.method])).toEqual([
    ["/api/activities/a1/images", "POST"], ["/api/activities/a1/images", "POST"],
  ]);
  const sent = fetchMock.mock.calls.map(([, init]) => (init?.body as FormData).get("image") as File);
  expect(sent.map((f) => f && [f.name, f.type])).toEqual([["pyramids.jpg", "image/jpeg"], ["sphinx.png", "image/png"]]);
  expect(toast.success).toHaveBeenCalledWith("Photos added");
});

// source: Excel GEN-08 "JPG or PNG only": a GIF is refused in the browser, nothing is sent
test("a file that is not JPG or PNG is not uploaded", async () => {
  const fetchMock = stubFetch();
  const { container } = render(<ActivityCard dayPath="/api/itineraries/it1/days/d1" activity={activity} currencies={currencies} />);

  fireEvent.change(fileInput(container), { target: { files: [new File(["x"], "anim.gif", { type: "image/gif" })] } });

  expect(await screen.findByText("anim.gif: only JPG or PNG images are allowed.")).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
});

// not in source (Q0): the toast wording; the requirement only says the backend rule applies (GEN-08)
test("a refused upload shows the backend's message", async () => {
  stubFetch(400, "Only JPG or PNG images are allowed");
  const { container } = render(<ActivityCard dayPath="/api/itineraries/it1/days/d1" activity={activity} currencies={currencies} />);

  fireEvent.change(fileInput(container), { target: { files: [new File(["a"], "p.jpg", { type: "image/jpeg" })] } });

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Only JPG or PNG images are allowed"));
  expect(toast.success).not.toHaveBeenCalled();
});

// source: PDF 8.8 "DELETE /api/activities/:id/images/:imageId (ITN-12)"; Excel ITN-12 scenario 2 "remove an image"
test("removing the second photo, after confirming, sends DELETE for that image id only", async () => {
  const fetchMock = stubFetch();
  const withImages = { ...activity, images: [{ id: "img1", url: "/uploads/1.jpg" }, { id: "img2", url: "/uploads/2.png" }] };
  render(<ActivityCard dayPath="/api/itineraries/it1/days/d1" activity={withImages} currencies={currencies} />);

  fireEvent.click(screen.getByRole("button", { name: "Remove photo 2" }));
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove photo" }));
  await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));

  expect(fetchMock.mock.calls.map(([url, init]) => [String(url), init?.method])).toEqual([["/api/activities/a1/images/img2", "DELETE"]]);
  expect(toast.success).toHaveBeenCalledWith("Photo removed");
});

// source: Excel GEN-08 / PDF 6.7 "at most 5 images per activity": with 5 photos attached the add button is gone
test("an activity with 5 photos offers no more room to add one", () => {
  const five = { ...activity, images: [1, 2, 3, 4, 5].map((n) => ({ id: `img${n}`, url: `/uploads/${n}.jpg` })) };
  render(<ActivityCard dayPath="/api/itineraries/it1/days/d1" activity={five} currencies={currencies} />);

  expect(screen.getByText(/^5 of 5/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Photos" })).toBeNull();
});

test("an activity with 4 photos still offers to add one", () => {
  const four = { ...activity, images: [1, 2, 3, 4].map((n) => ({ id: `img${n}`, url: `/uploads/${n}.jpg` })) };
  render(<ActivityCard dayPath="/api/itineraries/it1/days/d1" activity={four} currencies={currencies} />);

  expect(screen.getByRole("button", { name: "Photos" })).toBeTruthy();
});
