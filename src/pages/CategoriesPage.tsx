import { useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useLanguage } from "@/hooks/useLanguage";
import { useUserCategories } from "@/hooks/useUserCategories";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { Button } from "@/components/ui/Button";
import { waitForSwipeExit } from "@/hooks/useSwipeGesture";
import { useToast } from "@/components/ui/Toast";
import { SwipeableCard } from "@/components/ui/SwipeableCard";
import { CategoryEditModal, type CategoryFormData } from "@/components/settings/CategoryEditModal";
import { PageHeader } from "@/components/ui/PageHeader";
import type { UserCategory } from "@/types";
import * as categoryService from "@/lib/services/categories";
import { clearCatCache, readCatCache } from "@/lib/catCache";

export function CategoriesPage() {
  const { t } = useTranslation("categories");
  const { t: tCommon } = useTranslation("common");
  const { user, offlineUserId } = useAuth();
  const { showToast } = useToast();
  const { lang } = useLanguage();
  const { categories: liveCategories, isLoading, refresh } = useUserCategories(user?.id);
  const categories = offlineUserId ? readCatCache(offlineUserId) : liveCategories;
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<UserCategory | undefined>(undefined);

  const handleCreate = useCallback(() => {
    setEditingCategory(undefined);
    setModalOpen(true);
  }, []);

  const handleEdit = useCallback((category: UserCategory) => {
    setEditingCategory(category);
    setModalOpen(true);
  }, []);

  const handleSave = useCallback(
    async ({ emoji, name, type }: CategoryFormData) => {
      if (!user) return;
      if (editingCategory) {
        await categoryService.updateCategory({
          categoryId: editingCategory.id,
          userId: user.id,
          emoji,
          name,
          currentLang: lang,
        });
      } else {
        await categoryService.createCategory({
          userId: user.id,
          emoji,
          name,
          type,
          currentLang: lang,
        });
      }
      clearCatCache(user.id);
      await refresh();
    },
    [user, editingCategory, lang, refresh]
  );

  const handleActivate = useCallback(
    async (category: UserCategory) => {
      if (!user) return;
      try {
        const exit = waitForSwipeExit();
        await categoryService.activateCategory(category.id, user.id);
        clearCatCache(user.id);
        await exit;
        await refresh();
      } catch {
        showToast(t("saveFailed"), "error");
      }
    },
    [user, refresh, showToast, t]
  );

  const getLocalizedName = (category: UserCategory) => {
    if (lang === "zh-HK") return category.zh_name || category.en_name || "";
    return category.en_name || category.zh_name || "";
  };

  if (!categories) {
    return <p className="py-12 text-center text-gray-500">{tCommon("offline.noCache")}</p>;
  }

  const activeCategories = categories.filter((c) => c.is_active);
  const inactiveCategories = categories.filter((c) => !c.is_active);

  if (isLoading && !offlineUserId) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        action={
          user && (
            <Button variant="primary" size="sm" onClick={handleCreate}>
              <Plus className="h-3 w-3" />
              {tCommon("create")}
            </Button>
          )
        }
      />

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        {(["expense", "income"] as const).map((type) => (
          <div
            key={type}
            className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 space-y-2"
          >
            <h3 className="mb-1 font-medium text-gray-900 dark:text-gray-200 ml-2">
              {t(type === "expense" ? "expenses" : "incomeCategories")}
            </h3>
            {activeCategories.filter((category) => category.type === type).length === 0 ? (
              <p className="text-sm text-gray-500 dark:text-gray-400">{t("noCategories")}</p>
            ) : (
              <ul className="space-y-2">
                {activeCategories
                  .filter((category) => category.type === type)
                  .map((category) => (
                    <li key={category.id}>
                      <button
                        type="button"
                        disabled={!user}
                        onClick={() => handleEdit(category)}
                        className="flex min-h-[72px] w-full select-none items-center justify-between rounded-xl border border-gray-400 bg-white p-4 text-left dark:border-gray-500 dark:bg-gray-800 hover:border-black dark:hover:border-gray-400 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                      >
                        <div className="flex items-center gap-3">
                          <span className="text-2xl">{category.emoji}</span>
                          <span className="text-sm font-medium text-gray-900 dark:text-gray-200 lg:[overflow-wrap:anywhere]">
                            {getLocalizedName(category)}
                          </span>
                        </div>
                      </button>
                    </li>
                  ))}
              </ul>
            )}
          </div>
        ))}
      </div>

      {/* Inactive Categories */}
      {inactiveCategories.length > 0 && (
        <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 space-y-2">
          <h3 className="mb-1 font-medium text-gray-900 dark:text-gray-200 ml-2">
            {t("inactive")}
          </h3>
          <ul className="flex flex-col gap-2 [--swipe-gap:0.5rem]">
            {inactiveCategories.map((category) => (
              <li key={category.id} className="flex flex-col opacity-60">
                <SwipeableCard
                  disabled={!user}
                  onClick={user ? () => handleEdit(category) : undefined}
                  onSwipeAction={() => handleActivate(category)}
                  actionLabel={t("active")}
                  actionColor="green"
                >
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">{category.emoji}</span>
                    <span className="text-sm font-medium text-gray-900 dark:text-gray-200">
                      {getLocalizedName(category)}
                    </span>
                  </div>
                </SwipeableCard>
              </li>
            ))}
          </ul>
        </div>
      )}

      <CategoryEditModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        category={editingCategory}
        currentLang={lang}
        onSave={handleSave}
      />
    </div>
  );
}
