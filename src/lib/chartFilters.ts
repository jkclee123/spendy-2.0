export type Selection =
  { kind: "all" } | { kind: "year"; year: number } | { kind: "month"; year: number; month: number };

function validYear(value: string | null) {
  const year = Number(value);
  return Number.isInteger(year) && year > 0 && year <= 9999 ? year : null;
}

// Months are zero-based within the UI. A missing period uses the account clock.
export function ratioSelection(params: URLSearchParams): Selection | null {
  if (params.get("catAllTime") === "1") return { kind: "all" };
  const year = validYear(params.get("catYear"));
  if (year) return { kind: "year", year };
  const [y, m] = (params.get("catMonth") ?? "").split("-");
  const monthYear = validYear(y);
  const month = Number(m);
  return monthYear && Number.isInteger(month) && month >= 1 && month <= 12
    ? { kind: "month", year: monthYear, month: month - 1 }
    : null;
}

export function chartFilters(params: URLSearchParams) {
  const category = params.get("trendCat");
  return {
    ratio: ratioSelection(params),
    year: validYear(params.get("trendYear")),
    comparisonYear: validYear(params.get("trendYear2")),
    category:
      category && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(category) ? category : null,
  };
}

export type ChartFilters = ReturnType<typeof chartFilters>;
