import { lazy, memo } from "react";
import { matchRoutes, useRoutes, type Location } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { NavigationLink } from "@/components/ui/NavigationLink";
import { loadChartsPage, preloadCharts } from "@/lib/loadCharts";
import { tabPaths, type TabPath } from "@/components/navigation/tabPaths";

const loaders = {
  [tabPaths.transactions]: () =>
    import("@/pages/TransactionsPage").then((m) => ({ default: m.TransactionsPage })),
  [tabPaths.charts]: loadChartsPage,
  [tabPaths.create]: () =>
    import("@/pages/TransactionCreatePage").then((m) => ({ default: m.TransactionCreatePage })),
  [tabPaths.categories]: () =>
    import("@/pages/CategoriesPage").then((m) => ({ default: m.CategoriesPage })),
  [tabPaths.settings]: () =>
    import("@/pages/SettingsPage").then((m) => ({ default: m.SettingsPage })),
};

const TransactionUpdatePage = lazy(() =>
  import("@/pages/TransactionUpdatePage").then((m) => ({ default: m.TransactionUpdatePage }))
);
const routes = [
  ...Object.entries(loaders).map(([path, load]) => ({ path, Component: lazy(load) })),
  { path: "/transactions/update/:id", Component: TransactionUpdatePage },
];

function OnlineOnly() {
  const { t } = useTranslation("common");
  return (
    <div className="space-y-3 py-12 text-center text-gray-700 dark:text-gray-200">
      <p>{t("offline.onlineOnly")}</p>
      <NavigationLink className="text-accent-600 dark:text-accent-400" href={tabPaths.transactions}>
        {t("offline.viewTransactions")}
      </NavigationLink>
    </div>
  );
}

const offlineRoutes = [
  ...routes.filter(({ path }) => path === tabPaths.transactions || path === tabPaths.categories),
  { path: "*", Component: OnlineOnly },
];

export function isAuthenticatedPath(pathname: string) {
  return matchRoutes(routes, pathname) !== null;
}

export function preloadTab(path: TabPath) {
  if (path === tabPaths.charts) preloadCharts();
  else void loaders[path]().catch(() => {});
}

export const AuthenticatedPage = memo(function AuthenticatedPage({
  location,
}: {
  location?: Partial<Location>;
}) {
  const { offlineUserId } = useAuth();
  return useRoutes(offlineUserId ? offlineRoutes : routes, location);
});
