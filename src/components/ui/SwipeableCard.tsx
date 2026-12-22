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
const DRAG_TRANSITION =
  "motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out group-data-[dragging]/swipe:transition-none";
const colorClasses = {
  red: "bg-[#ff5157]",
  yellow: "bg-yellow-500",
  blue: "bg-blue-500",
  green: "bg-green-500",
};

function paintDrag(card: HTMLDivElement, distance: number | null) {
  card.toggleAttribute("data-dragging", distance !== null);
  if (distance === null) {
    card.style.removeProperty("--swipe-drag-transform");
    card.style.removeProperty("--swipe-drag-scale");
    card.style.removeProperty("--swipe-drag-extension");
    return;
  }
  card.style.setProperty("--swipe-drag-transform", `translate3d(${-distance}px, 0, 0)`);
  card.style.setProperty("--swipe-drag-scale", String(Math.min(1, distance / REVEAL_WIDTH)));
  card.style.setProperty("--swipe-drag-extension", `${Math.max(0, distance - REVEAL_WIDTH)}px`);
}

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
  const { open, setOpen, consumeSwipeClick, ref, handlers } = useSwipeGesture({
    onSwipeLeft: commit,
    paintDrag,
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
      className={`group/swipe grid overflow-hidden motion-safe:transition-[grid-template-rows,margin] motion-safe:duration-150 ${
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
            transform: `var(--swipe-drag-transform, translate3d(${pending ? "-100%" : open ? `-${REVEAL_WIDTH}px` : "0px"}, 0, 0))`,
            touchAction: "pan-y pinch-zoom",
          }}
          className={`
            relative flex min-h-[72px] select-none items-center justify-between rounded-xl
            border border-gray-400 bg-white p-4 dark:border-gray-500 dark:bg-gray-800
            ${onClick ? "cursor-pointer hover:border-black hover:shadow-sm dark:hover:border-gray-400" : ""}
            group-data-[dragging]/swipe:cursor-grabbing ${DRAG_TRANSITION}
          `}
        >
          {children}
        </div>
        {onSwipeAction && !disabled && (
          <>
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-x-0 top-1/2 origin-right overflow-hidden rounded-full text-white ${DRAG_TRANSITION}`}
              style={{
                height: BUTTON_SIZE,
                transform: `translateY(-50%) scale(var(--swipe-drag-scale, ${pending || open ? 1 : 0}))`,
              }}
            >
              {/* The fixed clip rounds the right edge as the fill slides in from the right. */}
              <div
                className={`absolute inset-0 rounded-l-full ${colorClasses[actionColor]} ${DRAG_TRANSITION}`}
                style={{
                  transform: pending
                    ? "translate3d(0, 0, 0)"
                    : `translate3d(calc(100% - ${BUTTON_SIZE}px - var(--swipe-drag-extension, 0px)), 0, 0)`,
                }}
              />
              <div
                className={`absolute inset-0 flex items-center justify-end pr-3.5 ${DRAG_TRANSITION}`}
                style={{
                  transform: pending
                    ? `translate3d(calc(${BUTTON_SIZE}px - 100%), 0, 0)`
                    : "translate3d(calc(var(--swipe-drag-extension, 0px) * -0.5), 0, 0)",
                }}
              >
                <Icon className="h-5 w-5" strokeWidth={1.75} />
              </div>
            </div>
            <button
              type="button"
              aria-label={actionLabel}
              onFocus={() => setOpen(true)}
              onClick={commit}
              className={`absolute right-0 top-1/2 -translate-y-1/2 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-gray-900
                group-data-[dragging]/swipe:pointer-events-none ${open ? "" : "pointer-events-none"}`}
              style={{ height: BUTTON_SIZE, width: BUTTON_SIZE }}
            />
          </>
        )}
      </div>
    </div>
  );
}
