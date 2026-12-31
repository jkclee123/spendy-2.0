import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/components/ui/Toast";
import { waitForSwipeExit } from "@/hooks/useSwipeGesture";
import { deleteTransaction } from "@/lib/services/transactions";
import { clearTransactionCache } from "@/lib/transactionCache";
import type { TransactionWithCategory } from "@/types";

const UNDO_DURATION = 5000;

type DeleteListener = (id: string) => void;

interface TransactionDeletions {
  deletions: Record<string, "exiting" | "hidden">;
  scheduleDelete: (transaction: TransactionWithCategory) => Promise<void>;
  listeners: Set<DeleteListener>;
}

const DeletionContext = createContext<TransactionDeletions | null>(null);

// Lives alongside the session's ToastProvider so changing pages doesn't cancel Undo.
export function TransactionDeletionProvider({
  userId,
  children,
}: {
  userId: string;
  children: ReactNode;
}) {
  const { showToast } = useToast();
  const { t } = useTranslation("transactions");
  const { t: tCommon } = useTranslation("common");
  const [deletions, setDeletions] = useState<TransactionDeletions["deletions"]>({});
  const [listeners] = useState(() => new Set<DeleteListener>());

  async function scheduleDelete({ id }: TransactionWithCategory) {
    if (deletions[id]) return;
    setDeletions((current) => ({ ...current, [id]: "exiting" }));
    let pending = true;

    function finish() {
      pending = false;
      setDeletions((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    }

    async function commit() {
      try {
        await deleteTransaction({ id, userId });
        clearTransactionCache(userId);
        // Drop the old row from every mounted list before lifting the visibility filter.
        for (const listener of listeners) listener(id);
      } catch (error) {
        showToast(error instanceof Error ? error.message : t("list.deleteFailed"), "error");
      } finally {
        finish();
      }
    }

    showToast(t("successMessages.deleted"), "success", UNDO_DURATION, {
      label: tCommon("undo"),
      onClick: finish,
      onExpire: () => void commit(),
    });

    await waitForSwipeExit();
    if (pending) setDeletions((current) => ({ ...current, [id]: "hidden" }));
  }

  return (
    <DeletionContext.Provider value={{ deletions, scheduleDelete, listeners }}>
      {children}
    </DeletionContext.Provider>
  );
}

export function useTransactionDeletions(onDeleted: DeleteListener) {
  const context = useContext(DeletionContext);
  const listeners = context?.listeners;
  useEffect(() => {
    listeners?.add(onDeleted);
    return () => {
      listeners?.delete(onDeleted);
    };
  }, [listeners, onDeleted]);
  return context;
}
