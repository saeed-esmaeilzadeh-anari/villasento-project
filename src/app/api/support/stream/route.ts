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
    let cleanupStream: (() => void) | null = null;

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let heartbeat: ReturnType<typeof setInterval> | null = null;

        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (heartbeat) clearInterval(heartbeat);
          if (handle) removeClient(handle.id);
          try {
            controller.close();
          } catch {
            // The request may already have been cancelled by the host.
          }
        };
        cleanupStream = cleanup;

        const send = (event: HubEvent) => {
          if (closed) throw new Error("stream closed");
          controller.enqueue(
            encoder.encode(`event: ${event.name}\ndata: ${JSON.stringify(event.data ?? null)}\n\n`)
          );
        };

        try {
          controller.enqueue(encoder.encode("retry: 30000\n\n"));

          const isAgent = identity.kind === "user" && isSupportAgent(identity.user);
          handle = addClient({
            userId: identity.kind === "user" ? identity.user.id : null,
            guestToken: identity.kind === "guest" ? identity.token : null,
            isAgent,
            send,
          });

          // A stale Prisma Client or a missing support table must not reject
          // ReadableStream.start() and turn the whole SSE response into a 503.
          // Keep the connection alive with an empty presence snapshot and log
          // the real cause for the health endpoint / Node.js logs.
          let agents: Awaited<ReturnType<typeof onlineAgents>> = [];
          try {
            agents = await onlineAgents();
          } catch (error) {
            console.error("[SUPPORT_STREAM_PRESENCE_ERROR]", error);
          }

          send({
            name: "hello",
            data: {
              identity:
                identity.kind === "user"
                  ? { kind: "user", id: identity.user.id, isAgent }
                  : { kind: "guest" },
              agents,
            },
          });

          // Delivered receipts are best-effort; failure must not tear down SSE.
          try {
            await markDeliveredFor(identity);
          } catch (error) {
            console.warn("[SUPPORT_STREAM_DELIVERY_INIT_ERROR]", error);
          }

          heartbeat = setInterval(() => {
            if (closed) return;
            try {
              controller.enqueue(encoder.encode(`: ping ${Date.now()}\n\n`));
            } catch {
              cleanup();
            }
          }, 25_000);
          if (typeof heartbeat === "object" && "unref" in heartbeat) {
            (heartbeat as { unref: () => void }).unref();
          }

          req.signal.addEventListener("abort", cleanup, { once: true });
        } catch (error) {
          console.error("[SUPPORT_STREAM_START_ERROR]", error);
          try {
            controller.enqueue(
              encoder.encode(
                `event: support-error\ndata: ${JSON.stringify({ code: "SUPPORT_STREAM_START_FAILED" })}\n\n`
              )
            );
          } catch {
            // The stream may already be closed by the platform.
          }
          cleanup();
        }
      },
      cancel() {
        if (cleanupStream) cleanupStream();
        else {
          closed = true;
          if (handle) removeClient(handle.id);
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    console.error("[SUPPORT_STREAM_REQUEST_ERROR]", err);
    return new Response("retry: 30000\n\nevent: support-error\ndata: {\"code\":\"SUPPORT_STREAM_UNAVAILABLE\"}\n\n", {
      status: 503,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        "Retry-After": "30",
      },
    });
  }
}
