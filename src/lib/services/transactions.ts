import { apiAction } from "@/lib/api";
import { clearChartCache } from "@/lib/chartCache";
import type { TransactionWithCategory } from "@/types";

interface ListPaginatedParams {
  userId: string;
  type?: "expense" | "income";
  nameSearch?: string;
  categoryId?: string;
  startDate?: number;
  endDate?: number;
  minAmount?: number;
  maxAmount?: number;
  limit?: number;
  cursor?: TransactionCursor | null;
  signal?: AbortSignal;
}

export interface TransactionCursor {
  createdAt: number;
  id: string;
}

interface PaginatedResult {
  data: TransactionWithCategory[];
  hasMore: boolean;
  nextCursor: TransactionCursor | null;
}

interface TransactionInput {
  userId: string;
  amount: number;
  name: string;
  categoryId?: string;
  type: "expense" | "income";
  createdAt: number;
  timezoneOffset: number;
}

export async function createTransaction({ userId, ...params }: TransactionInput): Promise<string> {
  const id = await apiAction<string>("transactions.createTransaction", params, { userId });
  clearChartCache(userId);
  return id;
}

export async function updateTransaction({
  userId,
  ...params
}: TransactionInput & { id: string }): Promise<void> {
  await apiAction("transactions.updateTransaction", params, { userId });
  clearChartCache(userId);
}

export async function deleteTransaction({
  id,
  userId,
  timezoneOffset = -new Date().getTimezoneOffset(),
}: {
  id: string;
  userId: string;
  timezoneOffset?: number;
}): Promise<void> {
  await apiAction("transactions.deleteTransaction", { id, timezoneOffset }, { userId });
  clearChartCache(userId);
}

export function getTransactionById(id: string): Promise<TransactionWithCategory | null> {
  return apiAction("transactions.getTransactionById", { id });
}

export function listTransactionsPaginated({
  userId,
  signal,
  ...params
}: ListPaginatedParams): Promise<PaginatedResult> {
  return apiAction("transactions.listTransactionsPaginated", params, { userId, signal });
}
