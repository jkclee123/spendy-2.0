import type { Env } from "./env";

function channel(env: Env, userId: string) {
  return env.EVENTS.get(env.EVENTS.idFromName(userId));
}
export async function changed(env: Env, userId: string) {
  const response = await channel(env, userId).fetch("https://events/notify", {
    method: "POST",
    body: userId,
  });
  if (!response.ok) throw new Error("Event delivery failed");
}
export function subscribe(env: Env, userId: string, expiresAt: number) {
  return channel(env, userId).fetch("https://events/connect", {
    headers: { Upgrade: "websocket", "X-Account": userId, "X-Expires": String(expiresAt) },
  });
}

// The socket only carries invalidation signals. Every data read requires a live session.
export class UserEvents implements DurableObject {
  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env
  ) {}
  private async message(id: string) {
    const revision = await this.env.DB.prepare(
      "SELECT revision FROM transaction_revisions WHERE user_id=?"
    )
      .bind(id)
      .first<number>("revision");
    return JSON.stringify({ revision: revision ?? 0 });
  }
  async fetch(request: Request) {
    if (request.method === "POST") {
      const sockets = this.state.getWebSockets();
      if (sockets.length) {
        const message = await this.message(await request.text());
        for (const socket of sockets) {
          try {
            if (Number(socket.deserializeAttachment()) <= Date.now()) socket.close(1008, "Expired");
            else socket.send(message);
          } catch {
            /* A disconnected client recovers via the persisted revision. */
          }
        }
      }
      return new Response(null, { status: 204 });
    }
    const id = request.headers.get("X-Account");
    if (!id || request.headers.get("Upgrade") !== "websocket")
      return new Response(null, { status: 400 });
    const pair = new WebSocketPair();
    this.state.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment(Number(request.headers.get("X-Expires")));
    pair[1].send(await this.message(id));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  webSocketMessage(socket: WebSocket) {
    socket.close(1008, "Read only");
  }
  webSocketClose(socket: WebSocket) {
    socket.close(1000);
  }
}
