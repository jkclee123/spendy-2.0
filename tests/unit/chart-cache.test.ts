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
  const first = refreshChartCache("a", "trend:2026", load);
  const duplicate = refreshChartCache("a", "trend:2026", load);
  clearChartCache("a");
  await Promise.all([first, duplicate]);
  expect(load).toHaveBeenCalledTimes(1);
  expect(readChartCache("a", "trend:2026")).toBeUndefined();
});

it("isolates users and filters, expires cached data and clears all accounts on sign-out", async () => {
  vi.useFakeTimers();
  await refreshChartCache("a", "trend:2026", async () => 20);
  expect(readChartCache("a", "trend:2026")).toBe(20);
  expect(readChartCache("b", "trend:2026")).toBeUndefined();
  expect(readChartCache("a", "trend:2025")).toBeUndefined();
  vi.advanceTimersByTime(300001);
  expect(readChartCache("a", "trend:2026")).toBeUndefined();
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
  await refreshChartCache("a", "trend", async () => 10);
  const query = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), error: null };
  from.mockReturnValue(query);
  await deactivateCategory("category", "a");
  expect(readChartCache("a", "trend")).toBeUndefined();
});

it("issues one overview request for a filtered link and converts both periods once", async () => {
  const category = "00000000-0000-0000-0000-000000000003";
  const filters = chartFilters(
    new URLSearchParams(`catMonth=2025-12&trendYear=2025&trendYear2=2024&trendCat=${category}`)
  );
  rpc.mockResolvedValue({
    data: { current: { year: 2026, month: 1 }, earliest: { year: 2025, month: 12 } },
    error: null,
  });
  expect(await getChartOverview("a", filters)).toEqual({
    current: { year: 2026, month: 0 },
    earliest: { year: 2025, month: 11 },
  });
  expect(rpc).toHaveBeenCalledExactlyOnceWith("get_chart_overview", {
    p_user_id: "a",
    p_ratio_year: 2025,
    p_ratio_month: 12,
    p_all_time: false,
    p_trend_year: 2025,
    p_comparison_year: 2024,
    p_category_id: category,
  });
  expect(
    chartFilters(new URLSearchParams("trendCat=broken&catMonth=2026-14&trendYear=99999999999"))
  ).toEqual({
    ratio: null,
    year: null,
    comparisonYear: null,
    category: null,
  });
});
