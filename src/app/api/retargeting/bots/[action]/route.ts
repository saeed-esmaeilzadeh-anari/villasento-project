import { NextResponse } from "next/server";
import { handler, ok, parseBody, badRequest } from "@/server/http";
import { requireUser } from "@/server/session";
import { limitOrThrow, clientIp } from "@/server/rateLimit";
import { z } from "zod";
import { createUserLinkCode, isMessengerProvider, handleMessengerStop } from "@/lib/retargeting/messenger-link";
import { getPreference, updatePreference } from "@/lib/retargeting/consent-service";
import { db } from "@/lib/db";
import type { BotProvider } from "@/server/bots/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * /api/retargeting/bots/link — USER-facing messenger (Telegram/Bale) account
 * linking. Any logged-in customer may call this; the legacy admin connect
 * flow is untouched. The link flow:
 *   1. POST {provider} → one-time code (TTL 10 min) + deep link
 *   2. user sends /start CODE to the bot → webhook binds (provider, chatId)
 *      to the account and enables THAT messenger's opt-in
 *   3. DELETE {provider} (or /stop in the chat) → opt-out, binding revoked
 */

const linkSchema = z.object({ provider: z.string().min(4).max(12) });
const toggleSchema = z.object({ provider: z.string().min(4).max(12), enabled: z.boolean() });

type Ctx = { params: Promise<{ action: string }> };

/** POST /link — create a one-time USER connect code. */
export const POST = handler(async (req: Request, ctx: Ctx): Promise<NextResponse> => {
  const { action } = await ctx.params;
  if (action !== "link") throw badRequest("عملیات نامعتبر است");
  const user = await requireUser();
  await limitOrThrow(`rt-link:${clientIp(req)}:${user.id}`, 6, 60_000);
  const body = await parseBody(req, linkSchema);
  if (!isMessengerProvider(body.provider)) throw badRequest("پیام‌رسان نامعتبر است (TELEGRAM یا BALE)");
  const result = await createUserLinkCode(body.provider as BotProvider, user.id);
  return ok(result);
});

/** GET /link — my bindings + per-channel opt-in state. */
export const GET = handler(async (): Promise<NextResponse> => {
  const user = await requireUser();
  const [bindings, prefs] = await Promise.all([
    db.botChatBinding.findMany({
      where: { userId: user.id, status: "ACTIVE" },
      select: { id: true, provider: true, chatId: true, connectedAt: true, lastSeenAt: true },
      orderBy: { connectedAt: "desc" },
    }),
    getPreference(user.id),
  ]);
  return ok({
    bindings: bindings.map((b) => ({ ...b, chatId: b.chatId.slice(0, 4) + "••••" })),
    telegramOptIn: prefs.telegram,
    baleOptIn: prefs.bale,
    pushOptIn: prefs.push,
  });
});

/** DELETE /link?provider=TELEGRAM — revoke my bindings + opt-out for that channel. */
export const DELETE = handler(async (req: Request, ctx: Ctx): Promise<NextResponse> => {
  const { action } = await ctx.params;
  if (action !== "link") throw badRequest("عملیات نامعتبر است");
  const user = await requireUser();
  const provider = new URL(req.url).searchParams.get("provider") ?? "";
  if (!isMessengerProvider(provider)) throw badRequest("پیام‌رسان نامعتبر است");
  await db.botChatBinding.updateMany({
    where: { provider, userId: user.id, status: "ACTIVE" },
    data: { status: "REVOKED", revokedAt: new Date() },
  });
  await updatePreference(user.id, provider === "TELEGRAM" ? { telegram: false } : { bale: false });
  return ok({ ok: true });
});

/** PUT /link — explicit per-channel opt-in/out toggle from the account page. */
export const PUT = handler(async (req: Request, ctx: Ctx): Promise<NextResponse> => {
  const { action } = await ctx.params;
  if (action !== "link") throw badRequest("عملیات نامعتبر است");
  const user = await requireUser();
  const body = await parseBody(req, toggleSchema);
  if (!isMessengerProvider(body.provider)) throw badRequest("پیام‌رسان نامعتبر است");
  const pref = body.provider === "TELEGRAM" ? { telegram: body.enabled } : { bale: body.enabled };
  const prefs = await updatePreference(user.id, pref);
  return ok({ ok: true, telegramOptIn: prefs.telegram, baleOptIn: prefs.bale });
});
