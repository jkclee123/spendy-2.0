import { usePagePreview } from "@/components/layout/PagePreviewContext";
import { clearChartCache } from "@/lib/chartCache";
import { useEffect, useRef, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TransactionWithCategory } from "@/types";
import { TransactionCard } from "./TransactionCard";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { waitForSwipeExit } from "@/hooks/useSwipeGesture";
import { useToast } from "@/components/ui/Toast";
import * as transactionService from "@/lib/services/transactions";
import type { TransactionCursor } from "@/lib/services/transactions";
import { supabase } from "@/lib/supabase";
import { formatSignedCurrency } from "@/lib/currency";

interface TransactionListProps {
  userId: string;
  inactive?: boolean;
  onTransactionClick?: (transaction: TransactionWithCategory) => void;
  onLoadingChange?: (loading: boolean) => void;
  type?: "expense" | "income";
  nameSearch?: string;
  category?: string;
  minAmount?: number;
  maxAmount?: number;
  startDate?: number;
  endDate?: number;
}

const PAGE_SIZE = 20;
const REFRESH_DEBOUNCE_MS = 500;

interface Filters {
  type?: "expense" | "income";
  nameSearch?: string;
  category?: string;
  minAmount?: number;
  maxAmount?: number;
  startDate?: number;
  endDate?: number;
}

function formatDateHeader(timestamp: number, t: (key: string) => string): string {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = (date.getMonth() + 1).toString().padStart(2, "0");
  const day = date.getDate().toString().padStart(2, "0");
  const dayOfWeek = t(`daysOfWeek.${date.getDay()}`);

  return `${year}/${month}/${day} ${dayOfWeek}`;
}

function getDateKey(timestamp: number): string {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = (date.getMonth() + 1).toString().padStart(2, "0");
  const day = date.getDate().toString().padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function calculateDailyTotal(transactions: TransactionWithCategory[]): number {
  return transactions.reduce((total, t) => {
    return t.type === "expense" ? total - Number(t.amount) : total + Number(t.amount);
  }, 0);
}

function groupTransactionsByDate(
  transactions: TransactionWithCategory[]
): Map<string, TransactionWithCategory[]> {
  const grouped = new Map<string, TransactionWithCategory[]>();
  transactions.forEach((transaction) => {
    const dateKey = getDateKey(transaction.created_at);
    if (!grouped.has(dateKey)) grouped.set(dateKey, []);
    grouped.get(dateKey)!.push(transaction);
  });
  return grouped;
}

function getCacheKey(userId: string): string {
  return `spendy:txn-cache:${userId}`;
}

function readCache(userId: string): { data: TransactionWithCategory[]; hasMore: boolean } | null {
  try {
    const raw = localStorage.getItem(getCacheKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return { data: parsed.data, hasMore: parsed.hasMore };
  } catch {
    return null;
  }
}

function writeCache(userId: string, data: TransactionWithCategory[], hasMore: boolean): void {
  try {
    localStorage.setItem(
      getCacheKey(userId),
      JSON.stringify({ data, hasMore, timestamp: Date.now() })
    );
  } catch {
    // localStorage full — degrade silently
  }
}

function clearCache(userId: string): void {
  try {
    localStorage.removeItem(getCacheKey(userId));
  } catch {
    // ignore
  }
}

function hasActiveFilters(filters: Filters): boolean {
  return !!(
    filters.type ||
    filters.nameSearch ||
    filters.category ||
    filters.minAmount !== undefined ||
    filters.maxAmount !== undefined ||
    filters.startDate !== undefined ||
    filters.endDate !== undefined
  );
}

export function TransactionList({
  userId,
  inactive = false,
  onTransactionClick,
  onLoadingChange,
  type,
  nameSearch,
  category,
  minAmount,
  maxAmount,
  startDate,
  endDate,
}: TransactionListProps) {
  const preview = usePagePreview();
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const { showToast } = useToast();
  const { t } = useTranslation("transactions");
  const { t: tcommon } = useTranslation("common");

  const [transactions, setTransactions] = useState<TransactionWithCategory[]>([]);
  const [phase, setPhase] = useState<"initial" | "refresh" | "append" | null>("initial");
  const [failed, setFailed] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [deletions, setDeletions] = useState<Record<string, "exiting" | "hidden">>({});
  const mounted = useRef(false);
  const request = useRef<AbortController | null>(null);
  const cursor = useRef<TransactionCursor | null>(null);
  const loaded = useRef<TransactionWithCategory[]>([]);
  const cacheable = !hasActiveFilters({
    type,
    nameSearch,
    category,
    minAmount,
    maxAmount,
    startDate,
    endDate,
  });

  const fetchTransactions = useCallback(
    async (mode: "initial" | "refresh" | "append") => {
      if (mode === "append" && (request.current || !cursor.current)) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setPhase(mode);
      setFailed(false);
      onLoadingChange?.(true);
      try {
        const append = mode === "append";
        let after = append ? cursor.current : null;
        const target = mode === "refresh" ? Math.max(loaded.current.length, PAGE_SIZE) : PAGE_SIZE;
        const rows = new Map<string, TransactionWithCategory>();
        let more: boolean;
        do {
          const page = await transactionService.listTransactionsPaginated({
            userId,
            type,
            nameSearch,
            categoryId: category,
            startDate,
            endDate,
            minAmount,
            maxAmount,
            limit: Math.min(target - rows.size, 100),
            cursor: after,
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          page.data.forEach((row) => rows.set(row.id, row));
          after = page.nextCursor;
          more = page.hasMore;
        } while (mode === "refresh" && more && after && rows.size < target);

        const next = [...rows.values()];
        if (append) {
          const existingIds = new Set(loaded.current.map(({ id }) => id));
          loaded.current = [...loaded.current, ...next.filter(({ id }) => !existingIds.has(id))];
        } else {
          loaded.current = next;
          if (cacheable)
            writeCache(userId, next.slice(0, PAGE_SIZE), more || next.length > PAGE_SIZE);
        }
        cursor.current = after;
        setTransactions(loaded.current);
        setHasMore(more);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (request.current === controller) {
          request.current = null;
          setPhase(null);
          onLoadingChange?.(false);
        }
      }
    },
    [
      userId,
      type,
      nameSearch,
      category,
      startDate,
      endDate,
      minAmount,
      maxAmount,
      cacheable,
      onLoadingChange,
    ]
  );

  useEffect(() => {
    const cached = cacheable ? readCache(userId) : null;
    if (cached) {
      loaded.current = cached.data.slice(0, PAGE_SIZE);
      setTransactions(loaded.current);
    }
    if (preview) {
      if (cached) setPhase(null);
      return;
    }

    mounted.current = true;
    void fetchTransactions(cached?.data.length ? "refresh" : "initial");

    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reconnect = false;
    let disconnect: (() => void) | undefined;
    const scheduleRefresh = (reconnectChannel = false) => {
      if (!active) return;
      reconnect ||= reconnectChannel;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (reconnect) {
          disconnect?.();
          disconnect = subscribe();
          reconnect = false;
        }
        void fetchTransactions("refresh");
      }, REFRESH_DEBOUNCE_MS);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") scheduleRefresh(true);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) scheduleRefresh(true);
    };
    const onOnline = () => scheduleRefresh(true);
    function subscribe() {
      let subscribed = true;
      let dropped = false;
      const channel = supabase
        .channel(`transaction-revisions:${userId}:${Math.random().toString(36).slice(2)}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "transaction_revisions",
            filter: `user_id=eq.${userId}`,
          },
          () => {
            if (!subscribed) return;
            clearCache(userId);
            clearChartCache(userId);
            scheduleRefresh();
          }
        )
        .subscribe((status) => {
          if (!subscribed) return;
          if (status === "SUBSCRIBED") {
            if (dropped && !reconnect) {
              clearTimeout(timer);
              void fetchTransactions("refresh");
            }
            dropped = false;
          } else {
            dropped = true;
          }
        });
      return () => {
        subscribed = false;
        void supabase.removeChannel(channel);
      };
    }
    disconnect = subscribe();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("online", onOnline);
    return () => {
      mounted.current = false;
      active = false;
      clearTimeout(timer);
      request.current?.abort();
      request.current = null;
      disconnect?.();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("online", onOnline);
    };
  }, [userId, cacheable, fetchTransactions, preview]);

  // A retained list can miss changes made on another tab while realtime is offline.
  const wasInactive = useRef(false);
  useEffect(() => {
    if (wasInactive.current && !inactive) void fetchTransactions("refresh");
    wasInactive.current = inactive;
  }, [inactive, fetchTransactions]);

  const handleDelete = useCallback(
    async ({ id }: TransactionWithCategory) => {
      setDeletions((current) => ({ ...current, [id]: "exiting" }));
      // Keep the row visible for the exit animation, then hide it across
      // refreshes while the request is still pending.
      let pending = true;
      const exit = waitForSwipeExit().then(() => {
        if (pending) setDeletions((current) => ({ ...current, [id]: "hidden" }));
      });

      try {
        await transactionService.deleteTransaction({ id, userId });
        clearCache(userId);
        await exit;
        if (!mounted.current) return;
        loaded.current = loaded.current.filter((row) => row.id !== id);
        setTransactions(loaded.current);
        void fetchTransactions("refresh");
        showToast(t("successMessages.deleted"), "success");
      } catch (error) {
        showToast(error instanceof Error ? error.message : t("list.deleteFailed"), "error");
      } finally {
        pending = false;
        setDeletions((current) => {
          const next = { ...current };
          delete next[id];
          return next;
        });
      }
    },
    [fetchTransactions, showToast, t, userId]
  );

  useEffect(() => {
    const element = loadMoreRef.current;
    if (!element || !hasMore || phase || failed || inactive || preview) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) void fetchTransactions("append");
      },
      { rootMargin: "100px" }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMore, phase, failed, fetchTransactions, inactive, preview]);

  const groupedTransactions = useMemo(() => {
    return groupTransactionsByDate(transactions.filter(({ id }) => deletions[id] !== "hidden"));
  }, [transactions, deletions]);

  const sortedDateKeys = useMemo(() => {
    return Array.from(groupedTransactions.keys()).sort((a, b) => b.localeCompare(a));
  }, [groupedTransactions]);

  if (phase === "initial") {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  const retry = failed && (
    <div role="alert" className="space-y-2 py-4 text-center">
      <p>{t("list.loadFailed")}</p>
      <Button variant="outline" onClick={() => void fetchTransactions("refresh")}>
        {tcommon("retry")}
      </Button>
    </div>
  );

  if (sortedDateKeys.length === 0 && phase === "refresh") {
    return (
      <div className="flex justify-center py-12">
        <LoadingSpinner size="lg" />
      </div>
    );
  }
  if (sortedDateKeys.length === 0) {
    if (failed) return retry;
    return <EmptyState t={t} />;
  }

  return (
    <div className="space-y-6">
      {sortedDateKeys.map((dateKey) => {
        const dayTransactions = groupedTransactions.get(dateKey)!;
        const dailyTotal = calculateDailyTotal(dayTransactions.filter(({ id }) => !deletions[id]));
        const isNegative = dailyTotal < 0;
        const headerTimestamp = dayTransactions[0]?.created_at ?? Date.now();

        return (
          <Card key={dateKey} padding="sm" className="overflow-hidden">
            <CardContent className="space-y-3">
              <div className="flex items-center justify-between border-b border-gray-300 pb-2 dark:border-gray-500">
                <span className="font-medium text-gray-900 dark:text-gray-200 ml-2">
                  {formatDateHeader(headerTimestamp, tcommon)}
                </span>
                <span
                  className={`font-semibold mr-4 ${
                    isNegative
                      ? "text-red-500 dark:text-red-400"
                      : "text-green-500 dark:text-green-400"
                  }`}
                >
                  {formatSignedCurrency(dailyTotal)}
                </span>
              </div>

              <div className="flex flex-col gap-3 [--swipe-gap:0.75rem]">
                {[...dayTransactions]
                  .sort((a, b) => b.created_at - a.created_at)
                  .map((transaction) => (
                    <TransactionCard
                      key={transaction.id}
                      transaction={transaction}
                      onClick={onTransactionClick}
                      onDelete={handleDelete}
                    />
                  ))}
              </div>
            </CardContent>
          </Card>
        );
      })}

      <div ref={loadMoreRef} className="py-4">
        {phase === "append" && (
          <div className="flex items-center justify-center">
            <LoadingSpinner size="md" />
          </div>
        )}
      </div>
      {retry}
    </div>
  );
}

function EmptyState({ t }: { t: (key: string) => string }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 text-center">
      <h3 className="text-lg font-medium text-gray-900 dark:text-gray-200">
        {t("list.noTransactionsTitle")}
      </h3>
    </div>
  );
}
