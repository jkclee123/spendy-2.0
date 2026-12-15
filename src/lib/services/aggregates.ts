import type { ChartFilters } from "@/lib/chartFilters";
import { supabase } from "@/lib/supabase";
import type { CategoryAggregation, MonthlyIncomeExpenseData, NameAggregation } from "@/types";

export async function getMonthlyIncomeExpenseTrend(
  userId: string,
  year: number,
  categoryId?: string | null
): Promise<MonthlyIncomeExpenseData[]> {
  const { data, error } = await supabase.rpc("get_monthly_income_expense_trend", {
    p_user_id: userId,
    p_year: year,
    p_category_id: categoryId ?? null,
  });

  if (error) throw error;
  return (data ?? []) as MonthlyIncomeExpenseData[];
}

export async function getIncomeTotal(
  userId: string,
  startYear: number,
  startMonth: number,
  endYear: number,
  endMonth: number
): Promise<number> {
  const { data, error } = await supabase.rpc("get_income_total", {
    p_user_id: userId,
    p_start_year: startYear,
    p_start_month: startMonth,
    p_end_year: endYear,
    p_end_month: endMonth,
  });
  if (error) throw error;
  return Number(data ?? 0);
}

export async function getExpensesByCategory(
  userId: string,
  startYear: number,
  startMonth: number,
  endYear: number,
  endMonth: number
): Promise<CategoryAggregation[]> {
  const { data, error } = await supabase.rpc("get_expenses_by_category", {
    p_user_id: userId,
    p_start_year: startYear,
    p_start_month: startMonth,
    p_end_year: endYear,
    p_end_month: endMonth,
  });

  if (error) throw error;
  return (data ?? []) as CategoryAggregation[];
}

export async function getIncomeByCategory(
  userId: string,
  startYear: number,
  startMonth: number,
  endYear: number,
  endMonth: number
): Promise<CategoryAggregation[]> {
  const { data, error } = await supabase.rpc("get_income_by_category", {
    p_user_id: userId,
    p_start_year: startYear,
    p_start_month: startMonth,
    p_end_year: endYear,
    p_end_month: endMonth,
  });

  if (error) throw error;
  return (data ?? []) as CategoryAggregation[];
}

export async function getIncomeByName(
  userId: string,
  startYear: number,
  startMonth: number,
  endYear: number,
  endMonth: number
): Promise<NameAggregation[]> {
  const { data, error } = await supabase.rpc("get_income_by_name", {
    p_user_id: userId,
    p_start_year: startYear,
    p_start_month: startMonth,
    p_end_year: endYear,
    p_end_month: endMonth,
  });

  if (error) throw error;
  // numeric columns can come back as strings; normalise before any arithmetic
  return (
    (data ?? []) as Array<{ name: string | null; total: number | string; count: number }>
  ).map((row) => ({ name: row.name, total: Number(row.total), count: row.count }));
}

type Period = { year: number; month: number };

export interface ChartOverview {
  current: Period;
  earliest: Period | null;
  earliestTransactionDate: number | null;
  years: number[];
  expenses: CategoryAggregation[];
  income: CategoryAggregation[];
  trend: MonthlyIncomeExpenseData[];
  comparison: MonthlyIncomeExpenseData[];
}

export async function getChartOverview(
  userId: string,
  filters: ChartFilters
): Promise<ChartOverview> {
  const { ratio, year, comparisonYear, category } = filters;
  const { data, error } = await supabase.rpc("get_chart_overview", {
    p_user_id: userId,
    p_ratio_year: ratio && ratio.kind !== "all" ? ratio.year : null,
    p_ratio_month: ratio?.kind === "month" ? ratio.month + 1 : null,
    p_all_time: ratio?.kind === "all",
    p_trend_year: year,
    p_comparison_year: comparisonYear,
    p_category_id: category,
  });
  if (error) throw error;
  const result = data as ChartOverview;
  const toPeriod = ({ year, month }: Period) => ({ year, month: month - 1 });
  return {
    ...result,
    current: toPeriod(result.current),
    earliest: result.earliest && toPeriod(result.earliest),
  };
}
