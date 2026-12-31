// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Profiler, type ReactNode } from "react";
import { TransactionDeletionProvider } from "@/components/transactions/TransactionDeletionProvider";
import { ToastProvider } from "@/components/ui/Toast";
import { TransactionList } from "@/components/transactions/TransactionList";
import { SwipeableCard } from "@/components/ui/SwipeableCard";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/lib/services/transactions", () => ({
  listTransactionsPaginated: mocks.list,
  deleteTransaction: mocks.remove,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

const rows = [
  { id: "tea", name: "Tea", amount: 10, type: "expense", created_at: 1000 },
  { id: "lunch", name: "Lunch", amount: 30, type: "expense", created_at: 2000 },
];

const frames = new Map<number, FrameRequestCallback>();
let frameId = 0;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  mocks.remove.mockReset();
  mocks.list.mockReset().mockResolvedValue({ data: rows, hasMore: false, nextCursor: null });
});

afterEach(() => {
  cleanup();
  frames.clear();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function paintFrame() {
  const callbacks = [...frames.values()];
  frames.clear();
  act(() => callbacks.forEach((callback) => callback(0)));
}

function expectSettled(row: HTMLElement, offset: string) {
  const card = row.closest<HTMLElement>("[data-no-page-swipe]");
  expect(row.style.transform).toBe(`var(--swipe-drag-transform, translate3d(${offset}, 0, 0))`);
  expect(card?.hasAttribute("data-dragging")).toBe(false);
  expect(card?.style.getPropertyValue("--swipe-drag-transform")).toBe("");
  expect(card?.style.getPropertyValue("--swipe-drag-scale")).toBe("");
  expect(card?.style.getPropertyValue("--swipe-drag-extension")).toBe("");
}

function Session({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <TransactionDeletionProvider userId="user">{children}</TransactionDeletionProvider>
    </ToastProvider>
  );
}

async function renderList() {
  const edit = vi.fn();
  const view = render(<TransactionList userId="user" onTransactionClick={edit} />, {
    wrapper: Session,
  });
  await act(async () => {});
  return { tea: screen.getByRole("button", { name: /Tea/ }), edit, view };
}

function start(row: HTMLElement) {
  Object.defineProperty(row, "offsetWidth", { value: 360, configurable: true });
  row.setPointerCapture = vi.fn();
  fireEvent.pointerDown(row, { isPrimary: true, pointerId: 1, clientX: 300, clientY: 30 });
}

function move(row: HTMLElement, distance: number, y = 30) {
  fireEvent.pointerMove(row, { pointerId: 1, clientX: 300 - distance, clientY: y });
}

function release(row: HTMLElement, distance: number) {
  fireEvent.pointerUp(row, { pointerId: 1, clientX: 300 - distance, clientY: 30 });
  fireEvent.click(row);
}

function swipe(row: HTMLElement, distance: number) {
  start(row);
  move(row, distance);
  release(row, distance);
}

async function advance(ms: number) {
  await act(async () => vi.advanceTimersByTimeAsync(ms));
}

describe("shared swipe actions", () => {
  it("paints the latest move once per frame without rerendering the card", () => {
    const onRender = vi.fn();
    const remove = vi.fn();
    render(
      <Profiler id="swipe" onRender={onRender}>
        <SwipeableCard onSwipeAction={remove} onClick={vi.fn()}>
          Item
        </SwipeableCard>
      </Profiler>
    );
    const row = screen.getByRole("button", { name: "Item" });
    const card = row.closest<HTMLElement>("[data-no-page-swipe]");
    onRender.mockClear();
    start(row);
    move(row, 50);
    move(row, 150);
    expect(frames.size).toBe(1);
    expect(card?.hasAttribute("data-dragging")).toBe(false);
    paintFrame();
    expect(card?.style.getPropertyValue("--swipe-drag-transform")).toBe(
      "translate3d(-150px, 0, 0)"
    );
    expect(card?.style.getPropertyValue("--swipe-drag-extension")).toBe("90px");
    move(row, 240);
    paintFrame();
    expect(card?.style.getPropertyValue("--swipe-drag-transform")).toBe(
      "translate3d(-240px, 0, 0)"
    );
    expect(onRender).not.toHaveBeenCalled();
    move(row, 210);
    fireEvent.lostPointerCapture(row, { pointerId: 1 });
    expect(frames.size).toBe(0);
    expectSettled(row, "0px");
    expect(remove).not.toHaveBeenCalled();
  });

  it("uses the release position when a swipe ends before its first frame", async () => {
    const { tea } = await renderList();
    start(tea);
    move(tea, 230);
    release(tea, 70);
    expect(frames.size).toBe(0);
    expectSettled(tea, "-60px");
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("reveals the action on a partial swipe and accepts a tap without opening the editor", async () => {
    const { tea, edit } = await renderList();
    swipe(tea, 100);
    expectSettled(tea, "-60px");
    expect(edit).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    mocks.list.mockResolvedValue({ data: [rows[1]], hasMore: false, nextCursor: null });
    fireEvent.click(screen.getAllByRole("button", { name: "delete" })[1]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("successMessages.deleted")).toBeTruthy();
    await advance(4999);
    expect(screen.queryByText("Tea")).toBeNull();
    expect(screen.queryByText("-$40.00")).toBeNull();
    expect(screen.getByRole("button", { name: "undo" })).toBeTruthy();
    expect(mocks.remove).not.toHaveBeenCalled();
    await advance(1);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith({ id: "tea", userId: "user" });
    expect(screen.queryByText("undo")).toBeNull();
    expect(screen.queryByText("Tea")).toBeNull();
    expect(edit).not.toHaveBeenCalled();
  });

  it("undoes a swipe across page changes and keeps the row hidden through refreshes", async () => {
    const { tea, view } = await renderList();
    swipe(tea, 240);
    await advance(350);
    expect(screen.queryByText("Tea")).toBeNull();
    view.rerender(<div>Other page</div>);
    await act(async () => view.rerender(<TransactionList userId="user" />));
    expect(mocks.list).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Tea")).toBeNull();
    expect(screen.getAllByText("-$30.00")).toHaveLength(2);
    await advance(4649);
    fireEvent.click(screen.getByRole("button", { name: "undo" }));
    expect(screen.getByText("Tea")).toBeTruthy();
    expect(screen.getByText("-$40.00")).toBeTruthy();
    expect(screen.queryByText("undo")).toBeNull();
    await advance(5000);
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("keeps separate Undo windows and commits only the expired deletion", async () => {
    const { tea } = await renderList();
    swipe(tea, 240);
    await advance(1000);
    swipe(screen.getByRole("button", { name: /Lunch/ }), 240);
    await advance(350);
    expect(screen.getAllByRole("button", { name: "undo" })).toHaveLength(2);
    mocks.list.mockResolvedValue({ data: [rows[1]], hasMore: false, nextCursor: null });
    await advance(3650);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith({ id: "tea", userId: "user" });
    expect(screen.queryByText("Lunch")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "undo" }));
    expect(screen.getByText("Lunch")).toBeTruthy();
    expect(screen.queryByText("Tea")).toBeNull();
    await advance(1000);
    expect(mocks.remove).toHaveBeenCalledOnce();
  });

  it("finishes a deletion while the list is unmounted", async () => {
    const { tea, view } = await renderList();
    swipe(tea, 220);
    view.rerender(<div>Other page</div>);
    await advance(5000);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith({ id: "tea", userId: "user" });
    expect(mocks.list).toHaveBeenCalledOnce();
    expect(localStorage.getItem("spendy:txn-cache:user")).toBeNull();
  });

  it("cancels uncommitted deletions when the session ends", async () => {
    const { tea, view } = await renderList();
    swipe(tea, 220);
    await advance(350);
    view.unmount();
    await advance(5000);
    expect(mocks.remove).not.toHaveBeenCalled();
    await renderList();
    expect(screen.getByText("-$40.00")).toBeTruthy();
  });

  it("keeps the row hidden during a slow request and restores it and the total on failure", async () => {
    let reject!: (error: Error) => void;
    mocks.remove.mockReturnValue(
      new Promise((_, fail) => {
        reject = fail;
      })
    );
    const { tea, edit } = await renderList();
    start(tea);
    move(tea, 240);
    expect(mocks.remove).not.toHaveBeenCalled();
    release(tea, 240);
    expectSettled(tea, "-100%");
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
    await advance(5000);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith({ id: "tea", userId: "user" });
    expect(screen.queryByText("undo")).toBeNull();
    expect(screen.queryByText("Tea")).toBeNull();
    expect(screen.getAllByText("-$30.00")).toHaveLength(2);
    await act(async () => reject(new Error("Offline")));
    expect(screen.getByText("Tea")).toBeTruthy();
    expect(screen.getByText("-$40.00")).toBeTruthy();
    expect(screen.getByText("Offline")).toBeTruthy();
  });

  it("lets a long drag retreat, then closes on a right swipe or outside tap", async () => {
    const { tea, edit } = await renderList();
    start(tea);
    move(tea, 230);
    move(tea, 80);
    release(tea, 80);
    expectSettled(tea, "-60px");
    swipe(tea, -65);
    expectSettled(tea, "0px");
    swipe(tea, 70);
    fireEvent.pointerDown(document.body);
    expectSettled(tea, "0px");
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
    fireEvent.click(tea);
    expect(edit).toHaveBeenCalledOnce();
  });

  it("ignores vertical scrolling, cancelled swipes and small movements", async () => {
    const { tea } = await renderList();
    start(tea);
    move(tea, 10, 90);
    move(tea, 220);
    release(tea, 220);
    start(tea);
    move(tea, 220);
    fireEvent.pointerCancel(tea, { pointerId: 1 });
    swipe(tea, 20);
    expectSettled(tea, "0px");
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("honors reduced motion and supports revealing the action by keyboard focus", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { tea } = await renderList();
    const trash = screen.getAllByRole("button", { name: "delete" })[1];
    act(() => trash.focus());
    expectSettled(tea, "-60px");
    fireEvent.keyDown(trash, { key: "Escape" });
    expect(document.activeElement).toBe(tea);
    expectSettled(tea, "0px");
    mocks.list.mockResolvedValue({ data: [rows[1]], hasMore: false, nextCursor: null });
    await act(async () => swipe(tea, 190));
    expect(screen.queryByText("Tea")).toBeNull();
    expect(mocks.remove).not.toHaveBeenCalled();
    await advance(5000);
    expect(mocks.remove).toHaveBeenCalledOnce();
  });

  it("accepts Undo before the exit animation finishes", async () => {
    const { tea } = await renderList();
    await act(async () => swipe(tea, 220));
    fireEvent.click(screen.getByRole("button", { name: "undo" }));
    await advance(5000);
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(screen.getByText("Tea")).toBeTruthy();
    expect(screen.getByText("-$40.00")).toBeTruthy();
    expectSettled(tea, "0px");
  });

  it("uses the same reveal and full swipe for the green activation button", async () => {
    const activate = vi.fn();
    render(
      <SwipeableCard
        actionColor="green"
        actionLabel="Activate"
        onSwipeAction={activate}
        onClick={vi.fn()}
      >
        Inactive
      </SwipeableCard>
    );
    const row = screen.getByRole("button", { name: "Inactive" });
    swipe(row, 100);
    expect(activate).not.toHaveBeenCalled();
    expectSettled(row, "-60px");
    fireEvent.keyDown(row, { key: "Escape" });
    expectSettled(row, "0px");
    await act(async () => swipe(row, 190));
    expect(activate).toHaveBeenCalledOnce();
  });
});
