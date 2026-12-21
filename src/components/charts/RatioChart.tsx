import { useMemo, useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import * as aggregatesService from "@/lib/services/aggregates";
import { RATIO_CHART_COLORS } from "@/lib/ratioPalette";
import { useLanguage } from "@/hooks/useLanguage";
import { ratioSelection, type Selection } from "@/lib/chartFilters";
import { useChartQuery, type InitialCharts } from "@/hooks/useChartData";
import { formatCurrency } from "@/lib/currency";

/** Inclusive month range; months are 1-indexed to match the RPC contract. */
export interface PeriodRange {
  startYear: number;
  startMonth: number;
  endYear: number;
  endMonth: number;
}

/** `YYYY-MM-DD` bounds for /transactions links. `null` means "no date filter". */
export interface DateFilter {
  fromDate: string;
  toDate: string;
}

/** A single row of the ratio list. */
export interface RatioItem {
  key: string;
  label: string;
  emoji?: string | null;
  total: number;
  /** Category id or transaction name used to build the row link. */
  filterValue: string | null;
}

interface PeriodOption {
  value: string;
  label: string;
  selection: Selection;
}

interface RatioChartProps {
  userId: string;
  overview?: InitialCharts;
  className?: string;
}

function encodeSelection(selection: Selection): string {
  if (selection.kind === "all") return "all-time";
  if (selection.kind === "year") return `y-${selection.year}`;
  return `m-${selection.year}-${selection.month}`;
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

function formatDate(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Horizontal bar breakdown of a total over a selectable period.
 *
 * The period dropdown offers "All Time", every month since the user's first
 * transaction, and a whole-year option after the last month of each year.
 * Arrows step within the selected granularity (month -> month, year -> year)
 * and are disabled on "All Time".
 */
export function RatioChart({ userId, overview, className = "" }: RatioChartProps) {
  const { t } = useTranslation("charts");
  const { lang } = useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();

  const monthParam = "catMonth";
  const yearParam = "catYear";
  const allTimeParam = "catAllTime";

  const currentYearMonth = overview?.current;
  const earliestYearMonth = overview?.earliest;
  const selection = useMemo(
    () =>
      ratioSelection(searchParams) ??
      (currentYearMonth && { kind: "month" as const, ...currentYearMonth }),
    [searchParams, currentYearMonth]
  );
  const initialSelection =
    overview?.filters.ratio ??
    (currentYearMonth && { kind: "month" as const, ...currentYearMonth });
  const useOverview =
    selection &&
    initialSelection &&
    encodeSelection(selection) === encodeSelection(initialSelection);

  const updateParams = useCallback(
    (updates: Record<string, string | null>) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(updates)) {
          if (v == null) next.delete(k);
          else next.set(k, v);
        }
        return next;
      });
    },
    [setSearchParams]
  );

  const selectPeriod = useCallback(
    (next: Selection) => {
      if (next.kind === "all") {
        updateParams({ [allTimeParam]: "1", [yearParam]: null, [monthParam]: null });
      } else if (next.kind === "year") {
        updateParams({ [yearParam]: String(next.year), [allTimeParam]: null, [monthParam]: null });
      } else {
        updateParams({
          [monthParam]: `${next.year}-${String(next.month + 1).padStart(2, "0")}`,
          [allTimeParam]: null,
          [yearParam]: null,
        });
      }
    },
    [updateParams, allTimeParam, yearParam, monthParam]
  );

  /** Months from the user's first aggregate up to the current month, oldest first. */
  const availableMonths = useMemo(() => {
    if (earliestYearMonth == null || !currentYearMonth) return [];
    const months: Array<{ year: number; month: number }> = [];
    const current = new Date(currentYearMonth.year, currentYearMonth.month, 1);
    for (
      const date = new Date(earliestYearMonth.year, earliestYearMonth.month, 1);
      date <= current;
      date.setMonth(date.getMonth() + 1)
    ) {
      months.push({ year: date.getFullYear(), month: date.getMonth() });
    }
    return months;
  }, [earliestYearMonth, currentYearMonth]);

  const availableYears = useMemo(
    () => [...new Set(availableMonths.map((m) => m.year))],
    [availableMonths]
  );

  /** "All Time", then each year's months followed by that whole year. */
  const periodOptions = useMemo<PeriodOption[]>(() => {
    if (availableMonths.length === 0) return [];
    const options: PeriodOption[] = [
      { value: "all-time", label: t("allTime"), selection: { kind: "all" } },
    ];
    for (const year of availableYears) {
      for (const m of availableMonths.filter((month) => month.year === year)) {
        const monthSelection: Selection = { kind: "month", year, month: m.month };
        options.push({
          value: encodeSelection(monthSelection),
          label: `${String(m.month + 1).padStart(2, "0")}/${year}`,
          selection: monthSelection,
        });
      }
      const yearSelection: Selection = { kind: "year", year };
      options.push({
        value: encodeSelection(yearSelection),
        label: String(year),
        selection: yearSelection,
      });
    }
    return options;
  }, [availableMonths, availableYears, t]);

  const canGoPrevious = useMemo(() => {
    if (!selection || availableMonths.length === 0) return false;
    if (selection.kind === "all") return false;
    if (selection.kind === "year") return selection.year > availableYears[0];
    const first = availableMonths[0];
    return (
      selection.year > first.year ||
      (selection.year === first.year && selection.month > first.month)
    );
  }, [selection, availableMonths, availableYears]);

  const canGoNext = useMemo(() => {
    if (!selection || availableMonths.length === 0) return false;
    if (selection.kind === "all") return false;
    if (selection.kind === "year") {
      return selection.year < availableYears[availableYears.length - 1];
    }
    const last = availableMonths[availableMonths.length - 1];
    return (
      selection.year < last.year || (selection.year === last.year && selection.month < last.month)
    );
  }, [selection, availableMonths, availableYears]);

  const step = useCallback(
    (direction: -1 | 1) => {
      if (!selection || selection.kind === "all") return;
      if (selection.kind === "year") {
        selectPeriod({ kind: "year", year: selection.year + direction });
        return;
      }
      const absolute = selection.year * 12 + selection.month + direction;
      selectPeriod({ kind: "month", year: Math.floor(absolute / 12), month: absolute % 12 });
    },
    [selection, selectPeriod]
  );

  const goToPrevious = useCallback(() => {
    if (canGoPrevious) step(-1);
  }, [canGoPrevious, step]);

  const goToNext = useCallback(() => {
    if (canGoNext) step(1);
  }, [canGoNext, step]);

  const handleSelectChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const option = periodOptions.find((o) => o.value === e.target.value);
      if (option) selectPeriod(option.selection);
    },
    [periodOptions, selectPeriod]
  );

  const range = useMemo<PeriodRange | null>(() => {
    if (!selection || !currentYearMonth) return null;
    if (selection.kind === "all") {
      const start = earliestYearMonth ?? { year: currentYearMonth.year, month: 0 };
      return {
        startYear: start.year,
        startMonth: start.month + 1,
        endYear: currentYearMonth.year,
        endMonth: currentYearMonth.month + 1,
      };
    }
    if (selection.kind === "year") {
      return { startYear: selection.year, startMonth: 1, endYear: selection.year, endMonth: 12 };
    }
    return {
      startYear: selection.year,
      startMonth: selection.month + 1,
      endYear: selection.year,
      endMonth: selection.month + 1,
    };
  }, [selection, currentYearMonth, earliestYearMonth]);

  const { startYear, startMonth, endYear, endMonth } = range ?? {};
  const load = useCallback(async () => {
    if (!startYear || !startMonth || !endYear || !endMonth) throw new Error("Missing chart range");
    const args = [userId, startYear, startMonth, endYear, endMonth] as const;
    return Promise.all([
      aggregatesService.getExpensesByCategory(...args),
      aggregatesService.getIncomeByCategory(...args),
    ]);
  }, [userId, startYear, startMonth, endYear, endMonth]);
  const query = useChartQuery(
    userId,
    range && !useOverview ? "ratio:" + JSON.stringify(range) : null,
    load
  );
  const items = useOverview && overview ? [overview.expenses, overview.income] : query.data;

  const dateFilter = useMemo<DateFilter | null>(() => {
    if (!selection || selection.kind === "all") return null;
    if (selection.kind === "year") {
      return {
        fromDate: formatDate(selection.year, 0, 1),
        toDate: formatDate(selection.year, 11, 31),
      };
    }
    const { year, month } = selection;
    return {
      fromDate: formatDate(year, month, 1),
      toDate: formatDate(year, month, lastDayOfMonth(year, month)),
    };
  }, [selection]);

  const isLoading = !items && !query.failed;

  const periodLabel = useMemo(() => {
    if (!selection) return "";
    if (selection.kind === "all") return t("allTime");
    if (selection.kind === "year") return String(selection.year);
    return `${String(selection.month + 1).padStart(2, "0")}/${selection.year}`;
  }, [selection, t]);

  const sections = (items ?? []).map((categories, sectionIndex) => {
    const type = sectionIndex === 0 ? "expense" : "income";
    const totalLabel = t(type === "expense" ? "totalExpenses" : "totalIncome");
    const palette =
      sectionIndex === 0
        ? RATIO_CHART_COLORS
        : [...RATIO_CHART_COLORS.slice(6), ...RATIO_CHART_COLORS.slice(0, 6)];
    const rows = [...categories]
      .sort((a, b) => b.total - a.total)
      .map((item, index) => ({
        key: item.category_id ?? "uncategorized",
        label:
          (lang === "zh-HK" ? item.zh_name || item.en_name : item.en_name || item.zh_name) ||
          t("uncategorized"),
        emoji: item.emoji,
        total: Number(item.total),
        filterValue: item.category_id,
        fill: palette[index % palette.length],
      }));
    const totalAmount = rows.reduce((sum, item) => sum + item.total, 0);
    const params = new URLSearchParams({ type });
    if (dateFilter) {
      params.set("fromDate", dateFilter.fromDate);
      params.set("toDate", dateFilter.toDate);
    }
    const totalUrl = `/transactions?${params.toString()}`;
    const itemHref = (item: RatioItem) => {
      if (!item.filterValue) return null;
      const rowParams = new URLSearchParams(params);
      // Expense category links retain their existing URL shape.
      if (type === "expense") rowParams.delete("type");
      rowParams.set("category", item.filterValue);
      return `/transactions?${rowParams.toString()}`;
    };
    const totalBlock = (
      <div className="text-center">
        <p className="text-sm text-gray-500 dark:text-gray-400">{totalLabel}</p>
        <p className="text-2xl font-bold">{formatCurrency(totalAmount)}</p>
      </div>
    );

    return (
      <div key={type} className={sectionIndex === 0 ? "text-red-400" : "text-green-400 mt-5"}>
        <div className="mb-5 flex items-start justify-center gap-8">
          <Link to={totalUrl} className="hover:opacity-70 transition-opacity">
            {totalBlock}
          </Link>
        </div>
        {rows.length === 0 && (
          <div className="flex h-64 flex-col items-center justify-center">
            <p className="text-lg font-medium text-gray-900 dark:text-gray-200">
              {t("noDataForPeriod", { period: periodLabel })}
            </p>
          </div>
        )}
        <div data-no-page-swipe className="flex flex-col gap-2">
          {rows.map((item, index) => {
            const widthPct = rows[0].total > 0 ? (item.total / rows[0].total) * 100 : 0;
            const sharePct = totalAmount > 0 ? (item.total / totalAmount) * 100 : 0;
            const href = itemHref(item);
            const rowContent = (
              <>
                <span className="flex items-center gap-1 shrink-0">
                  <span className="text-xl w-8 text-center">{item.emoji || "?"}</span>
                  <span className="text-sm text-gray-700 dark:text-gray-300 truncate hidden lg:block w-12">
                    {item.label}
                  </span>
                </span>
                <div className="flex-1 h-1 rounded bg-gray-100 dark:bg-gray-700 overflow-hidden">
                  <div
                    className="h-full rounded origin-left"
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: item.fill,
                      animation: `barGrow 0.2s ease-out ${Math.min(index, 5) * 20}ms both`,
                    }}
                  />
                </div>
                <span className="text-sm font-medium text-gray-500 dark:text-gray-400 w-20 text-right shrink-0 tabular-nums">
                  {formatCurrency(item.total)}
                </span>
                <span className="text-sm text-gray-700 dark:text-gray-300 w-12 text-right shrink-0 tabular-nums">
                  {sharePct.toFixed(1)}%
                </span>
              </>
            );
            return href ? (
              <Link
                key={item.key}
                to={href}
                className="flex items-center gap-2 hover:opacity-70 transition-opacity"
              >
                {rowContent}
              </Link>
            ) : (
              <div key={item.key} className="flex items-center gap-2">
                {rowContent}
              </div>
            );
          })}
        </div>
      </div>
    );
  });

  return (
    <div className={`w-full ${className}`}>
      {/* Period Navigation Controls */}
      <div className="mb-4 flex items-center justify-center gap-2">
        <button
          type="button"
          onClick={goToPrevious}
          disabled={!canGoPrevious}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-gray-400 dark:border-gray-500 bg-white text-gray-700 transition-colors hover:border-black dark:hover:border-gray-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-20 disabled:hover:bg-white dark:bg-gray-800 dark:text-gray-300 dark:disabled:hover:bg-gray-900"
          aria-label={t("monthNavigation.previousMonth")}
          aria-disabled={!canGoPrevious}
        >
          <ChevronLeft className="h-5 w-5" />
        </button>

        <select
          value={selection ? encodeSelection(selection) : ""}
          onChange={handleSelectChange}
          className="min-h-[44px] appearance-none rounded-lg border border-gray-400 dark:border-gray-500 bg-white px-4 py-2 text-center text-sm font-medium text-gray-900 transition-colors hover:border-black dark:hover:border-gray-400 focus:outline-none dark:bg-gray-800 dark:text-gray-200"
          aria-label={t("monthNavigation.selectMonth")}
        >
          {periodOptions.length === 0 && <option value="all-time">{t("allTime")}</option>}
          {periodOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={goToNext}
          disabled={!canGoNext}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-gray-400 dark:border-gray-500 bg-white text-gray-700 transition-colors hover:border-black dark:hover:border-gray-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-20 disabled:hover:bg-white dark:bg-gray-800 dark:text-gray-300 dark:disabled:hover:bg-gray-900"
          aria-label={t("monthNavigation.nextMonth")}
          aria-disabled={!canGoNext}
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>

      {/* Loading State */}
      {isLoading && (
        <div className="flex h-64 items-center justify-center">
          <LoadingSpinner size="lg" />
        </div>
      )}

      {query.failed && (
        <button type="button" onClick={query.retry}>
          {t("loadError")} {t("common:retry")}
        </button>
      )}
      {items && (
        <>
          {sections}
          <div className="mt-5 text-center">
            <p className="text-sm text-gray-500 dark:text-gray-400">{t("netIncome")}</p>
            <p className="text-2xl font-bold text-purple-400">
              {formatCurrency(
                (items ?? []).reduce(
                  (net, categories, index) =>
                    net +
                    categories.reduce((sum, item) => sum + Number(item.total), 0) *
                      (index === 0 ? -1 : 1),
                  0
                )
              )}
            </p>
          </div>
          <style>{`
            @keyframes barGrow {
              from { transform: scaleX(0); opacity: 0; }
              to { transform: scaleX(1); opacity: 1; }
            }
          `}</style>
        </>
      )}
    </div>
  );
}
