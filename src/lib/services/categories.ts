import { apiAction } from "@/lib/api";
import { clearChartCache } from "@/lib/chartCache";
import type { UserCategory } from "@/types";

export function listActiveByUser(userId: string): Promise<UserCategory[]> {
  return apiAction("categories.listActiveByUser", {}, { userId });
}

export function listByUser(userId: string, signal?: AbortSignal): Promise<UserCategory[]> {
  return apiAction("categories.listByUser", {}, { userId, signal });
}

export function getById(categoryId: string): Promise<UserCategory | null> {
  return apiAction("categories.getById", { categoryId });
}

export async function createCategory({
  userId,
  type = "expense",
  emoji,
  name,
  currentLang,
}: {
  userId: string;
  type?: UserCategory["type"];
  emoji: string;
  name: string;
  currentLang: "en" | "zh-HK";
}): Promise<UserCategory> {
  const category = await apiAction<UserCategory>(
    "categories.createCategory",
    { type, emoji, name, currentLang },
    { userId }
  );
  clearChartCache(userId);
  return category;
}

export async function updateCategory({
  userId,
  categoryId,
  emoji,
  name,
  currentLang,
}: {
  categoryId: string;
  userId: string;
  emoji: string;
  name: string;
  currentLang: "en" | "zh-HK";
}): Promise<void> {
  await apiAction(
    "categories.updateCategory",
    { categoryId, emoji, name, currentLang },
    { userId }
  );
  clearChartCache(userId);
}

export async function deactivateCategory(categoryId: string, userId: string): Promise<void> {
  await apiAction("categories.deactivateCategory", { categoryId }, { userId });
  clearChartCache(userId);
}

export async function activateCategory(categoryId: string, userId: string): Promise<void> {
  await apiAction("categories.activateCategory", { categoryId }, { userId });
  clearChartCache(userId);
}

export function findByName(userId: string, name: string): Promise<string | null> {
  return apiAction("categories.findByName", { name }, { userId });
}
