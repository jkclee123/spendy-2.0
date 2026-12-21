// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLocation } from "react-router-dom";
import App from "@/App";

vi.mock("@/lib/auth", () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
  ProtectedRoute: ({ children }: { children: React.ReactNode }) => children,
  useAuth: () => ({ user: { id: "user" } }),
}));

vi.mock("@/lib/LanguageProvider", () => ({
  LanguageProvider: ({ children }: { children: React.ReactNode }) => children,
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
  ChartsPage: () => <h2>Charts page</h2>,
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
  return render(<App />);
}

function pane(path: string) {
  return document.querySelector<HTMLElement>(`[data-tab-pane="${path}"]`)!;
}

function nav() {
  return within(document.querySelector<HTMLElement>("[data-page-swipe-nav]")!);
}

function drag(element: HTMLElement, start: number, dx: number) {
  const touch = (clientX: number) => ({ clientX, clientY: 50, identifier: 1 });
  fireEvent.touchStart(element, { touches: [touch(start)] });
  fireEvent.touchMove(element, { touches: [touch(start + dx)] });
  return () => fireEvent.touchEnd(element, { touches: [], changedTouches: [touch(start + dx)] });
}

describe("mobile pager", () => {
  it("reveals an inert live page and commits its route while preserving scroll and filters", async () => {
    renderApp("/transactions?name=Tea");
    const transactionsHeading = await screen.findByRole("heading", {
      name: "Transactions?name=Tea",
    });
    const transactions = pane("/transactions");
    const logo = screen.getByRole("link", { name: "Spendy" });
    const bottomBar = document.querySelector<HTMLElement>("[data-page-swipe-nav]");
    transactions.scrollTop = 900;
    fireEvent.scroll(transactions);

    const finish = drag(transactions, 350, -210);
    await waitFor(() => expect(pane("/charts").textContent).toBe("Charts page"));
    const previewHeading = pane("/charts").querySelector("h2");
    expect(pane("/charts").hasAttribute("inert")).toBe(true);
    expect(pane("/charts").style.transform).toContain("100% + -210px");
    expect(window.location.pathname).toBe("/transactions");
    expect(screen.getByRole("link", { name: "Spendy" })).toBe(logo);
    expect(document.querySelector("[data-page-swipe-nav]")).toBe(bottomBar);

    finish();
    expect(window.location.pathname).toBe("/transactions");
    expect(await screen.findByRole("heading", { name: "Charts page" })).toBe(previewHeading);
    expect(window.location.pathname).toBe("/charts");
    expect(pane("/transactions").hidden).toBe(true);

    const back = drag(pane("/charts"), 50, 219);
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
    renderApp("/settings");
    const heading = await screen.findByRole("heading", { name: "Settings page" });
    drag(heading, 120, 25)();
    expect(pane("/settings").style.transition).toContain("transform");
    await waitFor(() => expect(pane("/settings").style.transform).toBe(""));
    expect(window.location.pathname).toBe("/settings");

    drag(heading, 350, -210)();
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
