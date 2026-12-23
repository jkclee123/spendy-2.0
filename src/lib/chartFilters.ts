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
  return { ratio: ratioSelection(params) };
}

export type ChartFilters = ReturnType<typeof chartFilters>;
