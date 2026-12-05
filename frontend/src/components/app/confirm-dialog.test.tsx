// ConfirmDialog (GEN-03): the description can hold blocks, e.g. the RefundPreview of FLT-26 / HTL-21.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ConfirmDialog } from "./confirm-dialog";
import { Button } from "@/components/ui/button";

afterEach(cleanup);

// source: refund-preview.tsx header - "Put it inside the ConfirmDialog description" (FLT-26, HTL-21); valid HTML (no block inside <p>)
test("a block description (a section) is not put inside a paragraph", async () => {
  render(
    <ConfirmDialog
      trigger={<Button>Open</Button>}
      title="Cancel this booking?"
      description={<section aria-label="Refund">Refund: $190.00</section>}
      confirmLabel="Cancel booking"
      onConfirm={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  const section = (await screen.findByRole("alertdialog")).querySelector("section")!;
  expect(section.closest("p")).toBeNull();
  expect(section.parentElement!.tagName).toBe("DIV");
});

// source: MASTER.md section 9 - "Worried, hands up | Confirm dialogs | Are you sure? No take-backs!"
test("a destructive confirmation shows So3ad worried with her line", async () => {
  render(
    <ConfirmDialog trigger={<Button>Open</Button>} title="Delete this post?" description="It is gone for good." confirmLabel="Delete" onConfirm={() => {}} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  const dialog = await screen.findByRole("alertdialog");

  expect(dialog.querySelector('svg[data-pose="worried"]')).not.toBeNull();
  expect(dialog.textContent).toContain("“Are you sure? No take-backs!”");
});

// source: MASTER.md section 9 lists confirm dialogs for delete/cancel only (GEN-03 destructive actions)
test("a non-destructive confirmation has no worried So3ad", async () => {
  render(
    <ConfirmDialog trigger={<Button>Open</Button>} title="Publish?" description="Everyone can see it." confirmLabel="Publish" tone="default" onConfirm={() => {}} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  const dialog = await screen.findByRole("alertdialog");

  expect(dialog.querySelector("svg[data-pose]")).toBeNull();
});

// source: Requirements UPDATED.xlsx Mandatory GEN-03 "The system shall ask for confirmation before destructive
// actions (delete, cancel)": nothing happens until the user confirms. Button labels given by the caller; the default
// cancel label "Go back": not in source (Q0).
function renderDialog(onConfirm: () => void | Promise<void>, cancelLabel?: string) {
  render(
    <ConfirmDialog
      trigger={<Button>Open</Button>}
      title="Delete this post?"
      description="It is gone for good."
      confirmLabel="Delete"
      cancelLabel={cancelLabel}
      onConfirm={onConfirm}
    />,
  );
}

test("opening the dialog does not run the action", async () => {
  const onConfirm = vi.fn();
  renderDialog(onConfirm);

  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  await screen.findByRole("alertdialog");

  expect(onConfirm).not.toHaveBeenCalled();
});

test("Confirm runs the action once and closes the dialog", async () => {
  const onConfirm = vi.fn();
  renderDialog(onConfirm);
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  await screen.findByRole("alertdialog");

  fireEvent.click(screen.getByRole("button", { name: "Delete" }));

  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

test("Cancel closes the dialog and never runs the action", async () => {
  const onConfirm = vi.fn();
  renderDialog(onConfirm, "Keep it");
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  await screen.findByRole("alertdialog");

  fireEvent.click(screen.getByRole("button", { name: "Keep it" }));

  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(onConfirm).not.toHaveBeenCalled();
});

test("the cancel button says Go back when the caller gives no label (Q0)", async () => {
  renderDialog(vi.fn());
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  await screen.findByRole("alertdialog");

  expect(screen.getByRole("button", { name: "Go back" })).toBeTruthy();
});

test("if the action fails the dialog stays open so the user can retry or back out", async () => {
  const onConfirm = vi.fn().mockRejectedValue(new Error("network"));
  renderDialog(onConfirm);
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  await screen.findByRole("alertdialog");

  fireEvent.click(screen.getByRole("button", { name: "Delete" }));

  await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  await waitFor(() => expect((screen.getByRole("button", { name: "Go back" }) as HTMLButtonElement).disabled).toBe(false));
  expect(screen.getByRole("alertdialog")).toBeTruthy();
});

test("while the action runs Cancel is disabled and the dialog cannot be closed", async () => {
  let finish: () => void = () => {};
  renderDialog(() => new Promise<void>((resolve) => (finish = resolve)));
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  await screen.findByRole("alertdialog");

  fireEvent.click(screen.getByRole("button", { name: "Delete" }));

  await waitFor(() => expect((screen.getByRole("button", { name: "Go back" }) as HTMLButtonElement).disabled).toBe(true));
  fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  finish();
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});
