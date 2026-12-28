// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import messages from "../../messages/en.json";
import { clearChartCache } from "@/lib/chartCache";
import type { ChartOverview } from "@/lib/services/aggregates";
import { ToastProvider } from "@/components/ui/Toast";
import { ChartsPage } from "@/pages/ChartsPage";

const mocks = vi.hoisted(() => ({
  userId: "first-account",
  overview: vi.fn<(userId: string) => Promise<ChartOverview>>(),
  categories: vi.fn(async () => [
    { id: "food", type: "expense", en_name: "Food", is_active: true },
    { id: "car", type: "expense", en_name: "Car", is_active: false },
    { id: "unused", type: "expense", en_name: "Unused", is_active: false },
    { id: "salary", type: "income", en_name: "Salary", is_active: true },
  ]),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: mocks.userId } }) }));
vi.mock("@/hooks/useLanguage", () => ({ useLanguage: () => ({ lang: "en" }) }));
vi.mock("@/lib/services/aggregates", () => ({ getChartOverview: mocks.overview }));
vi.mock("@/lib/services/categories", () => ({ listByUser: mocks.categories }));
vi.mock("@/components/charts/RatioChart", () => ({ RatioChart: () => null }));

const i18n = createInstance();
await i18n.init({ lng: "en", resources: { en: messages }, initAsync: false });

const overview: ChartOverview = {
  current: { year: 2026, month: 1 },
  earliest: { year: 2024, month: 0 },
  expenses: [],
  income: [],
  annual: [
    { year: 2024, category_id: "food", type: "expense", total: 1200 },
    { year: 2024, category_id: "car", type: "expense", total: 1200 },
    { year: 2024, category_id: "salary", type: "income", total: 3000 },
    { year: 2026, category_id: null, type: "expense", total: 100 },
    { year: 2026, category_id: null, type: "income", total: 90 },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  clearChartCache();
  localStorage.clear();
  mocks.userId = "first-account";
  mocks.overview.mockResolvedValue(overview);
});
afterEach(cleanup);

function Location() {
  return <output data-testid="location">{useLocation().search}</output>;
}

function renderCharts() {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={["/charts?keep=yes"]}>
        <ToastProvider>
          <ChartsPage />
        </ToastProvider>
        <Location />
      </MemoryRouter>
    </I18nextProvider>
  );
}

function yearButton(year: number) {
  return screen.findByRole("button", { name: new RegExp(`^${year},`) });
}

function details() {
  return within(screen.getByRole("region", { name: "Selected year" }));
}

async function openExclusions(count = 0) {
  const toggle = await screen.findByRole("button", { name: `Exclude Categories (${count})` });
  fireEvent.click(toggle);
  return toggle;
}

it("shows continuous years with full-year averages and selects year-to-date by default", async () => {
  renderCharts();
  expect(screen.getByRole("heading", { name: "Expenses and Net Income by Year" })).toBeTruthy();
  expect((await yearButton(2026)).getAttribute("aria-pressed")).toBe("true");
  expect(details().getByRole("heading", { name: "2026 (Year to Date)" })).toBeTruthy();
  expect(details().getByText("$50.00")).toBeTruthy();
  expect(details().getByText("-$10.00")).toBeTruthy();
  expect(screen.getByRole("list").textContent).toBe("Monthly Average ExpensesAnnual Net Income");

  fireEvent.click(await yearButton(2024));
  expect(details().getByRole("heading", { name: "2024" })).toBeTruthy();
  expect(details().getByText("$200.00")).toBeTruthy();
  expect(details().getByText("$600.00")).toBeTruthy();

  fireEvent.click(await yearButton(2025));
  expect(details().getByRole("heading", { name: "2025" })).toBeTruthy();
  expect(details().getAllByText("$0.00")).toHaveLength(2);
});

it("counts February through December in the first year and all 12 months in later full years", async () => {
  mocks.overview.mockResolvedValue({
    ...overview,
    earliest: { year: 2024, month: 1 },
    annual: [
      { year: 2024, category_id: "food", type: "expense", total: 1100 },
      { year: 2024, category_id: "car", type: "expense", total: 1100 },
      { year: 2025, category_id: "car", type: "expense", total: 1200 },
    ],
  });
  renderCharts();
  fireEvent.click(await yearButton(2024));
  expect(details().getByText("$200.00")).toBeTruthy();
  await openExclusions();
  fireEvent.click(screen.getByRole("checkbox", { name: "Food" }));
  expect(details().getByText("$100.00")).toBeTruthy();
  expect(details().getByText("-$2,200.00")).toBeTruthy();
  fireEvent.click(await yearButton(2025));
  expect(details().getByText("$100.00")).toBeTruthy();
});

it("counts every month since a February start through the current month, including gaps", async () => {
  mocks.overview.mockResolvedValue({
    ...overview,
    earliest: { year: 2026, month: 1 },
    current: { year: 2026, month: 3 },
    annual: [{ year: 2026, category_id: "food", type: "expense", total: 300 }],
  });
  renderCharts();
  await yearButton(2026);
  expect(details().getByText("$100.00")).toBeTruthy();
  expect(details().getByText("-$300.00")).toBeTruthy();
});

it("filters only average expenses and keeps annual net income unchanged", async () => {
  renderCharts();
  fireEvent.click(await yearButton(2024));
  const toggle = await openExclusions();
  const expenses = within(screen.getByRole("group", { name: "Expense categories" }));
  expect(screen.queryByRole("checkbox", { name: "Salary" })).toBeNull();
  expect(expenses.getByRole("checkbox", { name: "Car" })).toBeTruthy();
  expect(expenses.queryByRole("checkbox", { name: "Unused" })).toBeNull();

  const food = expenses.getByRole<HTMLInputElement>("checkbox", { name: "Food" });
  expect(food.checked).toBe(false);
  fireEvent.click(expenses.getByText("Food"));
  expect(food.checked).toBe(true);
  expect(details().getByText("$100.00")).toBeTruthy();
  expect(details().getByText("$600.00")).toBeTruthy();
  expect(toggle.textContent).toContain("(1)");

  for (const box of screen.getAllByRole<HTMLInputElement>("checkbox")) {
    if (!box.checked) fireEvent.click(box);
  }
  expect(details().getByRole("heading", { name: "2024" })).toBeTruthy();
  expect(details().getByText("$0.00")).toBeTruthy();
  expect(details().getByText("$600.00")).toBeTruthy();
  expect(await yearButton(2025)).toBeTruthy();
  expect(await yearButton(2026)).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Clear exclusions" }));
  expect(toggle.textContent).toContain("(0)");
  expect(details().getByText("$200.00")).toBeTruthy();
  expect(details().getByText("$600.00")).toBeTruthy();
  expect(mocks.overview).toHaveBeenCalledTimes(1);
  expect(mocks.categories).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId("location").textContent).toBe("?keep=yes");
});

it("remembers expense exclusions per account without changing year-to-date net income", async () => {
  const first = renderCharts();
  await yearButton(2026);
  const toggle = await openExclusions();
  const uncategorized = screen.getByRole<HTMLInputElement>("checkbox", { name: "Uncategorized" });
  fireEvent.click(uncategorized);
  expect(details().getByText("$0.00")).toBeTruthy();
  expect(details().getByText("-$10.00")).toBeTruthy();
  uncategorized.focus();
  fireEvent.keyDown(uncategorized, { key: "Escape" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(toggle);
  first.unmount();

  mocks.userId = "second-account";
  const second = renderCharts();
  await yearButton(2026);
  expect(details().getByText("-$10.00")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Exclude Categories (0)" })).toBeTruthy();
  second.unmount();

  mocks.userId = "first-account";
  renderCharts();
  await yearButton(2026);
  expect(details().getByText("-$10.00")).toBeTruthy();
  await openExclusions(1);
  expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Uncategorized" }).checked).toBe(
    true
  );
});

it("restores saved expense filters and ignores previously saved income filters", async () => {
  localStorage.setItem(
    "spendy:annual-chart:exclusions:first-account",
    JSON.stringify(["income:salary", "income:", "expense:food"])
  );
  renderCharts();
  fireEvent.click(await yearButton(2024));
  await openExclusions(1);
  expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Food" }).checked).toBe(true);
  expect(details().getByText("$100.00")).toBeTruthy();
  expect(details().getByText("$600.00")).toBeTruthy();
});

it("shows an empty state when there is no transaction history", async () => {
  mocks.overview.mockResolvedValue({ ...overview, earliest: null, annual: [] });
  renderCharts();
  expect(await screen.findByText("No transaction history to chart.")).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Selected year" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Exclude Categories/ })).toBeNull();
});
