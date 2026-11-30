import { NextResponse } from "next/server";
import { assertWebhookSecret } from "@/server/services/bots";
import { rateLimit } from "@/server/rateLimit";
import { rememberUpdate, processUpdate, type BotUpdate } from "@/server/bots/inbound";
import { markOk } from "@/server/bots/config";
import type { BotProvider } from "@/server/bots/types";

type Ctx = { params: Promise<{ secret: string }> };

/**
 * Bale webhook endpoint: /api/bots/webhook/bale/<secret>
 *
 * Bale's setWebhook has NO secret_token mechanism (unlike Telegram), so
 * authenticity rests on:
 *  1. The random secret path segment — constant-time compared.
 *  2. Strict per-chat binding checks during processing (unknown chats can
 *     only ever receive the generic connect instructions).
 */
export const POST = async (req: Request, ctx: Ctx): Promise<NextResponse> => {
  const provider: BotProvider = "BALE";
  try {
    const { secret } = await ctx.params;
    const rl = rateLimit(`bot-hook-bale:${secret.slice(0, 8)}`, 300, 60_000);
    if (!rl.allowed) return new NextResponse("too many requests", { status: 429 });

    const valid = await assertWebhookSecret(provider, secret);
    if (!valid) return new NextResponse("forbidden", { status: 403 });

    const update = (await req.json().catch(() => null)) as BotUpdate | null;
    if (!update || typeof update.update_id !== "number") {
      return NextResponse.json({ ok: true });
    }

    const row = await rememberUpdate(provider, update);
    if (row) {
      void processUpdate(provider, update, row.id).catch(() => {});
      void markOk(provider).catch(() => {});
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[BOT_WEBHOOK_BALE]", e);
    return NextResponse.json({ ok: true });
  }
};

export const GET = (): NextResponse => new NextResponse("method not allowed", { status: 405 });
