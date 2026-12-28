import { useCallback, useState, useEffect, useMemo, useRef } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useUserCategories } from "@/hooks/useUserCategories";
import { inactiveTabKey } from "@/components/navigation/tabPaths";
import { PageHeader } from "@/components/ui/PageHeader";
import { TransactionList } from "@/components/transactions/TransactionList";
import {
  TransactionFilters,
  type TransactionFiltersState,
} from "@/components/transactions/TransactionFilters";
import type { Transaction } from "@/types";
import { getTransactionUpdateUrl } from "@/lib/transactionNavigation";
import { filterAmount, filterDate, readTransactionFilters } from "@/lib/transactionFilters";

export function TransactionsPage() {
  const { t } = useTranslation("transactions");
  const { user, offlineUserId } = useAuth();
  const navigate = useNavigate();
  const { search, key: locationKey } = useLocation();
  const [searchParams] = useSearchParams();
  const { activeCategories: categories, refresh } = useUserCategories(user?.id);
  const inactive = locationKey === inactiveTabKey;
  const wasInactive = useRef(false);
  useEffect(() => {
    if (wasInactive.current && !inactive) void refresh();
    wasInactive.current = inactive;
  }, [inactive, refresh]);
  const [isFetching, setIsFetching] = useState(false);

  const applied = useMemo(() => readTransactionFilters(searchParams), [searchParams]);
  const [filters, setFilters] = useState(applied);
  useEffect(() => setFilters(applied), [applied, locationKey]);
  const appliedFilters = {
    type: applied.type === "all" ? undefined : applied.type,
    nameSearch: applied.name || undefined,
    category: applied.category,
    minAmount: filterAmount(applied.minAmount),
    maxAmount: filterAmount(applied.maxAmount),
    startDate: filterDate(applied.fromDate),
    endDate: filterDate(applied.toDate, true),
  };

  const handleTransactionClick = useCallback(
    (transaction: Transaction) => {
      void navigate(getTransactionUpdateUrl(transaction.id, search));
    },
    [navigate, search]
  );

  const applyFilters = useCallback(
    (filterState: TransactionFiltersState) => {
      const params = new URLSearchParams();
      if (filterState.type !== "all") params.set("type", filterState.type);
      if (filterState.name.trim()) params.set("name", filterState.name.trim());
      if (filterState.category) params.set("category", filterState.category);
      if (filterAmount(filterState.minAmount) !== undefined)
        params.set("minAmount", filterState.minAmount);
      if (filterAmount(filterState.maxAmount) !== undefined)
        params.set("maxAmount", filterState.maxAmount);
      if (filterDate(filterState.fromDate) !== undefined)
        params.set("fromDate", filterState.fromDate);
      if (filterDate(filterState.toDate) !== undefined) params.set("toDate", filterState.toDate);

      const query = params.toString();
      if (query !== search.slice(1)) {
        void navigate(query ? `/transactions?${query}` : "/transactions");
      }
    },
    [navigate, search]
  );

  const handleClearFilters = useCallback(() => {
    void navigate("/transactions");
  }, [navigate]);

  const hasActiveFilters = Object.values(appliedFilters).some((v) => v !== undefined);

  if (offlineUserId) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("title")} />
        <TransactionList userId={offlineUserId} offline />
      </div>
    );
  }
  if (!user) return null;

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("title")}
        action={
          isFetching ? (
            <RefreshCw className="w-4 h-4 text-accent-500 animate-spin [animation-duration:0.65s]" />
          ) : undefined
        }
      />
      <div>
        <TransactionFilters
          categories={categories}
          filters={filters}
          onFiltersChange={setFilters}
          onAutoApply={applyFilters}
          onClear={handleClearFilters}
          defaultExpanded={hasActiveFilters}
          locationKey={locationKey}
        />
      </div>
      <TransactionList
        key={`${user.id}:${JSON.stringify(appliedFilters)}`}
        inactive={inactive}
        userId={user.id}
        onTransactionClick={handleTransactionClick}
        onLoadingChange={setIsFetching}
        {...appliedFilters}
      />
    </div>
  );
}
