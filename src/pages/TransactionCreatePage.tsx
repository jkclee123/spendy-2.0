import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/Card";
import { TransactionForm } from "@/components/transactions/TransactionForm";
import { useTransactionDraft } from "@/components/transactions/TransactionDraftProvider";
import { PageHeader } from "@/components/ui/PageHeader";
import { getTransactionsUrl } from "@/lib/transactionNavigation";

export function TransactionCreatePage() {
  const { t } = useTranslation("transactions");
  const { user } = useAuth();
  const draft = useTransactionDraft();
  const navigate = useNavigate();
  const { search } = useLocation();
  const transactionsUrl = getTransactionsUrl(search);
  const isMounted = useRef(false);

  useLayoutEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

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
              if (isMounted.current) navigate(transactionsUrl);
            }}
            onCancel={() => navigate(transactionsUrl)}
          />
        </CardContent>
      </Card>
    </div>
  );
}
