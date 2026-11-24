import { getCurrentUser } from "@/server/session";
import {
  resolveIdentity,
  markDeliveredFor,
  isSupportAgent,
  onlineAgents,
  type SupportIdentity,
} from "@/server/services/support";
import { addClient, removeClient, type HubEvent } from "@/server/realtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/support/stream — Server-Sent Events channel for the messenger.
 * One connection per tab; identity = session cookie (user) or guest cookie.
 * Events: hello, message, conversation, typing, read, presence, notification.
 */
export async function GET(req: Request): Promise<Response> {
  try {
    const user = await getCurrentUser();
    const identity: SupportIdentity = await resolveIdentity(user);

    const encoder = new TextEncoder();
    let handle: { id: string; remove: () => void } | null = null;
    let closed = false;

    const stream = new ReadableStream({
      async start(controller) {
        const send = (event: HubEvent) => {
          if (closed) throw new Error("stream closed");
          controller.enqueue(encoder.encode(`event: ${event.name}\ndata: ${JSON.stringify(event.data ?? null)}\n\n`));
        };

        controller.enqueue(encoder.encode(`retry: 3000\n\n`));

        const isAgent = identity.kind === "user" && isSupportAgent(identity.user);
        handle = addClient({
          userId: identity.kind === "user" ? identity.user.id : null,
          guestToken: identity.kind === "guest" ? identity.token : null,
          isAgent,
          send,
        });

        send({
          name: "hello",
          data: {
            identity: identity.kind === "user" ? { kind: "user", id: identity.user.id, isAgent } : { kind: "guest" },
            agents: await onlineAgents(),
          },
        });

        // Everything queued for this identity is now delivered on the device.
        try {
          await markDeliveredFor(identity);
        } catch { /* best-effort */ }

        const heartbeat = setInterval(() => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`: ping ${Date.now()}\n\n`));
          } catch {
            cleanup();
          }
        }, 25_000);
        if (typeof heartbeat === "object" && "unref" in heartbeat) (heartbeat as { unref: () => void }).unref();

        const cleanup = () => {
          if (closed) return;
          closed = true;
          clearInterval(heartbeat);
          if (handle) removeClient(handle.id);
          try { controller.close(); } catch { /* already closed */ }
        };

        req.signal.addEventListener("abort", cleanup);
      },
      cancel() {
        closed = true;
        if (handle) removeClient(handle.id);
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        // stream straight through any nginx/proxy layer
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    console.error("[SUPPORT_STREAM_ERROR]", err);
    return new Response("event: error\ndata: {}\n\n", {
      status: 500,
      headers: { "Content-Type": "text/event-stream; charset=utf-8" },
    });
  }
}
