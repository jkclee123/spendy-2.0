import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { usePagePreview } from "@/components/layout/PagePreviewContext";
import { useToast } from "@/components/ui/Toast";
import { useDataRefresh } from "@/lib/DataEvents";
import { readChartCache, refreshChartCache } from "@/lib/chartCache";
import { chartFilters, type ChartFilters } from "@/lib/chartFilters";
import { getChartOverview, type ChartOverview } from "@/lib/services/aggregates";

export function useChartQuery<T>(userId: string, key: string | null, load: () => Promise<T>) {
  const preview = usePagePreview();
  const [attempt, setAttempt] = useState(0);
  const refreshOnEvent = useCallback(() => {
    if (!preview) setAttempt((n) => n + 1);
  }, [preview]);
  useDataRefresh(refreshOnEvent);
  const [result, setResult] = useState<{
    userId: string;
    key: string;
    data?: T;
    error?: boolean;
  }>();
  useEffect(() => {
    if (!key || preview) return;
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
  }, [userId, key, load, attempt, preview]);
  const current = result?.userId === userId && result.key === key ? result : undefined;
  const failed = current?.error ?? false;
  const { t } = useTranslation("charts");
  const { showToast } = useToast();
  const showLoadError = useEffectEvent(() => showToast(t("loadError"), "error"));
  useEffect(() => {
    if (failed && !preview) showLoadError();
  }, [failed, preview]);

  return {
    data: current?.data ?? (key ? readChartCache<T>(userId, key) : undefined),
    failed,
  };
}

export type InitialCharts = ChartOverview & { filters: ChartFilters };

export function useChartOverview(userId: string) {
  const [params] = useSearchParams();
  const preview = usePagePreview();
  // Back can activate a preview with different search params. Capture the first
  // active selection only. Later changes fetch just the affected card.
  const [initial, setInitial] = useState(() => (preview ? undefined : chartFilters(params)));
  const filters = initial ?? chartFilters(params);
  if (!preview && !initial) setInitial(filters);
  const load = useCallback(
    async (): Promise<InitialCharts> => ({
      ...(await getChartOverview(userId, filters)),
      filters,
    }),
    [userId, filters]
  );
  return useChartQuery(userId, "overview:" + JSON.stringify(filters), load);
}
