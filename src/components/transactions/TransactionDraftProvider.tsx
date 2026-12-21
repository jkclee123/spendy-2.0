import { createContext, useContext, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { Transaction } from "@/types";

export interface TransactionFields {
  type: Transaction["type"];
  amount: string;
  name: string;
  category: string | undefined;
  modifiedDateTime: string | null;
}

export const emptyTransactionFields: TransactionFields = {
  type: "expense",
  amount: "",
  name: "",
  category: undefined,
  modifiedDateTime: null,
};

export interface TransactionDraft {
  fields: TransactionFields;
  setFields: Dispatch<SetStateAction<TransactionFields>>;
  isSubmitting: boolean;
  setIsSubmitting: Dispatch<SetStateAction<boolean>>;
}

const TransactionDraftContext = createContext<TransactionDraft | null>(null);

function TransactionDraftScope({ children }: { children: ReactNode }) {
  const [fields, setFields] = useState(emptyTransactionFields);
  const [isSubmitting, setIsSubmitting] = useState(false);

  return (
    <TransactionDraftContext.Provider value={{ fields, setFields, isSubmitting, setIsSubmitting }}>
      {children}
    </TransactionDraftContext.Provider>
  );
}

export function TransactionDraftProvider({
  userId,
  children,
}: {
  userId: string;
  children: ReactNode;
}) {
  return <TransactionDraftScope key={userId}>{children}</TransactionDraftScope>;
}

export function useTransactionDraft() {
  return useContext(TransactionDraftContext);
}
