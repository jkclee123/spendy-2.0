import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UserCategory } from "@/types";
import * as categoryService from "@/lib/services/categories";
import { readCatCache, writeCatCache } from "@/lib/catCache";
import { useDataRefresh } from "@/lib/DataEvents";
import { usePagePreview } from "@/components/layout/PagePreviewContext";

interface UseUserCategoriesResult {
  categories: UserCategory[];
  activeCategories: UserCategory[];
  isLoading: boolean;
  refresh: () => Promise<void>;
}

export function useUserCategories(userId: string | undefined): UseUserCategoriesResult {
  const preview = usePagePreview();
  const [categories, setCategories] = useState<UserCategory[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const request = useRef<AbortController | undefined>(undefined);

  const refresh = useCallback(async () => {
    if (!userId) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const fresh = await categoryService.listByUser(userId, controller.signal);
      if (controller.signal.aborted) return;
      setCategories(fresh);
      writeCatCache(userId, fresh);
    } catch {
      // Keep cached data available during reconnection.
    } finally {
      if (!controller.signal.aborted) setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setCategories([]);
      setIsLoading(false);
      return;
    }
    const cached = readCatCache(userId);
    if (cached) {
      setCategories(cached);
      setIsLoading(false);
    } else {
      setCategories([]);
      setIsLoading(true);
    }
    if (!preview) void refresh();
    return () => request.current?.abort();
  }, [userId, refresh, preview]);

  const refreshOnEvent = useCallback(() => {
    if (!preview) void refresh();
  }, [preview, refresh]);
  useDataRefresh(refreshOnEvent);

  const activeCategories = useMemo(() => categories.filter((c) => c.is_active), [categories]);

  return { categories, activeCategories, isLoading, refresh };
}
