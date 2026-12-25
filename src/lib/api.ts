export const TRANSACTION_ENDPOINT = "/functions/v1/create-transaction";
export const SESSION_EXPIRED_EVENT = "spendy:session-expired";

let sessionUserId: string | undefined;

export function setApiUser(userId: string | undefined) {
  sessionUserId = userId;
}

export async function apiAction<T>(
  action: string,
  params: Record<string, unknown> = {},
  { signal, userId = sessionUserId }: { signal?: AbortSignal; userId?: string } = {}
): Promise<T> {
  const requestedSession = sessionUserId;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (userId) headers["X-Spendy-User"] = userId;
  const response = await fetch("/api/action", {
    method: "POST",
    headers,
    body: JSON.stringify({ action, params }),
    signal,
  });
  if (userId && userId === sessionUserId && (response.status === 401 || response.status === 403)) {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  const result: unknown = await response.json().catch(() => null);
  if (requestedSession && requestedSession !== sessionUserId) {
    throw new Error("Session changed");
  }
  if (result && typeof result === "object") {
    if (response.ok && "data" in result) return result.data as T;
    if ("error" in result && typeof result.error === "string") throw new Error(result.error);
  }
  throw new Error(`Request failed (${response.status})`);
}
