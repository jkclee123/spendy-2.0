// Display only. Always recheck the browser subscription before allowing changes.
const PREFIX = "spendy:push-status:";
const fallback = new Map<string, boolean>();

export function readPushStatus(userId: string): boolean | undefined {
  if (fallback.has(userId)) return fallback.get(userId);
  try {
    const value = localStorage.getItem(PREFIX + userId);
    if (value === "true" || value === "false") return value === "true";
  } catch {
    // Storage can be unavailable in private browsing.
  }
}

export function writePushStatus(userId: string, enabled: boolean) {
  try {
    localStorage.setItem(PREFIX + userId, String(enabled));
    fallback.delete(userId);
  } catch {
    // Keep the last confirmed position across page changes even if storage is full.
    fallback.set(userId, enabled);
  }
}

export function clearPushStatus(userId: string) {
  fallback.delete(userId);
  try {
    localStorage.removeItem(PREFIX + userId);
  } catch {
    // Unavailable storage must not prevent sign-out.
  }
}
