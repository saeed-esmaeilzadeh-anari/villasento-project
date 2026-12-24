import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { handler, ok, parseBody, badRequest } from "@/server/http";
import { limitOrThrow } from "@/server/rateLimit";
import { z } from "zod";
import { normalizeIranianMobile, maskPhone } from "@/lib/marketing/phone";
import { verifyUnsubscribeToken } from "@/lib/marketing/render";
import { revokeConsent } from "@/server/marketing/consent";

/**
 * Public unsubscribe (one-click opt-out) — honors the opt-out link embedded
 * in every campaign message: /marketing/unsubscribe?t=<token>.
 *
 * Token = HMAC-SHA256 signature over the phone with
 * MARKETING_UNSUBSCRIBE_SECRET. Revokes consent, adds global suppression,
 * writes the consent ledger + history + audit. Immediate exclusion: the
 * queue re-checks suppression before EVERY send.
 */
export const POST = handler(async (req: Request): Promise<NextResponse> => {
  const schema = z.object({
    phone: z.string().min(4).max(24),
    token: z.string().regex(/^(?:[a-z0-9]{14}|[A-Za-z0-9_-]{43})$/),
  });

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  await limitOrThrow("mkt-unsub:" + (ip ?? "anon"), 10, 60_000);

  const body = await parseBody(req, schema);
  const phoneE164 = normalizeIranianMobile(body.phone);
  if (!phoneE164) throw badRequest("شماره موبایل معتبر نیست");

  const secret = process.env.MARKETING_UNSUBSCRIBE_SECRET?.trim();
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    return NextResponse.json({ error: "سرویس لغو اشتراک موقتاً پیکربندی نشده است" }, { status: 503 });
  }
  if (!verifyUnsubscribeToken(phoneE164, secret, body.token)) {
    throw badRequest("لینک لغو اشتراک معتبر نیست");
  }

  const lead = await db.marketingLead.findUnique({ where: { phoneE164 } });
  if (!lead) {
    // Number never entered the CRM — still record the suppression so any
    // future attempt to add/marketing it is blocked immediately.
    await db.messageSuppression.upsert({
      where: { phoneE164 },
      create: { phoneE164, reason: "UNSUBSCRIBED", source: "UNSUBSCRIBE_LINK" },
      update: { reason: "UNSUBSCRIBED", source: "UNSUBSCRIBE_LINK" },
    });
    return ok({ ok: true, phoneMasked: maskPhone(phoneE164), status: "SUPPRESSED" });
  }

  await revokeConsent({
    leadId: lead.id,
    source: "UNSUBSCRIBE_LINK",
    reason: "UNSUBSCRIBED",
    actorType: "LEAD_SELF",
    ip,
    userAgent: req.headers.get("user-agent"),
    detail: { channel: "unsubscribe_link" },
  });

  return ok({ ok: true, phoneMasked: maskPhone(phoneE164), status: "UNSUBSCRIBED" });
});
