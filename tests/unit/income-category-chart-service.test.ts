import { beforeEach, describe, expect, it, vi } from "vitest";
import { getIncomeByCategory } from "@/lib/services/aggregates";
import type { CategoryAggregation } from "@/types";

const { apiAction } = vi.hoisted(() => ({ apiAction: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiAction }));

beforeEach(() => vi.resetAllMocks());

describe("getIncomeByCategory", () => {
  it("passes the inclusive year/month range and returns category and null groups", async () => {
    const rows: CategoryAggregation[] = [
      { category_id: "salary", emoji: "$", en_name: "Salary", zh_name: null, total: 500, count: 2 },
      { category_id: null, emoji: null, en_name: null, zh_name: null, total: 100, count: 1 },
    ];
    apiAction.mockResolvedValue(rows);
    expect(await getIncomeByCategory("user", 2025, 11, 2026, 2)).toEqual(rows);
    expect(apiAction).toHaveBeenCalledExactlyOnceWith(
      "aggregates.getIncomeByCategory",
      { startYear: 2025, startMonth: 11, endYear: 2026, endMonth: 2 },
      { userId: "user" }
    );
  });

  it("returns an empty array without category totals", async () => {
    apiAction.mockResolvedValue([]);
    expect(await getIncomeByCategory("user", 2026, 1, 2026, 1)).toEqual([]);
  });

  it("propagates action errors", async () => {
    const error = new Error("Forbidden");
    apiAction.mockRejectedValue(error);
    await expect(getIncomeByCategory("user", 2026, 1, 2026, 1)).rejects.toBe(error);
  });
});
