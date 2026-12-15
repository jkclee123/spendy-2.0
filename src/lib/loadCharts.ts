export function loadChartsPage() {
  return import("@/pages/ChartsPage").then((module) => ({ default: module.ChartsPage }));
}

export function preloadCharts() {
  void loadChartsPage().catch(() => {});
  void import("@/components/charts/TrendPlot").catch(() => {});
}
