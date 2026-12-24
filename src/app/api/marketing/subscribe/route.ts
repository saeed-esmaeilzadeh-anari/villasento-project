import { NextResponse } from "next/server";
import { handler, ok, parseBody, badRequest } from "@/server/http";
import { limitOrThrow } from "@/server/rateLimit";
import { z } from "zod";
import { publicSubscribe } from "@/server/marketing/leads";

/**
 * Public opt-in endpoint — the ONLY public door into the marketing CRM.
 * Requires an explicit consent boolean; records the consent ledger entry
 * with ip/userAgent evidence and the policy text version. Rate-limited and
 * never returns the full phone number back.
 */
export const POST = handler(async (req: Request): Promise<NextResponse> => {
  const schema = z.object({
    phone: z.string().min(4).max(24),
    fullName: z.string().max(120).optional().nullable(),
    city: z.string().max(80).optional().nullable(),
    propertyType: z.string().max(80).optional().nullable(),
    listingUrl: z.string().max(400).optional().nullable(),
    consentAccepted: z.boolean(),
  });

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  await limitOrThrow("mkt-subscribe:" + (ip ?? "anon"), 6, 60_000);

  const body = await parseBody(req, schema);
  try {
    const result = await publicSubscribe({
      phone: body.phone,
      fullName: body.fullName ?? null,
      city: body.city ?? null,
      propertyType: body.propertyType ?? null,
      listingUrl: body.listingUrl ?? null,
      consentAccepted: body.consentAccepted,
      ip,
      userAgent: req.headers.get("user-agent"),
    });
    return ok(result);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "ERROR";
    if (msg === "INVALID_PHONE") throw badRequest("شماره موبایل معتبر نیست");
    if (msg === "CONSENT_REQUIRED") throw badRequest("برای ثبت رضایت، تأیید کادر رضایت الزامی است");
    if (msg === "SUPPRESSED") throw badRequest("این شماره امکان دریافت پیام بازاریابی ندارد");
    throw e;
  }
});

export const GET = handler(async (): Promise<NextResponse> => {
  return ok({
    policyVersion: "2026-12-24",
    consentText: "با تأیید این گزینه موافقت می‌کنید که ویلاسنتو پیام‌های بازاریابی مرتبط با ثبت رایگان آگهی ملک شما را ارسال کند؛ لغو اشتراک در هر زمان از طریق لینک داخل پیام‌ها ممکن است.",
    fields: ["phone", "fullName", "city", "propertyType", "listingUrl", "consentAccepted"],
  });
});
