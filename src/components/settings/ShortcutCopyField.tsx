import type { ReactNode } from "react";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";

interface ShortcutCopyFieldProps {
  value: string | null;
  displayValue: string;
  copyLabel: string;
  successMessage: string;
  errorMessage: string;
  children?: ReactNode;
}

export function ShortcutCopyField({
  value,
  displayValue,
  copyLabel,
  successMessage,
  errorMessage,
  children,
}: ShortcutCopyFieldProps) {
  const { showToast } = useToast();

  async function handleCopy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      showToast(successMessage, "success");
    } catch {
      showToast(errorMessage, "error");
    }
  }

  return (
    <div className="flex gap-2">
      <button
        type="button"
        disabled={!value}
        onClick={() => void handleCopy()}
        className="min-h-[44px] min-w-0 flex-1 truncate rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-left font-mono text-sm text-gray-900 enabled:cursor-pointer enabled:hover:border-gray-500 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-200"
      >
        {displayValue}
      </button>
      <Button
        type="button"
        variant="outline"
        disabled={!value}
        aria-label={copyLabel}
        onClick={() => void handleCopy()}
      >
        <Copy className="size-4" aria-hidden="true" />
      </Button>
      {children}
    </div>
  );
}
