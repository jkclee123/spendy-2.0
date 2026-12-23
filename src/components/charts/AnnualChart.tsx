import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { useLanguage } from "@/hooks/useLanguage";
import { useUserCategories } from "@/hooks/useUserCategories";
import { formatCurrency } from "@/lib/currency";
import type { AnnualCategoryTotal, ChartOverview } from "@/lib/services/aggregates";
import AnnualPlot from "./AnnualPlot";

function exclusionKey(categoryId: string | null) {
  return `expense:${categoryId ?? ""}`;
}

function readExclusions(storageKey: string) {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (Array.isArray(stored)) {
      return new Set(
        stored.filter(
          (value): value is string => typeof value === "string" && value.startsWith("expense:")
        )
      );
    }
  } catch {
    // Chart settings are optional when storage is unavailable.
  }
  return new Set<string>();
}

function byYear(
  annual: AnnualCategoryTotal[],
  current: ChartOverview["current"],
  earliest: ChartOverview["earliest"],
  excluded: ReadonlySet<string>
) {
  const totals = new Map<number, { expense: number; includedExpense: number; income: number }>();
  let firstYear = current.year;
  for (const { category_id, type, year, total } of annual) {
    firstYear = Math.min(firstYear, year);
    const yearTotals = totals.get(year) ?? { expense: 0, includedExpense: 0, income: 0 };
    yearTotals[type] += total;
    if (type === "expense" && !excluded.has(exclusionKey(category_id))) {
      yearTotals.includedExpense += total;
    }
    totals.set(year, yearTotals);
  }

  return Array.from({ length: current.year - firstYear + 1 }, (_, index) => {
    const year = firstYear + index;
    const { expense, includedExpense, income } = totals.get(year) ?? {
      expense: 0,
      includedExpense: 0,
      income: 0,
    };
    // Count calendar months inclusively, even with no spending or filtered categories.
    const startMonth = year === earliest?.year ? earliest.month : 0;
    const endMonth = year === current.year ? current.month : 11;
    const months = endMonth - startMonth + 1;
    return {
      year,
      averageExpense: includedExpense / months,
      unfilteredAverageExpense: expense / months,
      netIncome: income - expense,
    };
  });
}

function AnnualLoading() {
  return (
    <div className="flex h-[260px] items-center justify-center">
      <LoadingSpinner size="lg" />
    </div>
  );
}

export function AnnualChart({ userId, overview }: { userId: string; overview?: ChartOverview }) {
  const { t } = useTranslation("charts");
  if (!overview) return <AnnualLoading />;
  if (!overview.annual) return <p role="alert">{t("loadError")}</p>;
  if (!overview.annual.length) {
    return (
      <p className="py-12 text-center text-sm text-gray-600 dark:text-gray-300">
        {t("annual.empty")}
      </p>
    );
  }

  return (
    <AnnualHistory
      key={userId}
      userId={userId}
      annual={overview.annual}
      current={overview.current}
      earliest={overview.earliest}
    />
  );
}

function AnnualHistory({
  userId,
  annual,
  current,
  earliest,
}: {
  userId: string;
  annual: AnnualCategoryTotal[];
  current: ChartOverview["current"];
  earliest: ChartOverview["earliest"];
}) {
  const { t } = useTranslation("charts");
  const { lang } = useLanguage();
  const { categories, isLoading } = useUserCategories(userId);
  const storageKey = `spendy:annual-chart:exclusions:${userId}`;
  const [excluded, setExcluded] = useState(() => readExclusions(storageKey));
  const [selectedYear, setSelectedYear] = useState<number>();
  const data = useMemo(
    () => byYear(annual, current, earliest, excluded),
    [annual, current, earliest, excluded]
  );
  const latest = data[data.length - 1]!;
  const selected = data.find((row) => row.year === selectedYear) ?? latest;

  const categoryIds = useMemo(() => {
    const ids = new Set<string | null>();
    for (const category of categories) {
      if (category.type === "expense" && category.is_active) ids.add(category.id);
    }
    for (const row of annual) {
      if (row.type === "expense") ids.add(row.category_id);
    }
    return [...ids];
  }, [annual, categories]);
  const categoryById = useMemo(
    () => new Map(categories.map((category) => [category.id, category])),
    [categories]
  );

  const [open, setOpen] = useState(false);
  const panelId = useId();
  const dropdown = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function closeOnOutsidePointer(event: PointerEvent) {
      if (!(event.target instanceof Node) || !dropdown.current?.contains(event.target)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [open]);

  function saveExclusions(next: Set<string>) {
    setExcluded(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify([...next]));
    } catch {
      // Keep the active filters even when storage is unavailable.
    }
  }

  const expenseLabel = t("annual.averageExpense");
  const netLabel = t("annual.netIncome");

  return (
    <div className="space-y-4">
      <div
        ref={dropdown}
        className="relative"
        onBlur={(event) => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
            setOpen(false);
          }
        }}
        onKeyDown={(event) => {
          if (open && event.key === "Escape") {
            event.stopPropagation();
            setOpen(false);
            toggle.current?.focus();
          }
        }}
      >
        <button
          ref={toggle}
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen(!open)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-gray-400 bg-white px-3 py-2 text-sm font-medium hover:border-black dark:border-gray-500 dark:bg-gray-800 dark:hover:border-gray-400"
        >
          {t("annual.excludeCategories", { count: excluded.size })}
          <ChevronDown aria-hidden="true" className="h-4 w-4" />
        </button>
        <div
          id={panelId}
          hidden={!open}
          data-no-page-swipe
          className="absolute left-0 top-full z-20 mt-1 max-h-72 w-72 max-w-full space-y-3 overflow-y-auto overscroll-contain rounded-lg border border-gray-300 bg-white p-3 shadow-lg dark:border-gray-600 dark:bg-gray-800"
        >
          <button
            type="button"
            aria-disabled={excluded.size === 0}
            onClick={() => {
              if (excluded.size > 0) saveExclusions(new Set());
            }}
            className="min-h-8 text-sm underline aria-disabled:opacity-50"
          >
            {t("annual.clearExclusions")}
          </button>
          {isLoading && <LoadingSpinner size="sm" />}
          {!isLoading && (
            <fieldset className="min-w-0">
              <legend className="text-sm font-semibold">{t("annual.expenseCategories")}</legend>
              {categoryIds.map((categoryId) => {
                const key = exclusionKey(categoryId);
                const category = categoryId === null ? undefined : categoryById.get(categoryId);
                const name =
                  lang === "zh-HK"
                    ? category?.zh_name || category?.en_name
                    : category?.en_name || category?.zh_name;
                return (
                  <label
                    key={key}
                    className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"
                  >
                    {category?.emoji && <span aria-hidden="true">{category.emoji}</span>}
                    <span className="min-w-0 flex-1 break-words">
                      {name || t(categoryId === null ? "uncategorized" : "unnamed")}
                    </span>
                    <input
                      type="checkbox"
                      checked={excluded.has(key)}
                      className="h-4 w-4 shrink-0"
                      onChange={(event) => {
                        const next = new Set(excluded);
                        if (event.target.checked) next.add(key);
                        else next.delete(key);
                        saveExclusions(next);
                      }}
                    />
                  </label>
                );
              })}
            </fieldset>
          )}
        </div>
      </div>
      <AnnualPlot
        data={data}
        selectedYear={selected.year}
        onSelect={setSelectedYear}
        expenseLabel={expenseLabel}
        netLabel={netLabel}
      />
      <ul className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm">
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-red-500" />
          {expenseLabel}
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-purple-500" />
          {netLabel}
        </li>
      </ul>
      <section
        aria-label={t("annual.selectedYear")}
        aria-live="polite"
        className="space-y-2 rounded-lg bg-gray-50 p-3 dark:bg-gray-900/50"
      >
        <h4 className="font-semibold">
          {selected.year === current.year
            ? t("annual.yearToDate", { year: selected.year })
            : selected.year}
        </h4>
        <dl className="grid grid-cols-2 gap-2 text-sm tabular-nums">
          <div>
            <dt>{expenseLabel}</dt>
            <dd className="font-semibold text-red-700 dark:text-red-400">
              {formatCurrency(selected.averageExpense)}
            </dd>
          </div>
          <div>
            <dt>{netLabel}</dt>
            <dd className="font-semibold text-purple-700 dark:text-purple-400">
              {formatCurrency(selected.netIncome)}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
