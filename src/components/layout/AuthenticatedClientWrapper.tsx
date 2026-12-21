import {
  memo,
  startTransition,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { parsePath, useLocation, useNavigate, type Location } from "react-router-dom";
import { NavigationBar } from "@/components/navigation/NavigationBar";
import { inactiveTabKey, tabOrder, tabPaths, type TabPath } from "@/components/navigation/tabPaths";
import { Header } from "@/components/ui/Header";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { useLanguageReady } from "@/lib/LanguageProvider";
import { getTransactionCreateUrl, getTransactionsUrl } from "@/lib/transactionNavigation";
import { usePageSwipe } from "@/hooks/usePageSwipe";
import { AuthenticatedPage, preloadTab } from "./authenticatedPages";
import { useMobileViewport } from "./useMobileViewport";
import { PagePreviewContext } from "./PagePreviewContext";

const snapDuration = 220;
const snapTransition = `transform ${snapDuration}ms ease-out`;

interface PageMotion {
  width: number;
  offset: number;
  renderedOffset?: number;
  settling: boolean;
  frame?: number;
  timer?: ReturnType<typeof setTimeout>;
  stopListening?: () => void;
  panes: Set<HTMLDivElement>;
  indicator: HTMLDivElement | null;
  previews: Set<TabPath>;
}

function PageLoading() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <LoadingSpinner size="lg" />
    </div>
  );
}

interface PagePaneProps {
  location: Partial<Location>;
  mobile: boolean;
  active: boolean;
  hidden?: boolean;
  side?: -1 | 1;
  showPage: boolean;
  previewOnly: boolean;
  ready: boolean;
  panes: Map<string, HTMLDivElement>;
  scrollPositions: Map<string, number>;
}

const PagePane = memo(function PagePane({
  location,
  mobile,
  active,
  hidden,
  side,
  showPage,
  previewOnly,
  ready,
  panes,
  scrollPositions,
}: PagePaneProps) {
  const pane = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const restoring = useRef(false);
  const { pathname = "" } = location;

  useLayoutEffect(() => {
    const scroller = pane.current;
    const inner = content.current;
    if (!mobile || hidden || !showPage || !scroller || !inner) return;

    const savedTop = scrollPositions.get(pathname) ?? 0;
    function restore() {
      if (!scroller) return;
      scroller.scrollTop = savedTop;
      restoring.current = scroller.scrollTop < savedTop;
    }

    restore();
    if (!restoring.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (restoring.current) restore();
      if (!restoring.current) observer.disconnect();
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, [active, hidden, mobile, pathname, scrollPositions, showPage]);

  const stopRestoring = () => {
    restoring.current = false;
  };

  const page =
    ready && showPage ? (
      <PagePreviewContext.Provider value={previewOnly}>
        <AuthenticatedPage location={mobile ? location : undefined} />
      </PagePreviewContext.Provider>
    ) : (
      <PageLoading />
    );

  return (
    <div
      ref={(element) => {
        pane.current = element;
        if (element) panes.set(pathname, element);
        return () => {
          pane.current = null;
          panes.delete(pathname);
        };
      }}
      hidden={hidden}
      inert={!active}
      aria-hidden={!active || undefined}
      data-tab-pane={pathname}
      className={
        mobile
          ? `absolute inset-0 overflow-y-auto overscroll-y-contain bg-gray-100 dark:bg-gray-950 ${side ? "invisible" : ""}`
          : undefined
      }
      style={side ? { translate: `${side * 100}%` } : undefined}
      onScroll={(event) => {
        if (mobile && active && !restoring.current) {
          scrollPositions.set(pathname, event.currentTarget.scrollTop);
        }
      }}
      onPointerDown={stopRestoring}
      onWheel={stopRestoring}
      onKeyDown={stopRestoring}
    >
      <div ref={content} className="mx-auto max-w-4xl px-4 pt-5">
        <ErrorBoundary recoverChunkErrors={active}>
          {mobile ? <Suspense fallback={<PageLoading />}>{page}</Suspense> : page}
        </ErrorBoundary>
        <div
          className="lg:hidden"
          style={{ height: "calc(7rem + env(safe-area-inset-bottom, 0px))" }}
          aria-hidden="true"
        />
        <div className="hidden h-8 lg:block" aria-hidden="true" />
      </div>
    </div>
  );
});

function resetMotion(motion: PageMotion) {
  if (motion.frame !== undefined) cancelAnimationFrame(motion.frame);
  clearTimeout(motion.timer);
  motion.stopListening?.();
  for (const pane of motion.panes) {
    pane.style.transform = "";
    pane.style.transition = "";
    pane.style.visibility = "";
    pane.style.willChange = "";
  }
  if (motion.indicator) {
    motion.indicator.style.removeProperty("--swipe-highlight");
    motion.indicator.style.transition = "";
  }
}

export function AuthenticatedClientWrapper() {
  const { isLanguageReady } = useLanguageReady();
  const { isMobile, prefersReducedMotion } = useMobileViewport();
  const location = useLocation();
  const navigate = useNavigate();
  const tabIndex = tabOrder.findIndex((path) => path === location.pathname);
  const mobilePager = isMobile && tabIndex !== -1;
  const [previewPages, setPreviewPages] = useState<{ source: Location; paths: TabPath[] }>();
  const preparedPaths = previewPages?.source === location ? previewPages.paths : [];
  const motion = useRef<PageMotion>(undefined);
  const panes = useRef(new Map<string, HTMLDivElement>());
  const indicator = useRef<HTMLDivElement>(null);
  const transactionLocation = useRef<Location>(undefined);
  const scrollPositions = useRef(new Map<string, number>());

  useLayoutEffect(() => {
    if (location.pathname === tabPaths.transactions) {
      transactionLocation.current = location;
    }
  }, [location]);

  useLayoutEffect(() => {
    return () => {
      if (motion.current) resetMotion(motion.current);
      motion.current = undefined;
    };
  }, [location, mobilePager, prefersReducedMotion, isLanguageReady]);

  useEffect(() => {
    if (!mobilePager || !isLanguageReady) return;
    for (const candidate of [tabOrder[tabIndex - 1], tabOrder[tabIndex + 1]]) {
      if (candidate) preloadTab(candidate);
    }
  }, [mobilePager, isLanguageReady, tabIndex]);

  const transactions =
    location.pathname === tabPaths.transactions ? location : transactionLocation.current;
  const transactionSearch = transactions?.search ?? "";

  const neighbors = useMemo(() => {
    return ([-1, 1] as const).flatMap((side) => {
      const path = tabOrder[tabIndex + side];
      if (!path) return [];
      const url =
        path === tabPaths.transactions
          ? getTransactionsUrl(transactionSearch)
          : path === tabPaths.create
            ? getTransactionCreateUrl(tabPaths.transactions, transactionSearch)
            : path;
      return [{ path, side, url, location: parsePath(url) }];
    });
  }, [tabIndex, transactionSearch]);

  useEffect(() => {
    if (!mobilePager || prefersReducedMotion || !isLanguageReady) return;
    function prepare() {
      if (motion.current) return;
      const paths = neighbors.map(({ path }) => path);
      startTransition(() => setPreviewPages({ source: location, paths }));
    }
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(prepare);
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(prepare, 120);
    return () => clearTimeout(id);
  }, [location, neighbors, mobilePager, prefersReducedMotion, isLanguageReady]);

  function showPreview(current: PageMotion, path?: TabPath) {
    if (!path || (path === tabPaths.transactions && transactions) || current.previews.has(path))
      return;
    current.previews.add(path);
    const paths = Array.from(current.previews);
    // A swipe can beat idle preparation. Keep the revealed page ready on
    // cancellation so the next attempt doesn't have to mount it again.
    startTransition(() => setPreviewPages({ source: location, paths }));
  }

  function paint(current: PageMotion, offset: number, animate: boolean) {
    const firstFrame = current.renderedOffset === undefined;
    if (firstFrame) {
      for (const path of [location.pathname, ...neighbors.map(({ path }) => path)]) {
        const pane = panes.current.get(path);
        if (!pane) continue;
        current.panes.add(pane);
        pane.style.visibility = "visible";
        pane.style.willChange = "transform";
      }
    }
    if (firstFrame || animate) {
      const transition = animate ? snapTransition : "none";
      for (const pane of current.panes) pane.style.transition = transition;
      if (current.indicator) current.indicator.style.transition = transition;
    }
    const transform = `translate3d(${offset}px, 0, 0)`;
    for (const pane of current.panes) pane.style.transform = transform;
    if (current.indicator) {
      const hasPreview = tabOrder[tabIndex + (offset < 0 ? 1 : -1)];
      const progress = hasPreview ? -offset / current.width : 0;
      current.indicator.style.setProperty("--swipe-highlight", `${(tabIndex + progress) * 100}%`);
    }
    current.renderedOffset = offset;
  }

  const swipe = usePageSwipe({
    enabled: mobilePager && isLanguageReady,
    resetKey: `${location.key}:${prefersReducedMotion}`,
    canStart: () => !motion.current?.settling,
    onDrag(dx) {
      if (prefersReducedMotion || motion.current?.settling) return;
      const current = (motion.current ??= {
        width: document.documentElement.clientWidth || window.innerWidth,
        offset: 0,
        settling: false,
        panes: new Set(),
        indicator: indicator.current,
        previews: new Set(preparedPaths),
      });
      const preview = tabOrder[tabIndex + (dx < 0 ? 1 : -1)];
      const bound = preview ? current.width : 48;
      const distance = preview ? dx : dx * 0.18;
      current.offset = Math.max(-bound, Math.min(bound, distance));
      if (current.frame !== undefined) return;
      current.frame = requestAnimationFrame(() => {
        current.frame = undefined;
        paint(current, current.offset, false);
        if (current.offset)
          showPreview(current, tabOrder[tabIndex + (current.offset < 0 ? 1 : -1)]);
      });
    },
    onEnd(direction) {
      const activeMotion = motion.current;
      if (activeMotion?.settling) return;
      const target = neighbors.find(({ side }) => side === direction);
      if (prefersReducedMotion || !activeMotion) {
        if (target) void navigate(target.url);
        return;
      }
      const current = activeMotion;
      if (current.frame !== undefined) cancelAnimationFrame(current.frame);
      current.frame = undefined;
      if (!target && !current.renderedOffset) {
        resetMotion(current);
        motion.current = undefined;
        return;
      }

      current.settling = true;
      const destination = target ? -target.side * current.width : 0;
      function finishSnap() {
        clearTimeout(current.timer);
        current.stopListening?.();
        if (target) {
          void navigate(target.url);
        } else {
          resetMotion(current);
          motion.current = undefined;
        }
      }

      function settle() {
        current.frame = undefined;
        const source = panes.current.get(location.pathname);
        const onTransitionEnd = (event: TransitionEvent) => {
          if (event.target === source && event.propertyName === "transform") finishSnap();
        };
        if (source) {
          source.addEventListener("transitionend", onTransitionEnd);
          current.stopListening = () =>
            source.removeEventListener("transitionend", onTransitionEnd);
        }
        paint(current, destination, true);
        // Handle interrupted transitions and unchanged endpoints, which do not
        // dispatch transitionend.
        current.timer = setTimeout(finishSnap, snapDuration + 50);
      }

      if (target) showPreview(current, target.path);
      if (current.renderedOffset === undefined) {
        // A flick can end before the first frame. Establish the starting
        // position before enabling transitions on the following frame.
        current.frame = requestAnimationFrame(() => {
          paint(current, current.offset, false);
          current.frame = requestAnimationFrame(settle);
        });
      } else {
        settle();
      }
    },
  });

  const inactiveTransactions = useMemo(
    () => (transactions ? { ...transactions, key: inactiveTabKey } : undefined),
    [transactions]
  );
  const retainedTransactions =
    isMobile && location.pathname !== tabPaths.transactions ? inactiveTransactions : undefined;
  const adjacentPanes = mobilePager && !prefersReducedMotion ? neighbors : [];
  const pathList = new Set([location.pathname, ...adjacentPanes.map(({ path }) => path)]);
  // Retain loaded transaction pages even when Transactions is not adjacent so
  // a deep scroll position can still be restored on return.
  if (retainedTransactions) pathList.add(tabPaths.transactions);

  return (
    <div
      {...swipe}
      className={`flex flex-col bg-gray-100 dark:bg-gray-950 ${mobilePager ? "h-dvh overflow-hidden" : "min-h-screen"}`}
    >
      <Header transactionsHref={isMobile ? getTransactionsUrl(transactionSearch) : undefined} />
      <main className={mobilePager ? "relative min-h-0 flex-1 overflow-hidden" : "flex-1 lg:pl-20"}>
        {Array.from(pathList, (path) => {
          const active = path === location.pathname;
          const neighbor = adjacentPanes.find((entry) => entry.path === path);
          const retained = path === tabPaths.transactions ? retainedTransactions : undefined;
          const pageLocation = active ? location : retained || neighbor?.location;
          if (!pageLocation) return null;

          return (
            <PagePane
              key={path}
              location={pageLocation}
              mobile={active ? mobilePager : isMobile}
              active={active}
              hidden={!active && !neighbor}
              side={neighbor?.side}
              previewOnly={!active && !retained}
              showPage={
                active ||
                Boolean(retained) ||
                (neighbor !== undefined && preparedPaths.includes(neighbor.path))
              }
              ready={isLanguageReady}
              panes={panes.current}
              scrollPositions={scrollPositions.current}
            />
          );
        })}
      </main>
      <NavigationBar
        isLanguageReady={isLanguageReady}
        mobileTransactionsSearch={transactionSearch}
        indicatorRef={indicator}
      />
    </div>
  );
}
