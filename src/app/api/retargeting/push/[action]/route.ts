import { NextResponse } from "next/server";
import { handler, ok, parseBody, badRequest } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { limitOrThrow, clientIp } from "@/server/rateLimit";
import { z } from "zod";
import { getRetargetingSettings, resolveActivePushProvider } from "@/lib/retargeting/config";
import { canNotifyPush, getPreference, grantConsent, updatePreference } from "@/lib/retargeting/consent-service";
import { recordEvent } from "@/lib/retargeting/event-service";
import { maskTarget } from "@/lib/retargeting/types";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * /api/retargeting/push/subscribe — Web Push subscription management.
 *
 * Security & consent chain (server-enforced):
 *  1. provider MUST equal the site-active provider (no multi-provider device)
 *  2. logged-in users → consent row + push opt-in written atomically here
 *     (completing the browser permission prompt IS the explicit opt-in)
 *  3. anonymous subscriptions only when retargeting.anonymousPush is on
 *  4. endpoint must be an https push-service URL
 */

const subscribeSchema = z.object({
  provider: z.enum(["webpush", "fcm", "onesignal"]),
  endpoint: z.string().min(10).max(1000),
  p256dh: z.string().max(300).optional(),
  auth: z.string().max(300).optional(),
  anonymousId: z.string().max(80).optional(),
  userAgent: z.string().max(220).optional(),
});

type Ctx = { params: Promise<{ action: string }> };

export const POST = handler(async (req: Request, ctx: Ctx): Promise<NextResponse> => {
  const { action } = await ctx.params;
  if (action !== "subscribe") throw badRequest("عملیات نامعتبر است");
  await limitOrThrow(`rt-push:${clientIp(req)}`, 20, 60_000);

  const body = await parseBody(req, subscribeSchema);
  if (!/^https:\/\//.test(body.endpoint)) throw badRequest("آدرس اشتراک باید HTTPS باشد");
  const active = await resolveActivePushProvider();
  if (!active) throw badRequest("وب‌پوش در سامانه فعال نیست");
  if (body.provider !== active) {
    throw badRequest("ارائه‌دهنده ارسال‌شده با ارائه‌دهنده فعال سامانه هم‌خوانی ندارد");
  }

  const user = await getCurrentUser();
  const settings = await getRetargetingSettings();
  if (!user && !settings.anonymousPush) {
    throw badRequest("برای فعال‌سازی اعلان‌ها باید وارد حساب خود شوید");
  }

  // Write consent + explicit push opt-in for logged-in users.
  if (user) {
    await grantConsent({
      userId: user.id,
      pushOptIn: true,
      ip: clientIp(req),
      userAgent: body.userAgent ?? req.headers.get("user-agent"),
    });
    await updatePreference(user.id, { push: true });
  } else if (body.anonymousId) {
    await grantConsent({
      anonymousId: body.anonymousId.slice(0, 80),
      pushOptIn: true,
      ip: clientIp(req),
      userAgent: body.userAgent ?? req.headers.get("user-agent"),
    });
  }

  const row = await db.pushSubscription.upsert({
    where: { endpoint: body.endpoint.slice(0, 1000) },
    create: {
      userId: user?.id ?? null,
      provider: body.provider.toUpperCase(),
      endpoint: body.endpoint.slice(0, 1000),
      p256dh: body.p256dh ?? null,
      auth: body.auth ?? null,
      userAgent: (body.userAgent ?? req.headers.get("user-agent") ?? "").slice(0, 220),
      isActive: true,
    },
    update: {
      userId: user?.id ?? undefined,
      provider: body.provider.toUpperCase(),
      p256dh: body.p256dh ?? null,
      auth: body.auth ?? null,
      isActive: true,
      lastError: null,
      lastErrorAt: null,
    },
  });

  await recordEvent({ name: "push_subscribed", userId: user?.id ?? null, props: { notification_channel: body.provider } });
  return ok({ ok: true, id: row.id, targetMask: maskTarget(row.endpoint) });
});

export const DELETE = handler(async (req: Request, ctx: Ctx): Promise<NextResponse> => {
  const { action } = await ctx.params;
  if (action !== "subscribe") throw badRequest("عملیات نامعتبر است");
  const sp = new URL(req.url).searchParams;
  const endpoint = sp.get("endpoint");
  const user = await getCurrentUser();

  if (endpoint) {
    await db.pushSubscription.updateMany({
      where: { endpoint: endpoint.slice(0, 1000) },
      data: { isActive: false, lastError: "unsubscribed", lastErrorAt: new Date() },
    });
  } else if (user) {
    await db.pushSubscription.updateMany({
      where: { userId: user.id },
      data: { isActive: false, lastError: "unsubscribed", lastErrorAt: new Date() },
    });
  } else {
    throw badRequest("برای لغو اشتراک، شناسه اشتراک یا حساب کاربری لازم است");
  }
  if (user) {
    await updatePreference(user.id, { push: false });
    await recordEvent({ name: "push_unsubscribed", userId: user.id, props: { notification_channel: "webpush" } });
  }
  return ok({ ok: true });
});

export const GET = handler(async (): Promise<NextResponse> => {
  const user = await getCurrentUser();
  if (!user) return ok({ loggedIn: false, consent: false, pushPref: false, subscriptions: [] });
  const [consent, prefs, subs] = await Promise.all([
    canNotifyPush({ userId: user.id }),
    getPreference(user.id),
    db.pushSubscription.findMany({
      where: { userId: user.id, isActive: true },
      select: { id: true, provider: true, endpoint: true, createdAt: true },
    }),
  ]);
  return ok({
    loggedIn: true,
    consent,
    pushPref: prefs.push,
    telegramPref: prefs.telegram,
    balePref: prefs.bale,
    subscriptions: subs.map((s) => ({ id: s.id, provider: s.provider, targetMask: maskTarget(s.endpoint), createdAt: s.createdAt })),
  });
});
