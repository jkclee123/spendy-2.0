import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type PointerEvent,
} from "react";

interface PageSwipeOptions {
  enabled: boolean;
  resetKey?: string;
  canStart?: () => boolean;
  onDrag: (dx: number) => void;
  onEnd: (direction: -1 | 0 | 1) => void;
}

interface Gesture {
  id: number;
  x: number;
  y: number;
  startTime: number;
  width: number;
  horizontal: boolean;
  minDx: number;
  maxDx: number;
}

const EDGE_INSET = 24;
const LOCK_DISTANCE = 10;
const FLICK_DISTANCE = 48;
const FLICK_SPEED = 0.45;
const FLICK_DURATION = 250;
const CLICK_SUPPRESSION_DURATION = 500;
const EXCLUDED_TARGETS = [
  "[data-no-page-swipe]",
  "[data-draggable-item]",
  '[draggable="true"]',
  "dialog",
  '[role="dialog"]',
  '[role="alertdialog"]',
  "button",
  "input",
  "select",
  "textarea",
  "label",
  "summary",
  "[contenteditable]",
  '[role="button"]',
  '[role="slider"]',
].join(", ");

export function usePageSwipe({ enabled, resetKey, canStart, onDrag, onEnd }: PageSwipeOptions) {
  const ref = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const suppressClickUntil = useRef(-Infinity);
  const isEnabled = useEffectEvent(() => enabled);
  const allowStart = useEffectEvent(() => enabled && (canStart?.() ?? true));
  const drag = useEffectEvent(onDrag);
  const finish = useEffectEvent((direction: -1 | 0 | 1) => {
    const wasDragging = gesture.current?.horizontal;
    gesture.current = null;
    if (wasDragging) {
      suppressClickUntil.current = performance.now() + CLICK_SUPPRESSION_DURATION;
      onEnd(direction);
    }
  });

  useEffect(() => {
    const surface = ref.current;
    if (!surface) return;

    function start(event: TouchEvent) {
      if (event.touches.length !== 1) {
        finish(0);
        return;
      }
      suppressClickUntil.current = -Infinity;
      if (!allowStart() || !(event.target instanceof Element) || !surface?.contains(event.target)) {
        return;
      }
      const target = event.target;
      if (target.closest(EXCLUDED_TARGETS)) return;
      if (target.closest("a[href]") && !target.closest("[data-page-swipe-nav]")) return;
      if ((window.visualViewport?.scale ?? 1) > 1) return;

      const touch = event.touches[0];
      const width = document.documentElement.clientWidth || window.innerWidth;
      if (touch.clientX <= EDGE_INSET || touch.clientX >= width - EDGE_INSET) return;

      gesture.current = {
        id: touch.identifier,
        x: touch.clientX,
        y: touch.clientY,
        startTime: event.timeStamp,
        width,
        horizontal: false,
        minDx: 0,
        maxDx: 0,
      };
    }

    function move(event: TouchEvent) {
      const active = gesture.current;
      if (!active) return;
      const touch = event.touches[0];
      if (
        !isEnabled() ||
        !event.cancelable ||
        event.touches.length !== 1 ||
        touch.identifier !== active.id
      ) {
        finish(0);
        return;
      }
      const dx = touch.clientX - active.x;
      if (!active.horizontal) {
        const dy = touch.clientY - active.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < LOCK_DISTANCE) return;
        if (Math.abs(dy) >= Math.abs(dx)) {
          finish(0);
          return;
        }
        active.horizontal = true;
      }
      event.preventDefault();
      active.minDx = Math.min(active.minDx, dx);
      active.maxDx = Math.max(active.maxDx, dx);
      drag(dx);
    }

    function end(event: TouchEvent) {
      const active = gesture.current;
      if (!active) return;
      const touch = Array.from(event.changedTouches).find(
        ({ identifier }) => identifier === active.id
      );
      if (!touch || !active.horizontal || !isEnabled() || event.touches.length !== 0) {
        finish(0);
        return;
      }
      const dx = touch.clientX - active.x;
      const distance = Math.abs(dx);
      const elapsed = Math.max(1, event.timeStamp - active.startTime);
      const reversed = dx < 0 ? dx - active.minDx : active.maxDx - dx;
      const flick =
        distance >= FLICK_DISTANCE &&
        elapsed <= FLICK_DURATION &&
        distance / elapsed >= FLICK_SPEED &&
        reversed < LOCK_DISTANCE;
      finish(distance >= active.width / 2 || flick ? (dx < 0 ? 1 : -1) : 0);
    }

    function cancel() {
      finish(0);
    }

    // React listens for touchmove passively. Claim only a locked horizontal gesture
    // so vertical scrolling and native gestures can still start on this surface.
    document.addEventListener("touchstart", start, { capture: true, passive: true });
    surface.addEventListener("touchmove", move, { passive: false });
    surface.addEventListener("touchend", end);
    surface.addEventListener("touchcancel", cancel);
    return () => {
      document.removeEventListener("touchstart", start, true);
      surface.removeEventListener("touchmove", move);
      surface.removeEventListener("touchend", end);
      surface.removeEventListener("touchcancel", cancel);
      gesture.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    gesture.current = null;
  }, [resetKey]);

  useEffect(() => {
    if (!enabled) finish(0);
  }, [enabled]);

  function onPointerDownCapture(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "touch") suppressClickUntil.current = -Infinity;
  }

  function onClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (event.detail === 0 || performance.now() > suppressClickUntil.current) return;
    suppressClickUntil.current = -Infinity;
    event.preventDefault();
    event.stopPropagation();
  }

  return { ref, onPointerDownCapture, onClickCapture };
}
