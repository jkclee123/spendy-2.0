import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";

interface SwipeGestureConfig {
  onSwipeLeft?: () => void;
  paintDrag: (card: HTMLDivElement, distance: number | null) => void;
  disabled?: boolean;
  revealWidth: number;
}

interface Drag {
  id: number;
  x: number;
  y: number;
  width: number;
  start: number;
  horizontal: boolean;
  distance: number;
  frame?: number;
}

function stopDrag(gesture: Drag | null) {
  if (gesture?.frame !== undefined) cancelAnimationFrame(gesture.frame);
}

// Match the card's 200ms sweep followed by the 150ms collapse.
export function waitForSwipeExit(): Promise<void> {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
  return new Promise((resolve) => window.setTimeout(resolve, 350));
}

export function useSwipeGesture({
  onSwipeLeft,
  paintDrag,
  disabled,
  revealWidth,
}: SwipeGestureConfig) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    if (disabled) return;
    const card = ref.current;
    return () => {
      stopDrag(drag.current);
      drag.current = null;
      if (card) paintDrag(card, null);
    };
  }, [disabled, paintDrag]);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (disabled || !onSwipeLeft || drag.current || event.button !== 0 || !event.isPrimary) return;
    suppressClick.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      width: event.currentTarget.offsetWidth,
      start: open ? revealWidth : 0,
      horizontal: false,
      distance: 0,
    };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    const dx = gesture.x - event.clientX;
    const dy = gesture.y - event.clientY;
    if (!gesture.horizontal) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      suppressClick.current = true;
      if (Math.abs(dy) >= Math.abs(dx)) {
        drag.current = null;
        return;
      }
      gesture.horizontal = true;
    }
    gesture.distance = Math.max(0, Math.min(gesture.start + dx, gesture.width));
    if (gesture.frame !== undefined) return;
    gesture.frame = requestAnimationFrame(() => {
      gesture.frame = undefined;
      if (ref.current) paintDrag(ref.current, gesture.distance);
    });
  }

  function cancel(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId) return;
    drag.current = null;
    stopDrag(gesture);
    if (gesture.horizontal && ref.current) paintDrag(ref.current, null);
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    cancel(event);
    if (!gesture.horizontal || disabled) return;

    // Use the final position so reversing a long swipe can still cancel the action.
    const released = gesture.start + gesture.x - event.clientX;
    const threshold = Math.max(revealWidth * 2, gesture.width / 2);
    setOpen(released >= revealWidth / 2 && released < threshold);
    if (released >= threshold) onSwipeLeft?.();
  }

  function consumeSwipeClick() {
    if (!suppressClick.current) return false;
    suppressClick.current = false;
    return true;
  }

  return {
    ref,
    open,
    setOpen,
    consumeSwipeClick,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
    },
  };
}
