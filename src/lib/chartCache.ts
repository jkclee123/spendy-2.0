// Keep financial data in memory only. Detaching the map also prevents late
// responses from restoring cached data after a write or sign-out.
type Entry = { data?: unknown; pending?: Promise<unknown>; updated: number };
const accounts = new Map<string, Map<string, Entry>>();
const maxAge = 5 * 60_000;
const maxEntries = 32;

export function clearChartCache(userId?: string) {
  if (userId) accounts.delete(userId);
  else accounts.clear();
}

export function readChartCache<T>(userId: string, key: string) {
  const entry = accounts.get(userId)?.get(key);
  if (entry && Date.now() - entry.updated < maxAge) return entry.data as T | undefined;
}

export function refreshChartCache<T>(userId: string, key: string, load: () => Promise<T>) {
  const cache = accounts.get(userId) ?? new Map<string, Entry>();
  accounts.set(userId, cache);
  const entry = cache.get(key) ?? { updated: 0 };
  if (entry.pending) return entry.pending as Promise<T>;
  cache.delete(key);
  cache.set(key, entry);
  if (cache.size > maxEntries) cache.delete(cache.keys().next().value!);
  const pending = load()
    .then((data) => {
      entry.data = data;
      entry.updated = Date.now();
      return data;
    })
    .finally(() => {
      entry.pending = undefined;
    });
  entry.pending = pending;
  return pending;
}
