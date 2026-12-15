import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/ui/PageHeader";
import { RatioChart } from "@/components/charts/RatioChart";
import { IncomeExpenseTrendChart } from "@/components/charts/TrendChart";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { useChartOverview } from "@/hooks/useChartData";

export function ChartsPage() {
  const { user } = useAuth();

  return user ? <AccountCharts key={user.id} userId={user.id} /> : null;
}

function AccountCharts({ userId }: { userId: string }) {
  const { t } = useTranslation("charts");
  const { data: overview, failed, retry } = useChartOverview(userId);

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} />
      {failed && (
        <div role="alert" className="flex justify-center gap-3">
          {t("loadError")}
          <button type="button" className="underline" onClick={retry}>
            {t("common:retry")}
          </button>
        </div>
      )}
      {(!failed || overview) && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{t("expensesByCategory")}</CardTitle>
            </CardHeader>
            <CardContent>
              <RatioChart userId={userId} overview={overview} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t("incomeExpenseTrend")}</CardTitle>
            </CardHeader>
            <CardContent>
              <IncomeExpenseTrendChart userId={userId} overview={overview} />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
