import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { readChartCache, refreshChartCache } from "@/lib/chartCache";
import { chartFilters, type ChartFilters } from "@/lib/chartFilters";
import { getChartOverview, type ChartOverview } from "@/lib/services/aggregates";

export function useChartQuery<T>(userId: string, key: string | null, load: () => Promise<T>) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    userId: string;
    key: string;
    data?: T;
    error?: boolean;
  }>();
  useEffect(() => {
    if (!key) return;
    let active = true;
    refreshChartCache(userId, key, load).then(
      (data) => {
        if (active) setResult({ userId, key, data });
      },
      () => {
        if (active) setResult({ userId, key, error: true });
      }
    );
    return () => {
      active = false;
    };
  }, [userId, key, load, attempt]);
  const current = result?.userId === userId && result.key === key ? result : undefined;
  return {
    data: current?.data ?? (key ? readChartCache<T>(userId, key) : undefined),
    failed: current?.error ?? false,
    retry: () => {
      setResult(undefined);
      setAttempt((n) => n + 1);
    },
  };
}

export type InitialCharts = ChartOverview & { filters: ChartFilters };

export function useChartOverview(userId: string) {
  const [params] = useSearchParams();
  // Only the first selection belongs to the overview. Later changes fetch just
  // the affected card and leave its sibling mounted.
  const [filters] = useState(() => chartFilters(params));
  const load = useCallback(
    async (): Promise<InitialCharts> => ({
      ...(await getChartOverview(userId, filters)),
      filters,
    }),
    [userId, filters]
  );
  return useChartQuery(userId, "overview:" + JSON.stringify(filters), load);
}
