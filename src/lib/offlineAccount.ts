// Identifies which local caches may be displayed. Never use this as an API session.
const key = "spendy:offline-account";

export function readOfflineAccount() {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const { id, expiresAt }: { id: unknown; expiresAt: unknown } = JSON.parse(raw);
    if (
      typeof id === "string" &&
      id &&
      typeof expiresAt === "number" &&
      Number.isFinite(expiresAt)
    ) {
      return { id, expiresAt };
    }
  } catch {
    // Storage may be disabled or corrupt.
  }
}

export function rememberOfflineAccount(id?: string, expiresAt?: number) {
  try {
    if (id && expiresAt && expiresAt > Date.now()) {
      localStorage.setItem(key, JSON.stringify({ id, expiresAt }));
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // A failed write must not keep an older account available.
    try {
      localStorage.removeItem(key);
    } catch {
      // Storage unavailable.
    }
  }
}
