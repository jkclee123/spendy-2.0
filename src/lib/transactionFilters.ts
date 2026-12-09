import type { TransactionFiltersState } from "@/components/transactions/TransactionFilters";

export function filterAmount(value: string | null): number | undefined {
  if (!value || !/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return undefined;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : undefined;
}

export function filterDate(value: string, endOfDay = false): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1) return undefined;
  const date = new Date(0);
  date.setHours(0, 0, 0, 0);
  date.setFullYear(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return undefined;
  }
  if (endOfDay) date.setHours(23, 59, 59, 999);
  return date.getTime();
}

export function readTransactionFilters(params: URLSearchParams): TransactionFiltersState {
  const type = params.get("type");
  const category = params.get("category");
  const minAmount = params.get("minAmount") ?? "";
  const maxAmount = params.get("maxAmount") ?? "";
  const fromDate = params.get("fromDate") ?? "";
  const toDate = params.get("toDate") ?? "";
  return {
    type: type === "expense" || type === "income" ? type : "all",
    name: params.get("name")?.trim() ?? "",
    category:
      category && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(category)
        ? category
        : undefined,
    minAmount: filterAmount(minAmount) === undefined ? "" : minAmount,
    maxAmount: filterAmount(maxAmount) === undefined ? "" : maxAmount,
    fromDate: filterDate(fromDate) === undefined ? "" : fromDate,
    toDate: filterDate(toDate) === undefined ? "" : toDate,
  };
}
