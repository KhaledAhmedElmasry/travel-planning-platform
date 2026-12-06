// ImageUploader (GEN-08): JPG or PNG, up to 5 MB each, up to `max` images (5 per hotel / post / activity,
// 1 logo per airline); "Uploads outside these limits are rejected with an error."
// The wording of the messages is not in source (Q0); the rule each message reports is.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ImageUploader } from "./image-uploader";

const MB = 1024 * 1024;
const file = (name: string, type: string, size = 10) => new File([new Uint8Array(size)], name, { type });

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

function setup(props: Partial<Parameters<typeof ImageUploader>[0]> = {}) {
  const onAdd = vi.fn(() => Promise.resolve());
  const { container } = render(<ImageUploader max={5} onAdd={onAdd} {...props} />);
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  const choose = (files: File[]) => fireEvent.change(input, { target: { files } });
  return { onAdd, choose };
}

// source: GEN-08 "JPG or PNG format"
test("a JPG and a PNG are accepted and passed on without an error", async () => {
  const { onAdd, choose } = setup();
  const jpg = file("a.jpg", "image/jpeg");
  const png = file("b.png", "image/png");
  choose([jpg, png]);
  await waitFor(() => expect(onAdd).toHaveBeenCalledWith([jpg, png]));
  expect(screen.queryByRole("alert")).toBeNull();
});

// source: GEN-08 "JPG or PNG format ... Uploads outside these limits are rejected with an error"
test("a GIF is rejected with an error and not passed on", () => {
  const { onAdd, choose } = setup({ noun: "logo", max: 1 });
  choose([file("logo.gif", "image/gif")]);
  expect(screen.getByRole("alert").textContent).toBe("logo.gif: only JPG or PNG images are allowed.");
  expect(onAdd).not.toHaveBeenCalled();
});

// source: GEN-08 "up to 5 MB each": 5 MB is accepted, one byte more is rejected with an error
test("a PNG of exactly 5 MB is accepted", async () => {
  const { onAdd, choose } = setup();
  const exact = file("exact.png", "image/png", 5 * MB);
  choose([exact]);
  await waitFor(() => expect(onAdd).toHaveBeenCalledWith([exact]));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a PNG over 5 MB is rejected with an error and not passed on", () => {
  const { onAdd, choose } = setup();
  choose([file("big.png", "image/png", 5 * MB + 1)]);
  expect(screen.getByRole("alert").textContent).toBe("big.png: larger than 5 MB.");
  expect(onAdd).not.toHaveBeenCalled();
});

// source: GEN-08 "up to 5 images per ... hotel": the 6th is rejected with an error, the first 5 are kept
test("six chosen photos: the first five are passed on and an error says the extra one was not added", async () => {
  const { onAdd, choose } = setup({ max: 5 });
  const files = Array.from({ length: 6 }, (_, i) => file(`p${i}.png`, "image/png"));
  choose(files);
  await waitFor(() => expect(onAdd).toHaveBeenCalledWith(files.slice(0, 5)));
  expect(screen.getByRole("alert").textContent).toBe("Only 5 photos allowed; extra files were not added.");
});

// source: GEN-08 "1 logo per airline"
test("two chosen logos: only the first is passed on and an error says the extra one was not added", async () => {
  const { onAdd, choose } = setup({ max: 1, noun: "logo" });
  const a = file("a.png", "image/png");
  choose([a, file("b.png", "image/png")]);
  await waitFor(() => expect(onAdd).toHaveBeenCalledWith([a]));
  expect(screen.getByRole("alert").textContent).toBe("Only 1 logo allowed; extra files were not added.");
});

// source: GEN-08 "up to 5 images": with 5 already stored no more can be added
test("with the maximum already stored there is no Add button and the count shows 5 of 5", () => {
  const existing = Array.from({ length: 5 }, (_, i) => ({ id: `i${i}`, url: `/u/${i}.png` }));
  setup({ max: 5, existing });
  expect(screen.queryByRole("button", { name: /Add photo/ })).toBeNull();
  expect(screen.getByText(/5 of 5/)).toBeTruthy();
});

// Not in source (Q0): a failed upload tells the user instead of failing silently
test("when passing the files on fails, an error asks to try again", async () => {
  const { choose } = setup({ onAdd: vi.fn(() => Promise.reject(new Error("net"))) });
  choose([file("a.png", "image/png")]);
  expect((await screen.findByRole("alert")).textContent).toBe("We couldn't upload the photo. Try again.");
});

// Not in source (Q0): a valid choice after a rejected one clears the earlier error
test("a following valid choice clears the earlier error", async () => {
  const { onAdd, choose } = setup();
  choose([file("logo.gif", "image/gif")]);
  expect(screen.getByRole("alert")).toBeTruthy();
  choose([file("ok.png", "image/png")]);
  await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("alert")).toBeNull();
});
