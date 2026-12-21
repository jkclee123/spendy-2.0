import { useSyncExternalStore } from "react";

const desktop = "(min-width: 1024px)";
const reduceMotion = "(prefers-reduced-motion: reduce)";

function mediaMatches(query: string) {
  return window.matchMedia?.(query).matches ?? false;
}

function subscribe(query: string, onChange: () => void) {
  const media = window.matchMedia?.(query);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

function subscribeDesktop(onChange: () => void) {
  return subscribe(desktop, onChange);
}

function subscribeMotion(onChange: () => void) {
  return subscribe(reduceMotion, onChange);
}

export function useMobileViewport() {
  const isDesktop = useSyncExternalStore(subscribeDesktop, () => mediaMatches(desktop));
  const prefersReducedMotion = useSyncExternalStore(subscribeMotion, () =>
    mediaMatches(reduceMotion)
  );
  return { isMobile: !isDesktop, prefersReducedMotion };
}
