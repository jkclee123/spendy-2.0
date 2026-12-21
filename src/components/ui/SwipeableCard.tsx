import { useRef, useState } from "react";
import { CheckCircle, Trash2 } from "lucide-react";
import { useSwipeGesture } from "@/hooks/useSwipeGesture";
import { logError } from "@/lib/logError";

interface SwipeableCardProps {
  children: React.ReactNode;
  onSwipeAction?: () => void | Promise<void>;
  actionLabel?: string;
  actionColor?: "red" | "yellow" | "blue" | "green";
  onClick?: () => void;
  disabled?: boolean;
}

const REVEAL_WIDTH = 60;
const BUTTON_SIZE = 48;
const colorClasses = {
  red: "bg-[#ff5157]",
  yellow: "bg-yellow-500",
  blue: "bg-blue-500",
  green: "bg-green-500",
};

export function SwipeableCard({
  children,
  onSwipeAction,
  actionLabel = "Delete",
  actionColor = "red",
  onClick,
  disabled = false,
}: SwipeableCardProps) {
  const content = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState(false);
  const { distance, isSwiping, open, setOpen, consumeSwipeClick, ref, handlers } = useSwipeGesture({
    onSwipeLeft: commit,
    revealWidth: REVEAL_WIDTH,
    disabled: disabled || pending || !onSwipeAction,
  });
  const Icon = actionColor === "blue" || actionColor === "green" ? CheckCircle : Trash2;

  function commit() {
    runSwipeAction().catch((error: unknown) => {
      logError("Failed to complete swipe action", error);
    });
  }

  async function runSwipeAction() {
    if (pending || disabled || !onSwipeAction) return;
    setOpen(false);
    setPending(true);
    try {
      await onSwipeAction();
    } finally {
      setPending(false);
    }
  }

  function activateCard() {
    if (open) setOpen(false);
    else if (!pending) onClick?.();
  }

  return (
    <div
      ref={ref}
      data-no-page-swipe
      inert={pending}
      className={`grid overflow-hidden motion-safe:transition-[grid-template-rows,margin] motion-safe:duration-150 ${
        pending
          ? "grid-rows-[0fr] -mb-[var(--swipe-gap,0px)] motion-safe:delay-200"
          : "grid-rows-[1fr]"
      }`}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          content.current?.focus();
        }
      }}
    >
      <div className="relative overflow-hidden">
        <div
          ref={content}
          role={onClick ? "button" : undefined}
          tabIndex={onClick ? 0 : undefined}
          onClick={() => {
            if (!consumeSwipeClick()) activateCard();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              activateCard();
            }
          }}
          {...handlers}
          style={{
            transform: pending ? "translateX(-100%)" : `translateX(${-distance}px)`,
            touchAction: "pan-y pinch-zoom",
          }}
          className={`
            relative flex min-h-[72px] select-none items-center justify-between rounded-xl
            border border-gray-400 bg-white p-4 dark:border-gray-500 dark:bg-gray-800
            ${onClick ? "cursor-pointer hover:border-black hover:shadow-sm dark:hover:border-gray-400" : ""}
            ${isSwiping ? "cursor-grabbing" : "motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out"}
          `}
        >
          {children}
        </div>
        {onSwipeAction && !disabled && (
          <button
            type="button"
            aria-label={actionLabel}
            onFocus={() => setOpen(true)}
            onClick={commit}
            className={`absolute right-0 top-1/2 flex items-center justify-center rounded-full text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-gray-900
              ${colorClasses[actionColor]}
              ${open && !isSwiping ? "" : "pointer-events-none"}
              ${isSwiping ? "" : "motion-safe:transition-[width,transform] motion-safe:duration-200 motion-safe:ease-out"}`}
            style={{
              height: BUTTON_SIZE,
              width: pending
                ? "100%"
                : Math.max(BUTTON_SIZE, distance - (REVEAL_WIDTH - BUTTON_SIZE)),
              transform: `translateY(-50%) scale(${pending ? 1 : Math.min(1, distance / REVEAL_WIDTH)})`,
              transformOrigin: "right center",
            }}
          >
            <Icon
              className={`absolute h-5 w-5 -translate-x-1/2 motion-safe:transition-[left] motion-safe:duration-200 motion-safe:ease-out ${pending ? "left-6" : "left-1/2"}`}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </button>
        )}
      </div>
    </div>
  );
}
