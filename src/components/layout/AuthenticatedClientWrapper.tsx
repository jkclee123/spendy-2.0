import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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

const snapDuration = 220;

interface PageMotion {
  source: Location;
  preview: TabPath | undefined;
  offset: number;
  settling: boolean;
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
  offset?: string;
  settling?: boolean;
  ready: boolean;
  scrollPositions: Map<string, number>;
}

function PagePane({
  location,
  mobile,
  active,
  hidden,
  offset,
  settling,
  ready,
  scrollPositions,
}: PagePaneProps) {
  const pane = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const restoring = useRef(false);
  const { pathname = "" } = location;

  useLayoutEffect(() => {
    const scroller = pane.current;
    const inner = content.current;
    if (!mobile || hidden || !scroller || !inner) return;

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
  }, [hidden, mobile, pathname, scrollPositions]);

  const stopRestoring = () => {
    restoring.current = false;
  };

  const page = ready ? (
    <AuthenticatedPage location={mobile ? location : undefined} />
  ) : (
    <PageLoading />
  );

  return (
    <div
      ref={pane}
      hidden={hidden}
      inert={!active}
      aria-hidden={!active || undefined}
      data-tab-pane={pathname}
      className={
        mobile
          ? "absolute inset-0 overflow-y-auto overscroll-y-contain bg-gray-100 dark:bg-gray-950"
          : undefined
      }
      style={
        mobile && offset
          ? {
              transform: `translateX(${offset})`,
              willChange: "transform",
              transition: settling ? `transform ${snapDuration}ms ease-out` : undefined,
            }
          : undefined
      }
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
}

export function AuthenticatedClientWrapper() {
  const { isLanguageReady } = useLanguageReady();
  const { isMobile, prefersReducedMotion } = useMobileViewport();
  const location = useLocation();
  const navigate = useNavigate();
  const tabIndex = tabOrder.findIndex((path) => path === location.pathname);
  const mobilePager = isMobile && tabIndex !== -1;
  const [motion, setMotion] = useState<PageMotion>();
  const latestMotion = useRef<PageMotion>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const transactionLocation = useRef<Location>(undefined);
  const scrollPositions = useRef(new Map<string, number>());

  useLayoutEffect(() => {
    if (location.pathname === tabPaths.transactions) {
      transactionLocation.current = location;
    }
  }, [location]);

  useLayoutEffect(() => {
    return () => {
      clearTimeout(timer.current);
      latestMotion.current = undefined;
    };
  }, [location, mobilePager, prefersReducedMotion]);

  useEffect(() => {
    if (!mobilePager || !isLanguageReady) return;
    for (const candidate of [tabOrder[tabIndex - 1], tabOrder[tabIndex + 1]]) {
      if (candidate) preloadTab(candidate);
    }
  }, [mobilePager, isLanguageReady, tabIndex]);

  const transactions =
    location.pathname === tabPaths.transactions ? location : transactionLocation.current;
  const transactionSearch = transactions?.search ?? "";

  function getTabUrl(path: TabPath) {
    if (path === tabPaths.transactions) return getTransactionsUrl(transactionSearch);
    if (path === tabPaths.create) {
      return getTransactionCreateUrl(
        location.pathname.startsWith("/transactions") ? location.pathname : tabPaths.transactions,
        location.pathname.startsWith("/transactions") ? location.search : transactionSearch
      );
    }
    return path;
  }

  function updateMotion(next: PageMotion | undefined) {
    latestMotion.current = next;
    setMotion(next);
  }

  const swipe = usePageSwipe({
    enabled: mobilePager && isLanguageReady,
    onDrag(dx) {
      if (prefersReducedMotion || latestMotion.current?.settling) return;
      const direction = dx < 0 ? 1 : -1;
      const preview = dx === 0 ? undefined : tabOrder[tabIndex + direction];
      const bound = preview ? window.innerWidth : 48;
      const distance = preview ? dx : dx * 0.18;
      const offset = Math.max(-bound, Math.min(bound, distance));
      updateMotion({ source: location, preview, offset, settling: false });
    },
    onEnd(direction) {
      if (latestMotion.current?.settling) return;
      const target = direction === 0 ? undefined : tabOrder[tabIndex + direction];
      const current = latestMotion.current;
      if (prefersReducedMotion || !current?.offset) {
        updateMotion(undefined);
        if (target) void navigate(getTabUrl(target));
        return;
      }
      updateMotion({
        source: location,
        preview: target ?? current.preview,
        offset: target ? -direction * window.innerWidth : 0,
        settling: true,
      });
      timer.current = setTimeout(() => {
        if (target) void navigate(getTabUrl(target));
        else updateMotion(undefined);
      }, snapDuration);
    },
  });

  const visibleMotion =
    mobilePager &&
    !prefersReducedMotion &&
    motion?.source === location &&
    latestMotion.current === motion
      ? motion
      : undefined;
  const preview = visibleMotion?.preview;
  const previewUrl = preview ? getTabUrl(preview) : "";
  const previewLocation = useMemo(() => parsePath(previewUrl), [previewUrl]);
  const inactiveTransactions = useMemo(
    () => (transactions ? { ...transactions, key: inactiveTabKey } : undefined),
    [transactions]
  );
  const activePath = location.pathname;
  const pathList = [activePath];
  if (preview) pathList.push(preview);
  // Keep the transaction list's loaded pages when leaving its tab. Reloading
  // only the first page would make large scroll offsets impossible to restore.
  if (
    isMobile &&
    transactions &&
    activePath !== tabPaths.transactions &&
    preview !== tabPaths.transactions
  ) {
    pathList.push(tabPaths.transactions);
  }

  return (
    <div
      {...swipe}
      className={`flex flex-col bg-gray-100 dark:bg-gray-950 ${mobilePager ? "h-dvh overflow-hidden" : "min-h-screen"}`}
    >
      <Header transactionsHref={isMobile ? getTransactionsUrl(transactionSearch) : undefined} />
      <main className={mobilePager ? "relative min-h-0 flex-1 overflow-hidden" : "flex-1 lg:pl-20"}>
        {pathList.map((path) => {
          const active = path === activePath;
          const hidden = !active && path !== preview;
          const pageLocation = active
            ? location
            : path === tabPaths.transactions && inactiveTransactions
              ? inactiveTransactions
              : previewLocation;
          const pageOffset = active
            ? "0%"
            : tabOrder.findIndex((tab) => tab === path) > tabIndex
              ? "100%"
              : "-100%";

          return (
            <PagePane
              key={path}
              location={pageLocation}
              mobile={active ? mobilePager : isMobile}
              active={active}
              hidden={hidden}
              offset={visibleMotion ? `calc(${pageOffset} + ${visibleMotion.offset}px)` : undefined}
              settling={visibleMotion?.settling}
              ready={isLanguageReady}
              scrollPositions={scrollPositions.current}
            />
          );
        })}
      </main>
      <NavigationBar
        isLanguageReady={isLanguageReady}
        mobileTransactionsSearch={transactionSearch}
        swipeProgress={
          visibleMotion && preview ? -visibleMotion.offset / window.innerWidth : undefined
        }
        swipeSettling={visibleMotion?.settling}
      />
    </div>
  );
}
