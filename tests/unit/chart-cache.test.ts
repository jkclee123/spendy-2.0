import { afterEach, expect, it, vi } from "vitest";
import { clearChartCache, readChartCache, refreshChartCache } from "@/lib/chartCache";
import { chartFilters } from "@/lib/chartFilters";
import { getChartOverview } from "@/lib/services/aggregates";
import { createTransaction } from "@/lib/services/transactions";
import { deactivateCategory } from "@/lib/services/categories";

const { rpc, from } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc, from } }));

afterEach(() => {
  clearChartCache();
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("reuses pending requests and drops late results after clearing the account", async () => {
  const load = vi.fn(async () => 50);
  const first = refreshChartCache("a", "overview", load);
  const duplicate = refreshChartCache("a", "overview", load);
  clearChartCache("a");
  await Promise.all([first, duplicate]);
  expect(load).toHaveBeenCalledTimes(1);
  expect(readChartCache("a", "overview")).toBeUndefined();
});

it("isolates users and filters, expires cached data and clears all accounts on sign-out", async () => {
  vi.useFakeTimers();
  await refreshChartCache("a", "ratio:2026", async () => 20);
  expect(readChartCache("a", "ratio:2026")).toBe(20);
  expect(readChartCache("b", "ratio:2026")).toBeUndefined();
  expect(readChartCache("a", "ratio:2025")).toBeUndefined();
  vi.advanceTimersByTime(300001);
  expect(readChartCache("a", "ratio:2026")).toBeUndefined();
  await refreshChartCache("b", "ratio", async () => 12);
  clearChartCache();
  expect(readChartCache("b", "ratio")).toBeUndefined();
});

it("invalidates chart data on successful transaction and category writes", async () => {
  await refreshChartCache("a", "ratio", async () => 15);
  rpc.mockResolvedValue({ data: "tx", error: null });
  await createTransaction({
    userId: "a",
    amount: 4,
    name: "Lunch",
    type: "expense",
    createdAt: 1,
    timezoneOffset: 0,
  });
  expect(readChartCache("a", "ratio")).toBeUndefined();
  await refreshChartCache("a", "overview", async () => 10);
  const query = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), error: null };
  from.mockReturnValue(query);
  await deactivateCategory("category", "a");
  expect(readChartCache("a", "overview")).toBeUndefined();
});

it("keeps the ratio data available if the annual totals are missing during rollout", async () => {
  const data = { current: { year: 2026, month: 1 }, earliest: null, income: [], expenses: [] };
  rpc.mockResolvedValue({ data, error: null });
  expect(await getChartOverview("a", { ratio: null })).toEqual({
    ...data,
    current: { year: 2026, month: 0 },
    annual: null,
  });
});

it("loads annual totals and the selected ratio period in one overview request", async () => {
  const category = "00000000-0000-0000-0000-000000000003";
  const filters = chartFilters(
    new URLSearchParams(`catMonth=2025-12&trendYear=2025&trendYear2=2024&trendCat=${category}`)
  );
  const expenses = [
    { category_id: null, emoji: null, en_name: null, zh_name: null, total: 12.75, count: 1 },
  ];
  expect(filters).toEqual({ ratio: { kind: "month", year: 2025, month: 11 } });
  rpc.mockResolvedValue({
    data: {
      current: { year: 2026, month: 1 },
      earliest: { year: 2025, month: 12 },
      expenses,
      income: [],
      annual: [
        { year: 2025, category_id: null, type: "expense", total: "12.75" },
        { year: 2026, category_id: category, type: "income", total: 25 },
      ],
    },
    error: null,
  });
  expect(await getChartOverview("a", filters)).toEqual({
    current: { year: 2026, month: 0 },
    earliest: { year: 2025, month: 11 },
    expenses,
    income: [],
    annual: [
      { year: 2025, category_id: null, type: "expense", total: 12.75 },
      { year: 2026, category_id: category, type: "income", total: 25 },
    ],
  });
  expect(rpc).toHaveBeenCalledExactlyOnceWith("get_chart_overview", {
    p_user_id: "a",
    p_ratio_year: 2025,
    p_ratio_month: 12,
    p_all_time: false,
  });
  expect(
    chartFilters(new URLSearchParams("trendCat=broken&catMonth=2026-14&trendYear=99999999999"))
  ).toEqual({
    ratio: null,
  });
});
