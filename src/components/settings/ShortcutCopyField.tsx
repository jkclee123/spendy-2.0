import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";

interface ShortcutCopyFieldProps {
  value: string | null;
  displayValue: string;
  copyLabel: string;
  successMessage: string;
  errorMessage: string;
}

export function ShortcutCopyField({
  value,
  displayValue,
  copyLabel,
  successMessage,
  errorMessage,
}: ShortcutCopyFieldProps) {
  const { showToast } = useToast();
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const copied = !!value && copiedValue === value;

  useEffect(() => {
    if (!copiedValue) return;
    const timeout = setTimeout(() => setCopiedValue(null), 2000);
    return () => clearTimeout(timeout);
  }, [copiedValue]);

  async function handleCopy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedValue(value);
    } catch {
      showToast(errorMessage, "error");
    }
  }

  return (
    <div>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={!value}
          onClick={() => void handleCopy()}
          className="min-h-[44px] min-w-0 flex-1 break-all rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-left font-mono text-sm text-gray-900 enabled:cursor-pointer enabled:hover:border-gray-500 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-200"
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
          {copied ? (
            <Check className="size-4 text-green-700 dark:text-green-400" aria-hidden="true" />
          ) : (
            <Copy className="size-4" aria-hidden="true" />
          )}
        </Button>
      </div>
      <div role="status" className="mt-1 text-sm text-green-700 dark:text-green-400">
        {copied ? successMessage : null}
      </div>
    </div>
  );
}
