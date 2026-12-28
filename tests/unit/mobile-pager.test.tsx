// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Profiler } from "react";
import { useLocation } from "react-router-dom";
import App from "@/App";
import { ToastProvider } from "@/components/ui/Toast";
import { useChartOverview } from "@/hooks/useChartData";
import { useUserCategories } from "@/hooks/useUserCategories";
import { clearChartCache } from "@/lib/chartCache";
import { listByUser } from "@/lib/services/categories";

const loadOverview = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@/lib/services/aggregates", () => ({ getChartOverview: loadOverview }));
vi.mock("@/lib/services/categories", () => ({ listByUser: vi.fn(async () => []) }));

vi.mock("@/lib/auth", () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
  ProtectedRoute: ({ children }: { children: React.ReactNode }) => children,
  useAuth: () => ({ user: { id: "user" } }),
}));

vi.mock("@/lib/LanguageProvider", () => ({
  LanguageProvider: ({ children }: { children: React.ReactNode }) => (
    <ToastProvider>{children}</ToastProvider>
  ),
  useLanguageReady: () => ({ isLanguageReady: true }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@/pages/TransactionsPage", () => ({
  TransactionsPage: () => {
    const { search } = useLocation();
    return <h2>Transactions{search}</h2>;
  },
}));
vi.mock("@/pages/ChartsPage", () => ({
  ChartsPage: () => {
    useChartOverview("preview-test");
    useUserCategories("preview-test");
    return <h2>Charts page</h2>;
  },
}));
vi.mock("@/pages/TransactionCreatePage", () => ({
  TransactionCreatePage: () => <h2>Add page</h2>,
}));
vi.mock("@/pages/CategoriesPage", () => ({
  CategoriesPage: () => <h2>Categories page</h2>,
}));
vi.mock("@/pages/SettingsPage", () => ({
  SettingsPage: () => <h2>Settings page</h2>,
}));
vi.mock("@/pages/TransactionUpdatePage", () => ({
  TransactionUpdatePage: () => <h2>Edit page</h2>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  clearChartCache();
});

function renderApp(path: string, { desktop = false, reducedMotion = false } = {}) {
  window.history.replaceState(null, "", path);
  vi.stubGlobal("innerWidth", desktop ? 1280 : 400);
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("1024px") ? desktop : reducedMotion,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
  vi.stubGlobal("scrollTo", vi.fn());
  const pending = new Map<number, FrameRequestCallback>();
  let frame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    pending.set(++frame, callback);
    return frame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => pending.delete(id));
  const idle = new Map<number, IdleRequestCallback>();
  vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) => {
    idle.set(++frame, callback);
    return frame;
  });
  vi.stubGlobal("cancelIdleCallback", (id: number) => idle.delete(id));
  const onRender = vi.fn();
  const result = render(
    <Profiler id="mobile-pager" onRender={onRender}>
      <App />
    </Profiler>
  );
  return {
    ...result,
    onRender,
    pending,
    flushIdle: () => {
      const callbacks = Array.from(idle.values());
      idle.clear();
      act(() =>
        callbacks.forEach((callback) => callback({ didTimeout: false, timeRemaining: () => 50 }))
      );
    },
    flushFrame: () => {
      const callbacks = Array.from(pending.values());
      pending.clear();
      act(() => callbacks.forEach((callback) => callback(performance.now())));
    },
  };
}

function pane(path: string) {
  return document.querySelector<HTMLElement>(`[data-tab-pane="${path}"]`)!;
}

function nav() {
  return within(document.querySelector<HTMLElement>("[data-page-swipe-nav]")!);
}

function touch(clientX: number) {
  return { clientX, clientY: 50, identifier: 1 };
}

function drag(element: HTMLElement, start: number, dx: number) {
  fireEvent.touchStart(element, { touches: [touch(start)] });
  fireEvent.touchMove(element, { touches: [touch(start + dx)] });
  return () => fireEvent.touchEnd(element, { touches: [], changedTouches: [touch(start + dx)] });
}

describe("mobile pager", () => {
  it("reveals an inert live page and commits its route while preserving scroll and filters", async () => {
    const { flushFrame } = renderApp("/transactions?name=Tea");
    const transactionsHeading = await screen.findByRole("heading", {
      name: "Transactions?name=Tea",
    });
    const transactions = pane("/transactions");
    const logo = screen.getByRole("link", { name: "Spendy" });
    const bottomBar = document.querySelector<HTMLElement>("[data-page-swipe-nav]");
    transactions.scrollTop = 900;
    fireEvent.scroll(transactions);

    const prepared = pane("/charts");
    expect(prepared.querySelector("h2")).toBeNull();
    const finish = drag(transactions, 350, -210);
    flushFrame();
    await waitFor(() => expect(pane("/charts").textContent).toBe("Charts page"));
    const previewHeading = pane("/charts").querySelector("h2");
    expect(pane("/charts").hasAttribute("inert")).toBe(true);
    expect(pane("/charts")).toBe(prepared);
    expect(prepared.style.translate).toBe("100%");
    expect(prepared.style.transform).toBe("translate3d(-210px, 0, 0)");
    expect(window.location.pathname).toBe("/transactions");
    expect(screen.getByRole("link", { name: "Spendy" })).toBe(logo);
    expect(document.querySelector("[data-page-swipe-nav]")).toBe(bottomBar);

    finish();
    expect(window.location.pathname).toBe("/transactions");
    expect(await screen.findByRole("heading", { name: "Charts page" })).toBe(previewHeading);
    expect(window.location.pathname).toBe("/charts");
    expect(pane("/charts").style.transform).toBe("");
    expect(pane("/transactions").classList.contains("invisible")).toBe(true);

    const back = drag(pane("/charts"), 50, 219);
    flushFrame();
    expect(pane("/transactions").hasAttribute("inert")).toBe(true);
    back();
    expect(await screen.findByRole("heading", { name: "Transactions?name=Tea" })).toBe(
      transactionsHeading
    );
    expect(window.location.search).toBe("?name=Tea");
    expect(pane("/transactions")).toBe(transactions);
    expect(transactions.scrollTop).toBe(900);

    fireEvent.click(nav().getByRole("link", { name: "settings" }));
    await screen.findByRole("heading", { name: "Settings page" });
    pane("/settings").scrollTop = 220;
    fireEvent.scroll(pane("/settings"));
    fireEvent.click(nav().getByRole("link", { name: "transactions" }));
    expect(window.location.search).toBe("?name=Tea");
    expect(pane("/transactions").scrollTop).toBe(900);

    window.history.back();
    await screen.findByRole("heading", { name: "Settings page" });
    expect(window.location.pathname).toBe("/settings");
    expect(pane("/settings").scrollTop).toBe(220);
    expect(nav().getByRole("link", { name: "settings" }).getAttribute("aria-current")).toBe("page");
  });

  it("snaps back on a short drag and holds the final tab at the boundary", async () => {
    const { flushFrame } = renderApp("/settings");
    const heading = await screen.findByRole("heading", { name: "Settings page" });
    const finish = drag(heading, 120, 25);
    flushFrame();
    finish();
    expect(pane("/settings").style.transition).toContain("transform");
    await waitFor(() => expect(pane("/settings").style.transform).toBe(""));
    expect(window.location.pathname).toBe("/settings");

    const finishAtBoundary = drag(heading, 350, -210);
    flushFrame();
    finishAtBoundary();
    await waitFor(() => expect(pane("/settings").style.transform).toBe(""));
    expect(window.location.pathname).toBe("/settings");
    expect(nav().getByRole("link", { name: "settings" }).getAttribute("aria-current")).toBe("page");
  });

  it("swipes from the bottom bar to Add and Categories with reduced motion", async () => {
    renderApp("/charts", { reducedMotion: true });
    await screen.findByRole("heading", { name: "Charts page" });
    const finish = drag(nav().getByRole("link", { name: "charts" }), 350, -210);
    expect(pane("/charts").style.transform).toBe("");
    expect(pane("/transactions/create")).toBeNull();
    finish();
    await screen.findByRole("heading", { name: "Add page" });
    expect(window.location.pathname).toBe("/transactions/create");

    drag(nav().getByRole("link", { name: "create" }), 350, -210)();
    await screen.findByRole("heading", { name: "Categories page" });
    expect(window.location.pathname).toBe("/categories");
  });

  it("coalesces touch moves without React commits after the neighbor is revealed", async () => {
    const { flushFrame, flushIdle, onRender, pending } = renderApp("/transactions");
    const heading = await screen.findByRole("heading", { name: "Transactions" });
    flushIdle();
    await waitFor(() => expect(pane("/charts").textContent).toBe("Charts page"));
    expect(loadOverview).not.toHaveBeenCalled();
    expect(listByUser).not.toHaveBeenCalled();

    onRender.mockClear();
    fireEvent.touchStart(heading, { touches: [touch(350)] });

    for (let frame = 0; frame < 12; frame++) {
      for (let move = 0; move < 10; move++) {
        fireEvent.touchMove(heading, { touches: [touch(310 - frame * 10 - move)] });
      }
      expect(pending.size).toBe(1);
      flushFrame();
    }

    const indicator = document.querySelector<HTMLElement>("[data-page-swipe-nav] div[aria-hidden]");
    expect(pane("/transactions").style.transform).toBe("translate3d(-159px, 0, 0)");
    expect(pane("/charts").style.transform).toBe("translate3d(-159px, 0, 0)");
    expect(indicator?.style.getPropertyValue("--swipe-highlight")).toBe("39.75%");
    expect(onRender).not.toHaveBeenCalled();

    fireEvent.touchCancel(heading);
    await waitFor(() => expect(pane("/charts").style.transform).toBe(""));
    expect(window.location.pathname).toBe("/transactions");
    expect(indicator?.style.getPropertyValue("--swipe-highlight")).toBe("");
    expect(loadOverview).not.toHaveBeenCalled();
    expect(listByUser).not.toHaveBeenCalled();

    const finish = drag(heading, 350, -210);
    flushFrame();
    expect(loadOverview).not.toHaveBeenCalled();
    finish();
    await screen.findByRole("heading", { name: "Charts page" });
    expect(loadOverview).toHaveBeenCalledTimes(1);
    expect(listByUser).toHaveBeenCalledTimes(1);
  });

  it("keeps a preview ready if the first swipe interrupts idle preparation", async () => {
    const { flushFrame, flushIdle, onRender } = renderApp("/transactions");
    const heading = await screen.findByRole("heading", { name: "Transactions" });
    drag(heading, 350, -85);
    flushIdle();
    flushFrame();
    await waitFor(() => expect(pane("/charts").textContent).toBe("Charts page"));
    const preview = pane("/charts").querySelector("h2");
    fireEvent.touchCancel(heading);
    fireEvent(
      pane("/transactions"),
      Object.assign(new Event("transitionend"), { propertyName: "transform" })
    );
    expect(pane("/transactions").style.transform).toBe("");
    onRender.mockClear();
    drag(heading, 350, -115);
    flushFrame();
    expect(pane("/charts").querySelector("h2")).toBe(preview);
    expect(pane("/charts").style.transform).toBe("translate3d(-115px, 0, 0)");
    expect(loadOverview).not.toHaveBeenCalled();
    expect(onRender).not.toHaveBeenCalled();
  });

  it("uses the restored chart filters when Back activates a prepared preview", async () => {
    const { flushIdle } = renderApp("/charts?catYear=2025");
    await screen.findByRole("heading", { name: "Charts page" });
    fireEvent.click(nav().getByRole("link", { name: "transactions" }));
    await screen.findByRole("heading", { name: "Transactions" });
    loadOverview.mockClear();
    flushIdle();
    await waitFor(() => expect(pane("/charts").textContent).toBe("Charts page"));
    expect(loadOverview).not.toHaveBeenCalled();

    window.history.back();
    await screen.findByRole("heading", { name: "Charts page" });
    expect(loadOverview).toHaveBeenCalledExactlyOnceWith("preview-test", {
      ratio: { kind: "year", year: 2025 },
    });
  });

  it("settles a quick flick before any drag frame and discards queued paint after navigation", async () => {
    const { flushFrame, pending } = renderApp("/charts");
    const heading = await screen.findByRole("heading", { name: "Charts page" });
    drag(heading, 350, -80)();
    expect(window.location.pathname).toBe("/charts");
    flushFrame();
    expect(pane("/charts").style.transform).toBe("translate3d(-80px, 0, 0)");
    flushFrame();
    expect(pane("/charts").style.transform).toBe("translate3d(-400px, 0, 0)");
    await screen.findByRole("heading", { name: "Add page" });
    expect(pane("/transactions/create").style.transform).toBe("");

    const add = pane("/transactions/create");
    const finish = drag(add, 350, -210);
    expect(pending.size).toBe(1);
    fireEvent.click(nav().getByRole("link", { name: "settings" }));
    await screen.findByRole("heading", { name: "Settings page" });
    expect(pending.size).toBe(0);
    finish();
    expect(pane("/settings").style.transform).toBe("");
    expect(window.location.pathname).toBe("/settings");
  });

  it.each([
    ["/transactions/update/id", false, "Edit page"],
    ["/settings", true, "Settings page"],
  ])("leaves %s outside the pager at desktop=%s", async (path, desktop, title) => {
    renderApp(path, { desktop });
    const heading = await screen.findByRole("heading", { name: title });
    drag(heading, 350, -210)();
    expect(pane(path).style.transform).toBe("");
    expect(window.location.pathname).toBe(path);
  });
});
