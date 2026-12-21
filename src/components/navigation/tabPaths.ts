export const tabPaths = {
  transactions: "/transactions",
  charts: "/charts",
  create: "/transactions/create",
  categories: "/categories",
  settings: "/settings",
} as const;

export type Tab = keyof typeof tabPaths;
export type TabPath = (typeof tabPaths)[Tab];

export const tabOrder = Object.values(tabPaths);

// Retained tabs use a separate key so pending filter changes stop on exit.
export const inactiveTabKey = "inactive";
