import { NextResponse } from "next/server";
import { assertWebhookSecret } from "@/server/services/bots";
import { rateLimit } from "@/server/rateLimit";
import { rememberUpdate, processUpdate, type BotUpdate } from "@/server/bots/inbound";
import { markOk } from "@/server/bots/config";
import type { BotProvider } from "@/server/bots/types";

type Ctx = { params: Promise<{ secret: string }> };

/**
 * Telegram webhook endpoint: /api/bots/webhook/telegram/<secret>
 *
 * Authenticity (both required):
 *  1. Path secret — constant-time compared with the stored webhookSecret.
 *  2. Official header check — Telegram echoes the `secret_token` passed to
 *     setWebhook in `X-Telegram-Bot-Api-Secret-Token`; we verify it too.
 *
 * The response returns immediately; processing runs detached.
 * Update replays are dropped by the unique (provider, updateId) constraint.
 */
export const POST = async (req: Request, ctx: Ctx): Promise<NextResponse> => {
  const provider: BotProvider = "TELEGRAM";
  try {
    const { secret } = await ctx.params;
    const headerSecret = req.headers.get("x-telegram-bot-api-secret-token") ?? "";

    // Rate limit per secret path (cheap flood guard).
    const rl = rateLimit(`bot-hook-tg:${secret.slice(0, 8)}`, 300, 60_000);
    if (!rl.allowed) return new NextResponse("too many requests", { status: 429 });

    const valid = await assertWebhookSecret(provider, secret);
    if (!valid) return new NextResponse("forbidden", { status: 403 });
    // Telegram-level authenticity: header must match the path secret exactly.
    if (!headerSecret || headerSecret !== secret) {
      return new NextResponse("forbidden", { status: 403 });
    }

    const update = (await req.json().catch(() => null)) as BotUpdate | null;
    if (!update || typeof update.update_id !== "number") {
      return NextResponse.json({ ok: true }); // nothing processable; never 500 to the provider
    }

    const row = await rememberUpdate(provider, update);
    if (row) {
      // Detached processing — webhook answers fast.
      void processUpdate(provider, update, row.id).catch(() => {});
      void markOk(provider).catch(() => {});
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    // Log but still answer 200 so Telegram doesn't hammer the endpoint;
    // real failures are visible in the panel (inbound list + lastError).
    console.error("[BOT_WEBHOOK_TELEGRAM]", e);
    return NextResponse.json({ ok: true });
  }
};

export const GET = (): NextResponse => new NextResponse("method not allowed", { status: 405 });
