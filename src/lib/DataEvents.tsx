import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from "react";
import { clearCatCache } from "@/lib/catCache";
import { clearChartCache } from "@/lib/chartCache";
import { clearTransactionCache } from "@/lib/transactionCache";

const FALLBACK_INTERVAL_MS = 30_000;
const MAX_REFRESH_AGE_MS = 5 * 60_000;
const CONNECT_TIMEOUT_MS = 8_000;
const REFRESH_DEBOUNCE_MS = 500;

type Subscribe = (refresh: () => void) => () => void;
const DataEventsContext = createContext<Subscribe | null>(null);

export function useDataRefresh(refresh: () => void) {
  const subscribe = useContext(DataEventsContext);
  useEffect(() => subscribe?.(refresh), [subscribe, refresh]);
}

export function DataEventsProvider({ userId, children }: { userId?: string; children: ReactNode }) {
  const listeners = useRef(new Set<() => void>());
  const subscribe = useCallback<Subscribe>((refresh) => {
    listeners.current.add(refresh);
    return () => {
      listeners.current.delete(refresh);
    };
  }, []);

  useEffect(() => {
    if (!userId) return;
    const accountId = userId;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshConnection = false;
    let handshakeTimeout: ReturnType<typeof setTimeout> | undefined;
    let retryDelay = 1_000;
    let revision: number | undefined;
    let receivedSnapshot = false;
    let lastRefreshedAt = Date.now();

    function refresh() {
      lastRefreshedAt = Date.now();
      clearChartCache(accountId);
      for (const listener of listeners.current) listener();
    }

    function disconnect() {
      const previous = socket;
      socket = undefined;
      receivedSnapshot = false;
      clearTimeout(retry);
      clearTimeout(handshakeTimeout);
      previous?.close();
    }

    function retryLater() {
      disconnect();
      retry = setTimeout(() => connect(true), retryDelay);
      retryDelay = Math.min(retryDelay * 2, FALLBACK_INTERVAL_MS);
    }

    function connect(refreshOnSnapshot: boolean) {
      const url = new URL("/api/events", window.location.origin);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      try {
        const connection = new WebSocket(url);
        socket = connection;
        const lost = () => {
          if (socket === connection) retryLater();
        };
        connection.addEventListener("error", lost);
        connection.addEventListener("close", lost);
        handshakeTimeout = setTimeout(lost, CONNECT_TIMEOUT_MS);
        connection.addEventListener("message", (message) => {
          if (socket !== connection || typeof message.data !== "string") return;
          let next: unknown;
          try {
            next = JSON.parse(message.data)?.revision;
          } catch {
            return;
          }
          if (typeof next !== "number" || !Number.isSafeInteger(next) || next < 0) return;
          clearTimeout(handshakeTimeout);
          retryDelay = 1_000;
          const changed = revision !== undefined && revision !== next;
          const recover = refreshOnSnapshot && !receivedSnapshot;
          revision = next;
          receivedSnapshot = true;
          if (changed) {
            clearCatCache(accountId);
            clearTransactionCache(accountId);
          }
          if (changed || recover) scheduleRefresh();
        });
      } catch {
        retryLater();
      }
    }

    function scheduleRefresh(reconnect = false) {
      refreshConnection ||= reconnect;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        if (refreshConnection) {
          refreshConnection = false;
          disconnect();
          retryDelay = 1_000;
          connect(false);
        }
        refresh();
      }, REFRESH_DEBOUNCE_MS);
    }

    function resume() {
      scheduleRefresh(true);
    }

    function onVisible() {
      if (document.visibilityState === "visible") resume();
    }

    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) resume();
    }

    connect(true);
    const poll = setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        (!receivedSnapshot || Date.now() - lastRefreshedAt >= MAX_REFRESH_AGE_MS)
      ) {
        refresh();
      }
    }, FALLBACK_INTERVAL_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("online", resume);
    return () => {
      disconnect();
      clearInterval(poll);
      clearTimeout(refreshTimer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("online", resume);
    };
  }, [userId]);

  return <DataEventsContext.Provider value={subscribe}>{children}</DataEventsContext.Provider>;
}
