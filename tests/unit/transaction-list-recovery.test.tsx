// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TransactionList } from "@/components/transactions/TransactionList";
import type { ReactNode } from "react";
import { DataEventsProvider } from "@/lib/DataEvents";
import { readChartCache, refreshChartCache } from "@/lib/chartCache";
import type { TransactionWithCategory } from "@/types";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  getById: vi.fn(),
  showToast: vi.fn(),
  observers: [] as IntersectionObserverCallback[],
}));

vi.mock("@/lib/services/transactions", () => ({
  listTransactionsPaginated: mocks.list,
  getTransactionById: mocks.getById,
}));
vi.mock("@/components/ui/Toast", () => ({
  useToast: () => ({ showToast: mocks.showToast }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/transactions/TransactionCard", () => ({
  TransactionCard: ({ transaction }: { transaction: TransactionWithCategory }) => (
    <div data-testid="transaction-row">{transaction.name}</div>
  ),
}));

function transactions(count: number, start = 0): TransactionWithCategory[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `transaction-${start + index}`,
    user_id: "user",
    name: `Transaction ${start + index}`,
    amount: 10,
    type: "expense",
    created_at: Date.UTC(2026, 9, 22) - (start + index) * 1000,
    categoryData: null,
  }));
}

function page(data: TransactionWithCategory[], hasMore = false) {
  const last = data.at(-1);
  return { data, hasMore, nextCursor: last ? { createdAt: last.created_at, id: last.id } : null };
}

const sockets: TestSocket[] = [];

class TestSocket extends EventTarget {
  constructor(readonly url: URL) {
    super();
    sockets.push(this);
  }

  close = vi.fn();

  emitRevision(revision: number) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ revision }) }));
  }
}

function Wrapper({ children }: { children: ReactNode }) {
  return <DataEventsProvider userId="user">{children}</DataEventsProvider>;
}

async function renderList(props: Partial<Parameters<typeof TransactionList>[0]> = {}) {
  const view = render(<TransactionList userId="user" {...props} />, { wrapper: Wrapper });
  await act(async () => {});
  return view;
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function advanceDebounce() {
  await advance(500);
}

async function loadMore() {
  await act(async () => {
    mocks.observers[mocks.observers.length - 1](
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver
    );
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
  sockets.length = 0;
  mocks.observers.length = 0;
  mocks.list.mockReset().mockResolvedValue(page(transactions(1)));
  vi.stubGlobal("WebSocket", TestSocket);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        mocks.observers.push(callback);
      }
      observe = vi.fn();
      disconnect = vi.fn();
    }
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("TransactionList lifecycle recovery", () => {
  it("refreshes a retained list when returning from another tab without realtime", async () => {
    const view = await renderList();
    mocks.list.mockClear();
    view.rerender(<TransactionList userId="user" inactive />);
    expect(mocks.list).not.toHaveBeenCalled();
    mocks.list.mockResolvedValue(page([{ ...transactions(1)[0], name: "New purchase" }]));
    await act(async () => view.rerender(<TransactionList userId="user" />));
    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(screen.getByText("New purchase")).toBeTruthy();
    expect(sockets).toHaveLength(1);
  });

  it("fetches new transactions on visibility without a prior disconnect callback", async () => {
    await renderList();
    mocks.list.mockResolvedValue(page([{ ...transactions(1)[0], name: "API transaction" }]));
    mocks.list.mockClear();

    fireEvent(document, new Event("visibilitychange"));
    expect(mocks.list).not.toHaveBeenCalled();
    await advanceDebounce();

    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ cursor: null, limit: 20 }));
    expect(screen.getByText("API transaction")).toBeTruthy();
    expect(sockets).toHaveLength(2);
  });

  it.each(["close", "error"] as const)(
    "fetches once after WebSocket recovery from %s even with the same revision",
    async (event) => {
      await renderList();
      sockets[0].emitRevision(7);
      await advanceDebounce();
      mocks.list.mockClear();

      sockets[0].dispatchEvent(new Event(event));
      expect(mocks.list).not.toHaveBeenCalled();
      await advance(1_000);
      expect(sockets).toHaveLength(2);
      expect(sockets[1].url.pathname).toBe("/api/events");
      sockets[1].emitRevision(7);
      await advanceDebounce();

      expect(mocks.list).toHaveBeenCalledTimes(1);
      sockets[1].emitRevision(7);
      await advanceDebounce();
      expect(mocks.list).toHaveBeenCalledTimes(1);
    }
  );

  it("invalidates transaction and chart caches when the revision changes", async () => {
    await renderList();
    sockets[0].emitRevision(1);
    await advanceDebounce();
    await refreshChartCache("user", "overview", async () => 100);
    expect(localStorage.getItem("spendy:txn-cache:user")).not.toBeNull();
    mocks.list.mockClear();

    sockets[0].emitRevision(2);

    expect(localStorage.getItem("spendy:txn-cache:user")).toBeNull();
    expect(readChartCache("user", "overview")).toBe(100);
    await advanceDebounce();
    expect(readChartCache("user", "overview")).toBeUndefined();
    expect(mocks.list).toHaveBeenCalledTimes(1);
  });

  it("polls while the WebSocket is unavailable and the page is visible", async () => {
    await renderList();
    mocks.list.mockClear();
    await advance(30_000);
    expect(mocks.list).toHaveBeenCalledTimes(1);

    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await advance(30_000);
    expect(mocks.list).toHaveBeenCalledTimes(1);
  });

  it("eventually refreshes while the socket stays open to recover an undelivered revision", async () => {
    await renderList();
    sockets[0].emitRevision(7);
    await advanceDebounce();
    mocks.list.mockClear();

    await advance(5 * 60_000);
    expect(mocks.list).not.toHaveBeenCalled();
    await advance(30_000);
    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(1);
  });

  it("refetches all 45 loaded rows on resume rather than resetting to one page", async () => {
    const rows = transactions(45);
    mocks.list
      .mockResolvedValueOnce(page(rows.slice(0, 20), true))
      .mockResolvedValueOnce(page(rows.slice(20, 40), true))
      .mockResolvedValueOnce(page(rows.slice(40)));
    await renderList();
    await loadMore();
    await loadMore();
    expect(mocks.list).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        cursor: { createdAt: rows[19].created_at, id: rows[19].id },
      })
    );
    expect(screen.getAllByTestId("transaction-row")).toHaveLength(45);
    mocks.list.mockClear().mockResolvedValue(page(rows));

    fireEvent(document, new Event("visibilitychange"));
    await advanceDebounce();

    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ cursor: null, limit: 45 }));
    expect(screen.getAllByTestId("transaction-row")).toHaveLength(45);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps filtered rows visible without a loading spinner during a one-page refresh", async () => {
    const rows = transactions(3);
    mocks.list.mockResolvedValue(page(rows));
    await renderList({ type: "expense" });
    let finishRefresh!: (result: ReturnType<typeof page>) => void;
    mocks.list.mockImplementation(
      () =>
        new Promise<ReturnType<typeof page>>((resolve) => {
          finishRefresh = resolve;
        })
    );

    fireEvent(document, new Event("visibilitychange"));
    await advanceDebounce();

    expect(mocks.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "expense", cursor: null, limit: 20 })
    );
    expect(screen.getAllByTestId("transaction-row")).toHaveLength(3);
    expect(screen.queryByRole("status")).toBeNull();
    await act(async () => finishRefresh(page(rows)));
  });

  it("debounces visibility, bfcache restoration and online into one refresh and resubscription", async () => {
    await renderList();
    mocks.list.mockClear();

    fireEvent(document, new Event("visibilitychange"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    fireEvent(window, new Event("online"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(499);
    });
    expect(mocks.list).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(2);
    expect(sockets[0].close).toHaveBeenCalledTimes(1);
  });

  it.each(["pageshow", "online"] as const)("recovers from %s on its own", async (event) => {
    await renderList();
    mocks.list.mockClear();

    fireEvent(
      window,
      event === "pageshow"
        ? new PageTransitionEvent("pageshow", { persisted: true })
        : new Event("online")
    );
    await advanceDebounce();

    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(2);
  });

  it("does not reconnect for hidden visibility changes or ordinary pageshow events", async () => {
    await renderList();
    mocks.list.mockClear();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");

    fireEvent(document, new Event("visibilitychange"));
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: false }));
    await advanceDebounce();

    expect(mocks.list).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(1);
  });

  it("ignores events from a replaced WebSocket", async () => {
    await renderList();
    const oldSocket = sockets[0];
    fireEvent(document, new Event("visibilitychange"));
    await advanceDebounce();
    mocks.list.mockClear();

    oldSocket.dispatchEvent(new Event("close"));
    oldSocket.emitRevision(9);
    sockets[1].emitRevision(0);
    await advanceDebounce();

    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("removes lifecycle listeners and cancels a pending reconnect on unmount", async () => {
    const view = await renderList();
    mocks.list.mockClear();
    const setTimer = vi.spyOn(globalThis, "setTimeout");
    const clearTimer = vi.spyOn(globalThis, "clearTimeout");
    fireEvent(document, new Event("visibilitychange"));
    const pendingTimer = setTimer.mock.results[setTimer.mock.results.length - 1].value;

    view.unmount();
    expect(clearTimer).toHaveBeenCalledWith(pendingTimer);
    const timerCalls = setTimer.mock.calls.length;
    fireEvent(document, new Event("visibilitychange"));
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));
    fireEvent(window, new Event("online"));
    expect(setTimer).toHaveBeenCalledTimes(timerCalls);
    await advanceDebounce();

    expect(mocks.list).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(1);
  });
});
