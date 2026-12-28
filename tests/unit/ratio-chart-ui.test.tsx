// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import messages from "../../messages/en.json";
import zhHK from "../../messages/zh-HK.json";
import { clearChartCache } from "@/lib/chartCache";
import { ToastProvider } from "@/components/ui/Toast";
import { ChartsPage } from "@/pages/ChartsPage";

const mocks = vi.hoisted(() => ({
  expense: vi.fn(),
  income: vi.fn(),
  overview: vi.fn(),
  lang: "en",
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "user" } }) }));
vi.mock("@/hooks/useLanguage", () => ({ useLanguage: () => ({ lang: mocks.lang }) }));
vi.mock("@/components/charts/AnnualChart", () => ({
  AnnualChart: () => null,
}));
vi.mock("@/lib/services/aggregates", () => ({
  getExpensesByCategory: mocks.expense,
  getIncomeByCategory: mocks.income,
  getChartOverview: mocks.overview,
}));
const i18n = createInstance();
await i18n.init({ lng: "en", resources: { en: messages, "zh-HK": zhHK }, initAsync: false });
function Location() {
  return <output data-testid="location">{useLocation().search}</output>;
}
function renderChart(search = "") {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={[`/charts${search}`]}>
        <ToastProvider>
          <ChartsPage />
        </ToastProvider>
        <Location />
      </MemoryRouter>
    </I18nextProvider>
  );
}
beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.clearAllMocks();
  mocks.lang = "en";
  clearChartCache();
  const expenses = [{ category_id: "food", en_name: "Food", emoji: "F", total: 40, count: 1 }];
  const income = [
    { category_id: "salary", en_name: "Salary", zh_name: "Pay", emoji: "$", total: 200, count: 1 },
    { category_id: null, total: 50, count: 1 },
  ];
  mocks.expense.mockResolvedValue(expenses);
  mocks.income.mockResolvedValue(income);
  mocks.overview.mockResolvedValue({
    current: { year: 2026, month: 1 },
    earliest: { year: 2025, month: 11 },
    expenses,
    income,
  });
});
afterEach(cleanup);
async function expectRange(...range: number[]) {
  await waitFor(() => {
    expect(mocks.expense).toHaveBeenLastCalledWith("user", ...range);
    expect(mocks.income).toHaveBeenLastCalledWith("user", ...range);
  });
  await screen.findByText("Total Income");
}
describe("merged ratio card", () => {
  it("renders one bordered control and expense then income categories in the original card", async () => {
    renderChart();
    await screen.findByText("Total Income");
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
    expect(screen.getAllByRole("button")).toHaveLength(2);
    const control = screen.getByRole("combobox", { name: "Select period" });
    for (const className of ["border", "border-gray-400", "dark:border-gray-500", "min-h-[44px]"]) {
      expect(control.classList.contains(className)).toBe(true);
    }
    const card = screen.getByRole("heading", { name: "Expenses Ratio" }).parentElement!
      .parentElement!;
    expect(card.classList.contains("rounded-2xl")).toBe(true);
    expect(card.classList.contains("shadow-md")).toBe(true);
    expect(card.contains(screen.getByText("Total Income"))).toBe(true);
    expect(screen.queryByRole("heading", { name: "Income Ratio" })).toBeNull();
    const texts = [...card.querySelectorAll("p, a")].map((node) => node.textContent);
    expect(texts.indexOf("Total Expenses")).toBeLessThan(texts.indexOf("Total Income"));
    const income = screen.getByRole("link", { name: /Salary/ });
    const params = new URL(income.getAttribute("href")!, "http://localhost").searchParams;
    expect(Object.fromEntries(params)).toEqual({
      type: "income",
      category: "salary",
      fromDate: "2026-02-01",
      toDate: "2026-02-28",
    });
    expect(params.has("name")).toBe(false);
    expect(income.className).toBe("flex items-center gap-2 hover:opacity-70 transition-opacity");
    expect(screen.getByText("Uncategorized").closest("a")).toBeNull();
    expect(screen.getByRole("link", { name: /Total Income/ }).textContent).toContain("$250.00");
    const net = screen.getByText("Net Income").parentElement!;
    expect(net.textContent).toContain("$210.00");
    expect(net.querySelector("p:last-child")!.className).toBe("text-2xl font-bold text-purple-400");
    expect(mocks.overview).toHaveBeenCalledExactlyOnceWith("user", {
      ratio: null,
    });
    expect(mocks.expense).not.toHaveBeenCalled();
    expect(mocks.income).not.toHaveBeenCalled();
  });
  it("shares month, year and all-time selection and arrows while preserving unrelated URL params", async () => {
    renderChart("?catMonth=2026-01&keep=yes");
    await screen.findByText("Total Income");
    expect(mocks.overview).toHaveBeenCalledExactlyOnceWith("user", {
      ratio: { kind: "month", year: 2026, month: 0 },
    });
    fireEvent.click(screen.getByRole("button", { name: "Previous period" }));
    await expectRange(2025, 12, 2025, 12);
    expect(screen.getByTestId("location").textContent).toContain("catMonth=2025-12");
    fireEvent.click(screen.getByRole("button", { name: "Next period" }));
    expect(screen.getByRole<HTMLSelectElement>("combobox").value).toBe("m-2026-0");
    expect(mocks.expense).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "y-2026" } });
    await expectRange(2026, 1, 2026, 12);
    expect(screen.getByRole("link", { name: /Salary/ }).getAttribute("href")).toContain(
      "toDate=2026-12-31"
    );
    fireEvent.click(screen.getByRole("button", { name: "Previous period" }));
    await expectRange(2025, 1, 2025, 12);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "all-time" } });
    await expectRange(2025, 12, 2026, 2);
    expect(screen.getByTestId("location").textContent).toBe("?keep=yes&catAllTime=1");
    expect(screen.getByRole("link", { name: /Salary/ }).getAttribute("href")).toBe(
      "/transactions?type=income&category=salary"
    );
    for (const button of screen.getAllByRole("button"))
      expect((button as HTMLButtonElement).disabled).toBe(true);
  });
  it("localizes income categories and keeps income visible when expenses are empty", async () => {
    mocks.lang = "zh-HK";
    const overview = await mocks.overview();
    mocks.overview.mockResolvedValue({ ...overview, expenses: [] });
    renderChart("?catYear=2025");
    await screen.findByText("Total Income");
    expect(screen.getByRole("link", { name: /Pay/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Total Expenses/ }).textContent).toContain("$0.00");
    expect(screen.getByRole("link", { name: /Total Income/ }).textContent).toContain("$250.00");
  });
  it.each([
    [300, 50, "-$250.00"],
    [0, 0, "$0.00"],
  ])("renders net income for expenses %s and income %s", async (expense, income, expected) => {
    mocks.overview.mockResolvedValue({
      current: { year: 2026, month: 1 },
      earliest: null,
      expenses: [{ category_id: "food", total: expense }],
      income: [{ category_id: "salary", total: income }],
    });
    renderChart();
    await screen.findByText("Total Income");
    expect(screen.getByText("Net Income").parentElement!.textContent).toContain(expected);
  });
});

it("renders cached totals immediately and refreshes them on a return visit", async () => {
  const first = renderChart();
  await screen.findByText("$210.00");
  first.unmount();
  mocks.overview.mockResolvedValueOnce({
    current: { year: 2026, month: 1 },
    earliest: null,
    expenses: [],
    income: [{ category_id: null, total: 20 }],
  });
  renderChart();
  expect(screen.getByText("$210.00")).toBeTruthy();
  await waitFor(() => expect(screen.queryByText("$210.00")).toBeNull());
  expect(mocks.overview).toHaveBeenCalledTimes(2);
});

it("shows only a toast on overview failure without showing zero balances", async () => {
  mocks.overview.mockRejectedValueOnce(new Error("offline"));
  renderChart();
  expect((await screen.findByRole("alert")).textContent).toBe("Could not update charts");
  fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
  expect(screen.queryByText(messages.charts.loadError)).toBeNull();
  expect(screen.queryByText("Total Expenses")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it("shows the same toast when changing periods offline", async () => {
  renderChart();
  await screen.findByText("Total Income");
  mocks.expense.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Previous period" }));
  expect((await screen.findByRole("alert")).textContent).toBe(messages.charts.loadError);
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Next period" }));
  await screen.findByText("Total Income");
});

it("keeps cached totals visible with a short Chinese toast when refresh fails", async () => {
  await i18n.changeLanguage("zh-HK");
  const first = renderChart();
  await screen.findByText("$210.00");
  first.unmount();
  mocks.overview.mockRejectedValueOnce(new Error("offline"));
  renderChart();
  expect((await screen.findByRole("alert")).textContent).toBe("無法更新圖表");
  expect(screen.getByText("$210.00")).toBeTruthy();
});
