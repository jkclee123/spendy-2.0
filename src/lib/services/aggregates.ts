import type { ChartFilters } from "@/lib/chartFilters";
import { apiAction } from "@/lib/api";
import type { CategoryAggregation, NameAggregation } from "@/types";

export function getIncomeTotal(
  userId: string,
  startYear: number,
  startMonth: number,
  endYear: number,
  endMonth: number
): Promise<number> {
  return apiAction(
    "aggregates.getIncomeTotal",
    { startYear, startMonth, endYear, endMonth },
    { userId }
  );
}

export function getExpensesByCategory(
  userId: string,
  startYear: number,
  startMonth: number,
  endYear: number,
  endMonth: number
): Promise<CategoryAggregation[]> {
  return apiAction(
    "aggregates.getExpensesByCategory",
    { startYear, startMonth, endYear, endMonth },
    { userId }
  );
}

export function getIncomeByCategory(
  userId: string,
  startYear: number,
  startMonth: number,
  endYear: number,
  endMonth: number
): Promise<CategoryAggregation[]> {
  return apiAction(
    "aggregates.getIncomeByCategory",
    { startYear, startMonth, endYear, endMonth },
    { userId }
  );
}

export function getIncomeByName(
  userId: string,
  startYear: number,
  startMonth: number,
  endYear: number,
  endMonth: number
): Promise<NameAggregation[]> {
  return apiAction(
    "aggregates.getIncomeByName",
    { startYear, startMonth, endYear, endMonth },
    { userId }
  );
}

type Period = { year: number; month: number };

export type AnnualCategoryTotal = {
  year: number;
  category_id: string | null;
  type: "expense" | "income";
  total: number;
};

export interface ChartOverview {
  current: Period;
  earliest: Period | null;
  expenses: CategoryAggregation[];
  income: CategoryAggregation[];
  annual: AnnualCategoryTotal[] | null;
}

export function getChartOverview(userId: string, filters: ChartFilters): Promise<ChartOverview> {
  return apiAction("aggregates.getChartOverview", { filters }, { userId });
}
