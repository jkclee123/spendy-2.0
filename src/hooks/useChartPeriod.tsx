import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getCurrentUserYearMonth } from "@/lib/services/aggregates";

type Period = { year: number; month: number };
const ChartPeriodContext = createContext<{ current: Period | undefined } | null>(null);

function useAccountPeriod(userId: string | undefined) {
  const [result, setResult] = useState<{ userId: string; period: Period }>();
  useEffect(() => {
    if (!userId) return;
    let active = true;
    const update = async () => {
      let period: Period;
      try {
        period = await getCurrentUserYearMonth(userId);
      } catch {
        const now = new Date();
        period = { year: now.getFullYear(), month: now.getMonth() };
      }
      if (active) setResult({ userId, period });
    };
    void update();
    return () => {
      active = false;
    };
  }, [userId]);
  return result?.userId === userId ? result?.period : undefined;
}

export function ChartPeriodProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const current = useAccountPeriod(userId);
  return <ChartPeriodContext.Provider value={{ current }}>{children}</ChartPeriodContext.Provider>;
}

export function useChartPeriod(userId: string) {
  const shared = useContext(ChartPeriodContext);
  const local = useAccountPeriod(shared ? undefined : userId);
  return shared ? shared.current : local;
}
