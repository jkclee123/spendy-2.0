import type { TransactionWithCategory } from "@/types";

function getTransactionCacheKey(userId: string): string {
  return `spendy:txn-cache:${userId}`;
}

export function readTransactionCache(
  userId: string
): { data: TransactionWithCategory[]; hasMore: boolean } | null {
  try {
    const raw = localStorage.getItem(getTransactionCacheKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.data)) return null;
    return { data: parsed.data, hasMore: parsed.hasMore };
  } catch {
    return null;
  }
}

export function writeTransactionCache(
  userId: string,
  data: TransactionWithCategory[],
  hasMore: boolean
): void {
  try {
    localStorage.setItem(
      getTransactionCacheKey(userId),
      JSON.stringify({ data, hasMore, timestamp: Date.now() })
    );
  } catch {
    // localStorage full — degrade silently
  }
}

export function clearTransactionCache(userId: string): void {
  try {
    localStorage.removeItem(getTransactionCacheKey(userId));
  } catch {
    // ignore
  }
}
