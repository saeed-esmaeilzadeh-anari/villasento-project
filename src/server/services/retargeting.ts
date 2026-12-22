import { db } from "@/lib/db";
import { audit } from "@/server/audit";
import { badRequest, forbidden } from "@/server/http";
import type { SafeUser } from "@/server/session";
import { setSetting } from "@/server/settings";
import { getRetargetingSettings } from "@/lib/retargeting/config";
import { retargetingOverview, probeAllProviders } from "@/lib/retargeting/health";
import { recordEvent, eventStats, recentEvents } from "@/lib/retargeting/event-service";
import { listAudiences } from "@/lib/retargeting/audience-service";
import { listTemplates } from "@/lib/retargeting/template-service";
import { revokeConsent, grantConsent } from "@/lib/retargeting/consent-service";
import {
  adminListCampaigns, adminCreateCampaign, adminScheduleCampaign,
  adminStopCampaign, adminDeleteCampaign, runCampaign,
} from "@/lib/retargeting/campaign-service";
import { sweepRetargetingData } from "@/lib/retargeting/scheduler";
import { notifyUser } from "@/lib/retargeting/notification-service";

/**
 * Admin service for the «بازاریابی هوشمند و بازگشت مشتری» section.
 * SUPER_ADMIN-only, mirroring the messenger-bot center. Private API keys
 * NEVER appear in any response — only configured/enabled booleans and masks.
 */

function requireSuperAdmin(user: SafeUser) {
  if (user.role !== "SUPER_ADMIN") {
    throw forbidden("بخش بازاریابی هوشمند فقط برای «مدیر ارشد» سامانه مجاز است");
  }
}

export async function getOverview(user: SafeUser) {
  requireSuperAdmin(user);
  return retargetingOverview();
}

export async function listDeliveries(
  user: SafeUser,
  filters: { status?: string; channel?: string; campaignId?: string; q?: string; page?: number }
) {
  requireSuperAdmin(user);
  const where: Record<string, unknown> = {};
  if (filters.status && filters.status !== "ALL") where.status = filters.status;
  if (filters.channel && filters.channel !== "ALL") where.channel = filters.channel;
  if (filters.campaignId) where.campaignId = filters.campaignId;
  if (filters.q) where.OR = [{ eventKey: { contains: filters.q } }, { error: { contains: filters.q } }];
  const page = Math.max(1, Number(filters.page ?? 1));
  const [items, total] = await Promise.all([
    db.retargetingDelivery.findMany({
      where, orderBy: { createdAt: "desc" }, take: 50, skip: (page - 1) * 50,
      select: {
        id: true, campaignId: true, channel: true, provider: true, targetMask: true,
        eventKey: true, status: true, retries: true, error: true, sentAt: true,
        clickedAt: true, createdAt: true,
      },
    }),
    db.retargetingDelivery.count({ where }),
  ]);
  return { items, total, page, pageSize: 50 };
}

export async function listConsents(user: SafeUser, page = 1) {
  requireSuperAdmin(user);
  const [items, total] = await Promise.all([
    db.retargetingConsent.findMany({
      orderBy: { grantedAt: "desc" }, take: 50, skip: (Math.max(1, page) - 1) * 50,
    }),
    db.retargetingConsent.count(),
  ]);
  const users = await db.user.findMany({
    where: { id: { in: items.map((i) => i.userId).filter(Boolean) as string[] } },
    select: { id: true, fullName: true, phone: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  return {
    items: items.map((i) => ({
      id: i.id, userId: i.userId, userName: i.userId ? byId.get(i.userId)?.fullName ?? null : null,
      userPhone: i.userId ? byId.get(i.userId)?.phone ?? null : null,
      anonymous: !i.userId, baseConsent: i.baseConsent, pushOptIn: i.pushOptIn,
      grantedAt: i.grantedAt, revokedAt: i.revokedAt, policyVersion: i.policyVersion,
    })),
    total, page: Math.max(1, page), pageSize: 50,
  };
}

export async function getEvents(user: SafeUser, days: number, limit: number) {
  requireSuperAdmin(user);
  const [stats, recent] = await Promise.all([
    eventStats(Math.min(90, Math.max(1, days))),
    recentEvents(Math.min(200, Math.max(1, limit))),
  ]);
  return { stats, recent, catalog: RETARGETING_EVENT_INFO };
}

const RETARGETING_EVENT_INFO: Array<{ name: string; ga4Params: string[]; label: string }> = [
  { name: "view_listing", ga4Params: ["listing_id", "listing_type", "transaction_type", "region_id"], label: "مشاهده آگهی" },
  { name: "search_performed", ga4Params: [], label: "انجام جست‌وجو" },
  { name: "favorite_added", ga4Params: ["listing_id"], label: "افزودن به نشان‌ها" },
  { name: "favorite_removed", ga4Params: ["listing_id"], label: "حذف از نشان‌ها" },
  { name: "contact_clicked", ga4Params: ["listing_id", "listing_type"], label: "کلیک روی تماس" },
  { name: "lead_submitted", ga4Params: ["listing_id"], label: "ارسال سرنخ" },
  { name: "booking_started", ga4Params: ["listing_id"], label: "شروع رزرو" },
  { name: "booking_completed", ga4Params: ["listing_id"], label: "تکمیل رزرو" },
  { name: "listing_submission_started", ga4Params: [], label: "شروع ثبت آگهی" },
  { name: "listing_submission_completed", ga4Params: [], label: "تکمیل ثبت آگهی" },
  { name: "push_subscribed", ga4Params: ["notification_channel"], label: "اشتراک پوش" },
  { name: "push_unsubscribed", ga4Params: ["notification_channel"], label: "لغو اشتراک پوش" },
  { name: "notification_clicked", ga4Params: ["campaign_id", "notification_channel"], label: "کلیک روی اعلان" },
  { name: "campaign_return_visit", ga4Params: ["campaign_id", "notification_channel"], label: "بازگشت از کمپین" },
];

export async function saveTemplate(user: SafeUser, data: {
  key: string; title: string; body: string; urlTemplate?: string; enabled?: boolean;
}) {
  requireSuperAdmin(user);
  if (!data.key || !data.title?.trim() || !data.body?.trim()) throw badRequest("کلید، عنوان و متن قالب الزامی است");
  const row = await db.retargetingTemplate.upsert({
    where: { key: data.key },
    create: {
      key: data.key, title: data.title.trim().slice(0, 200),
      body: data.body.trim().slice(0, 1000),
      urlTemplate: (data.urlTemplate ?? "/").slice(0, 300),
      enabled: data.enabled ?? true,
    },
    update: {
      title: data.title.trim().slice(0, 200),
      body: data.body.trim().slice(0, 1000),
      urlTemplate: (data.urlTemplate ?? "/").slice(0, 300),
      enabled: data.enabled ?? true,
    },
  });
  await audit({ actorId: user.id, action: "RETARGETING_TEMPLATE_SAVED", entity: "RetargetingTemplate", entityId: data.key });
  return { ok: true, template: row };
}

export async function updateSettings(user: SafeUser, patch: Record<string, string>) {
  requireSuperAdmin(user);
  const allowed = [
    "retargeting.pushProvider", "retargeting.pushEnabled", "retargeting.anonymousPush",
    "retargeting.telegramEnabled", "retargeting.baleEnabled", "retargeting.inAppEnabled",
    "retargeting.frequencyCapPerDay", "retargeting.schedulerEnabled",
    "retargeting.schedulerHour", "retargeting.schedulerMinute",
  ];
  for (const [key, value] of Object.entries(patch)) {
    if (!allowed.includes(key)) throw badRequest("کلید تنظیم مجاز نیست: " + key);
    await setSetting(key, String(value).slice(0, 40));
  }
  await audit({ actorId: user.id, action: "RETARGETING_SETTINGS_UPDATED", entity: "SystemSetting", meta: { keys: Object.keys(patch) } });
  return { ok: true, settings: await getRetargetingSettings() };
}

export async function listCampaigns(user: SafeUser) {
  requireSuperAdmin(user);
  return adminListCampaigns();
}

export async function listAudiencesForAdmin(user: SafeUser) {
  requireSuperAdmin(user);
  return listAudiences();
}

export async function listTemplatesForAdmin(user: SafeUser) {
  requireSuperAdmin(user);
  return listTemplates();
}

export async function createCampaign(user: SafeUser, data: Record<string, unknown>) {
  requireSuperAdmin(user);
  const campaign = await adminCreateCampaign({
    name: String(data.name ?? ""),
    audienceSlug: String(data.audienceSlug ?? ""),
    templateKey: String(data.templateKey ?? "campaign_generic"),
    channels: Array.isArray(data.channels) ? (data.channels as string[]) : undefined,
    scheduledAt: data.scheduledAt ? String(data.scheduledAt) : null,
    frequencyCapPerDay: Number(data.frequencyCapPerDay ?? 1) || 1,
    createdBy: user.id,
  });
  await audit({ actorId: user.id, action: "RETARGETING_CAMPAIGN_CREATED", entity: "RetargetingCampaign", entityId: campaign.id });
  return { ok: true, campaign };
}

export async function campaignAction(user: SafeUser, action: string, id: string, scheduledAt?: string) {
  requireSuperAdmin(user);
  switch (action) {
    case "start": {
      const result = await runCampaign(id);
      await audit({ actorId: user.id, action: "RETARGETING_CAMPAIGN_RUN", entity: "RetargetingCampaign", entityId: id, meta: result });
      return { ok: true, result };
    }
    case "stop": {
      await adminStopCampaign(id);
      await audit({ actorId: user.id, action: "RETARGETING_CAMPAIGN_STOP", entity: "RetargetingCampaign", entityId: id });
      return { ok: true };
    }
    case "schedule": {
      await adminScheduleCampaign(id, scheduledAt ?? "");
      return { ok: true };
    }
    case "delete": {
      await adminDeleteCampaign(id);
      return { ok: true };
    }
    default:
      throw badRequest("عملیات کمپین نامعتبر است");
  }
}

export async function probeProviders(user: SafeUser) {
  requireSuperAdmin(user);
  const results = await probeAllProviders();
  await audit({ actorId: user.id, action: "RETARGETING_PROBE", entity: "ProviderHealth" });
  return { ok: true, results };
}

export async function sendTestPush(user: SafeUser, data: Record<string, unknown>) {
  requireSuperAdmin(user);
  const result = await notifyUser({
    userId: user.id,
    eventKey: "campaign_generic",
    templateKey: "campaign_generic",
    vars: {
      title: String(data.title ?? "پیام آزمایشی بازاریابی هوشمند"),
      body: String(data.body ?? "اگر این پیام را می‌بینید، اتصال ارائه‌دهنده فعال است."),
      url: "/",
    },
    channels: ["PUSH", "IN_APP"],
    dedupeWindow: "daily",
  });
  await audit({ actorId: user.id, action: "RETARGETING_TEST_SEND", entity: "RetargetingDelivery", meta: result });
  return { ok: true, result };
}

export async function cleanupSubscriptions(user: SafeUser) {
  requireSuperAdmin(user);
  const result = await sweepRetargetingData();
  await audit({ actorId: user.id, action: "RETARGETING_SWEEP", entity: "PushSubscription", meta: result });
  return { ok: true, result };
}

export async function revokeUserConsent(user: SafeUser, consentId: string) {
  requireSuperAdmin(user);
  const row = await db.retargetingConsent.findUnique({ where: { id: consentId } });
  if (!row?.userId) throw badRequest("این رضایت به حساب کاربری متصل نیست");
  await revokeConsent(row.userId);
  await audit({ actorId: user.id, action: "RETARGETING_CONSENT_REVOKED", entity: "RetargetingConsent", entityId: consentId });
  return { ok: true };
}

export async function grantUserConsent(user: SafeUser, userId: string) {
  requireSuperAdmin(user);
  const target = await db.user.findUnique({ where: { id: userId } });
  if (!target) throw badRequest("کاربر یافت نشد");
  await grantConsent({ userId });
  await audit({ actorId: user.id, action: "RETARGETING_CONSENT_GRANTED", entity: "RetargetingConsent", entityId: userId });
  return { ok: true };
}

export async function recordAdminEvent(user: SafeUser, name: string, props?: Record<string, unknown>) {
  requireSuperAdmin(user);
  const id = await recordEvent({ name, userId: user.id, props, channel: "ADMIN" });
  return { ok: true, id };
}
