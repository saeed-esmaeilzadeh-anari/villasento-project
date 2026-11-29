import { NextResponse } from "next/server";
import { z } from "zod";
import { handler, ok, parseBody, badRequest } from "@/server/http";
import { requireUser } from "@/server/session";
import * as Bots from "@/server/services/bots";

/**
 * Dedicated admin API for the messenger-bot center (SUPER_ADMIN only).
 *
 * GET  /api/admin/bots?view=config|inbound|outbox|overview
 * POST /api/admin/bots  { action, provider, ...params }
 *
 * The bot token is NEVER included in any response — only a masked form.
 */
export const GET = handler(async (req: Request): Promise<NextResponse> => {
  const user = await requireUser();
  const sp = new URL(req.url).searchParams;
  const view = sp.get("view") ?? "config";

  switch (view) {
    case "config":
      return ok(await Bots.getConfig(user));
    case "inbound":
      return ok(
        await Bots.listInbound(user, {
          provider: sp.get("provider") ?? undefined,
          q: sp.get("q") ?? undefined,
          kind: sp.get("kind") ?? undefined,
          from: sp.get("from") ?? undefined,
          to: sp.get("to") ?? undefined,
          page: Number(sp.get("page") ?? 1) || 1,
        })
      );
    case "outbox":
      return ok(
        await Bots.listOutbox(user, {
          provider: sp.get("provider") ?? undefined,
          q: sp.get("q") ?? undefined,
          status: sp.get("status") ?? undefined,
          eventKey: sp.get("eventKey") ?? undefined,
          from: sp.get("from") ?? undefined,
          to: sp.get("to") ?? undefined,
          page: Number(sp.get("page") ?? 1) || 1,
        })
      );
    case "overview":
      return ok(await Bots.runHealthCheck(user));
    default:
      throw badRequest("نمای نامعتبر است");
  }
});

const actionSchema = z.object({
  action: z.string(),
  provider: z.string().optional(),
  token: z.string().optional(),
  enabled: z.boolean().optional(),
  chatId: z.string().optional(),
  eventKey: z.string().optional(),
  id: z.string().optional(),
});

export const POST = handler(async (req: Request): Promise<NextResponse> => {
  const user = await requireUser();
  const body = await parseBody(req, actionSchema);
  const provider = body.provider ?? "";

  switch (body.action) {
    case "save-token":
      return ok(await Bots.saveToken(user, provider, body.token ?? ""));
    case "verify-token":
      return ok(await Bots.verifyToken(user, provider));
    case "set-enabled":
      return ok(await Bots.setEnabled(user, provider, body.enabled ?? true));
    case "generate-connect-code":
      return ok(await Bots.generateConnectCodeFor(user, provider));
    case "set-webhook":
      return ok(await Bots.registerWebhook(user, provider));
    case "webhook-info":
      return ok(await Bots.checkWebhook(user, provider));
    case "delete-webhook":
      return ok(await Bots.deleteWebhook(user, provider));
    case "rotate-webhook-secret":
      return ok(await Bots.rotateWebhookSecret(user, provider));
    case "test-message":
      return ok(await Bots.sendTestMessage(user, provider));
    case "unbind-chat":
      return ok(await Bots.unbindChat(user, provider, body.chatId ?? ""));
    case "set-preference":
      return ok(await Bots.setPreference(user, provider, body.eventKey ?? "", body.enabled ?? true));
    case "retry-outbox":
      return ok(await Bots.retryOutbox(user, body.id ?? ""));
    default:
      throw badRequest("عملیات ناشناخته");
  }
});
