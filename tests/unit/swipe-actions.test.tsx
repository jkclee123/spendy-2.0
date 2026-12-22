// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Profiler } from "react";
import { TransactionList } from "@/components/transactions/TransactionList";
import { SwipeableCard } from "@/components/ui/SwipeableCard";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  remove: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/lib/services/transactions", () => ({
  listTransactionsPaginated: mocks.list,
  deleteTransaction: mocks.remove,
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    channel: () => ({ on: vi.fn().mockReturnThis(), subscribe: vi.fn() }),
    removeChannel: vi.fn(),
  },
}));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => ({ showToast: mocks.toast }) }));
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
  mocks.toast.mockClear();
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

async function renderList() {
  const edit = vi.fn();
  render(<TransactionList userId="user" onTransactionClick={edit} />);
  await act(async () => {});
  return { tea: screen.getByRole("button", { name: /Tea/ }), edit };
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

async function finishExit() {
  await act(async () => vi.advanceTimersByTimeAsync(350));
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
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith({ id: "tea", userId: "user" });
    await finishExit();
    expect(screen.queryByText("Tea")).toBeNull();
    expect(screen.queryByText("-$40.00")).toBeNull();
    expect(mocks.toast).toHaveBeenCalledWith("successMessages.deleted", "success");
  });

  it("deletes on release, hides a slow request and restores the row and total on failure", async () => {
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
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith({ id: "tea", userId: "user" });
    expect(edit).not.toHaveBeenCalled();
    await finishExit();
    expect(screen.queryByText("Tea")).toBeNull();
    expect(screen.getAllByText("-$30.00")).toHaveLength(2);
    await act(async () => reject(new Error("Offline")));
    expect(screen.getByText("Tea")).toBeTruthy();
    expect(screen.getByText("-$40.00")).toBeTruthy();
    expect(mocks.toast).toHaveBeenCalledWith("Offline", "error");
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
    expect(mocks.remove).toHaveBeenCalledOnce();
  });

  it("keeps a failed row after the original exit animation would have ended", async () => {
    mocks.remove.mockRejectedValue(new Error("Offline"));
    const { tea } = await renderList();
    await act(async () => swipe(tea, 220));
    await finishExit();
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
