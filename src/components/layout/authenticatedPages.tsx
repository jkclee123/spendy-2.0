import { lazy, memo } from "react";
import { matchRoutes, useRoutes, type Location } from "react-router-dom";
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
  return useRoutes(routes, location);
});
