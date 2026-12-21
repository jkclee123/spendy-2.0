import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/Card";
import { TransactionForm } from "@/components/transactions/TransactionForm";
import { useTransactionDraft } from "@/components/transactions/TransactionDraftProvider";
import { usePagePreview } from "@/components/layout/PagePreviewContext";
import { PageHeader } from "@/components/ui/PageHeader";
import { getTransactionsUrl } from "@/lib/transactionNavigation";

export function TransactionCreatePage() {
  const { t } = useTranslation("transactions");
  const { user } = useAuth();
  const draft = useTransactionDraft();
  const navigate = useNavigate();
  const { search } = useLocation();
  const transactionsUrl = getTransactionsUrl(search);
  const preview = usePagePreview();
  const isActive = useRef(false);

  useLayoutEffect(() => {
    isActive.current = !preview;
    return () => {
      isActive.current = false;
    };
  }, [preview]);

  if (!user) return null;

  return (
    <div className="space-y-4">
      <PageHeader title={t("newTransaction")} />
      <Card>
        <CardContent>
          <TransactionForm
            userId={user.id}
            draft={draft}
            onSuccess={() => {
              if (isActive.current) void navigate(transactionsUrl);
            }}
            onCancel={() => void navigate(transactionsUrl)}
          />
        </CardContent>
      </Card>
    </div>
  );
}
