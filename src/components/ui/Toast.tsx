"use client";

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  ReactNode,
} from "react";

type ToastType = "success" | "error" | "info" | "warning";

interface ToastAction {
  label: string;
  onClick: () => void;
  onExpire: () => void;
}

interface Toast {
  id: string;
  message: string;
  type: ToastType;
  action?: Pick<ToastAction, "label" | "onClick">;
}

interface ToastContextValue {
  showToast: (message: string, type?: ToastType, duration?: number, action?: ToastAction) => string;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

/**
 * Hook to access toast functionality
 */
export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return context;
}

interface ToastProviderProps {
  children: ReactNode;
}

/**
 * Toast provider component - manages toast state and rendering
 */
export function ToastProvider({ children }: ToastProviderProps) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const pending = useRef(new Map<string, ReturnType<typeof setTimeout> | undefined>());

  const dismissToast = useCallback((id: string) => {
    const timer = pending.current.get(id);
    if (!pending.current.delete(id)) return false;

    clearTimeout(timer);
    setToasts((prev) => prev.filter((t) => t.id !== id));
    return true;
  }, []);

  useEffect(() => {
    const timers = pending.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const showToast = useCallback(
    (message: string, type: ToastType = "info", duration = 3000, action?: ToastAction) => {
      const id = String(++nextId.current);
      const newToast: Toast = { id, message, type };
      if (action) {
        newToast.action = {
          label: action.label,
          onClick: () => {
            if (dismissToast(id)) action.onClick();
          },
        };
      }

      const timer =
        duration > 0
          ? setTimeout(() => {
              if (dismissToast(id)) action?.onExpire();
            }, duration)
          : undefined;
      pending.current.set(id, timer);
      setToasts((prev) => [...prev, newToast]);
      return id;
    },
    [dismissToast]
  );

  const value = useMemo(() => ({ showToast, dismissToast }), [showToast, dismissToast]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastContainer toasts={toasts} />
    </ToastContext.Provider>
  );
}

interface ToastContainerProps {
  toasts: Toast[];
}

/**
 * Toast container - renders toasts at the bottom of the screen
 */
function ToastContainer({ toasts }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-24 left-0 right-0 z-[100] flex flex-col items-center gap-2 px-4 md:bottom-8"
      aria-live="polite"
      aria-label="Notifications"
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );
}

interface ToastItemProps {
  toast: Toast;
}

/**
 * Individual toast item
 */
function ToastItem({ toast }: ToastItemProps) {
  const typeStyles: Record<ToastType, string> = {
    success: "bg-green-600 dark:bg-green-700 text-white",
    error: "bg-red-600 dark:bg-red-700 text-white",
    info: "bg-blue-600 dark:bg-blue-700 text-white",
    warning: "bg-yellow-500 dark:bg-yellow-600 text-gray-900 dark:text-gray-200",
  };

  const typeIcons: Record<ToastType, ReactNode> = {
    success: (
      <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
      </svg>
    ),
    error: (
      <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M6 18L18 6M6 6l12 12"
        />
      </svg>
    ),
    info: (
      <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
        />
      </svg>
    ),
    warning: (
      <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
        />
      </svg>
    ),
  };

  return (
    <div
      className={`flex min-h-[44px] max-w-sm items-center gap-3 rounded-xl px-4 py-3 shadow-lg ${typeStyles[toast.type]} animate-in slide-in-from-bottom-5 fade-in duration-300`}
      role="alert"
    >
      <span className="flex-shrink-0">{typeIcons[toast.type]}</span>
      <span className="flex-1 text-sm font-medium">{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          onClick={toast.action.onClick}
          className="min-h-8 shrink-0 rounded-md px-2 text-sm font-semibold underline underline-offset-2 transition-colors hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-current"
        >
          {toast.action.label}
        </button>
      )}
    </div>
  );
}
