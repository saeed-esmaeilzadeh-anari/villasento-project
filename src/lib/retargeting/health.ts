import { db } from "@/lib/db";
import { getRetargetingSettings, publicClientConfig } from "./config";
import { ONESIGNAL_FREE_PLAN_NOTES, oneSignalProvider } from "./providers/onesignal";
import { fcmProvider } from "./providers/fcm";
import { webPushProvider } from "./providers/webpush";
import { probeMessenger } from "./messenger-link";
import type { BotProvider } from "@/server/bots/types";

/**
 * Provider health monitor — admin-facing status of every provider:
 * configuration presence (no secret values), DB-level activity counters and
 * on-demand connectivity probes. The probe results are the "Iran network
 * test" tool the deployment guide relies on.
 */

export type ProviderStatus = {
  id: string;
  label: string;
  channel: string;
  configured: boolean;
  enabled: boolean;
  activeSubs?: number;
  boundChats?: number;
  lastOkAt?: string | null;
  lastError?: string | null;
};

async function providerStatuses(): Promise<ProviderStatus[]> {
  const settings = await getRetargetingSettings();
  const [webSubs, fcmSubs, onesignalSubs, tgChats, baleChats, tgConfig, baleConfig] = await Promise.all([
    db.pushSubscription.count({ where: { provider: "WEBPUSH", isActive: true } }),
    db.pushSubscription.count({ where: { provider: "FCM", isActive: true } }),
    db.pushSubscription.count({ where: { provider: "ONESIGNAL", isActive: true } }),
    db.botChatBinding.count({ where: { provider: "TELEGRAM", status: "ACTIVE" } }),
    db.botChatBinding.count({ where: { provider: "BALE", status: "ACTIVE" } }),
    db.botProviderConfig.findUnique({ where: { provider: "TELEGRAM" } }),
    db.botProviderConfig.findUnique({ where: { provider: "BALE" } }),
  ]);

  return [
    {
      id: "webpush", label: webPushProvider.label, channel: "PUSH",
      configured: webPushProvider.isConfigured(), enabled: settings.pushEnabled && settings.activePushProvider === "webpush",
      activeSubs: webSubs,
    },
    {
      id: "fcm", label: fcmProvider.label, channel: "PUSH",
      configured: fcmProvider.isConfigured(), enabled: settings.pushEnabled && settings.activePushProvider === "fcm",
      activeSubs: fcmSubs,
    },
    {
      id: "onesignal", label: oneSignalProvider.label, channel: "PUSH",
      configured: oneSignalProvider.isConfigured(), enabled: settings.pushEnabled && settings.activePushProvider === "onesignal",
      activeSubs: onesignalSubs,
    },
    {
      id: "telegram", label: "تلگرام", channel: "TELEGRAM",
      configured: !!tgConfig?.tokenEnc, enabled: settings.telegramEnabled,
      boundChats: tgChats, lastOkAt: tgConfig?.lastOkAt?.toISOString() ?? null, lastError: tgConfig?.lastError ?? null,
    },
    {
      id: "bale", label: "بله", channel: "BALE",
      configured: !!baleConfig?.tokenEnc, enabled: settings.baleEnabled,
      boundChats: baleChats, lastOkAt: baleConfig?.lastOkAt?.toISOString() ?? null, lastError: baleConfig?.lastError ?? null,
    },
  ];
}

/** Full admin dashboard payload (no secrets). */
export async function retargetingOverview() {
  const settings = await getRetargetingSettings();
  const [providers, campaigns, deliveries, events, consents, prefs] = await Promise.all([
    providerStatuses(),
    db.retargetingCampaign.findMany({ orderBy: { createdAt: "desc" }, take: 25 }),
    db.retargetingDelivery.groupBy({ by: ["status"], _count: { _all: true } }),
    db.retargetingEvent.groupBy({ by: ["name"], _count: { _all: true } }),
    db.retargetingConsent.count({ where: { revokedAt: null } }),
    db.notificationPreference.count(),
  ]);
  return {
    settings,
    clientConfig: publicClientConfig(),
    providers,
    onesignalFreePlanNotes: ONESIGNAL_FREE_PLAN_NOTES,
    campaigns,
    deliveryStats: deliveries.map((d) => ({ status: d.status, count: d._count._all })),
    eventStats: events.map((e) => ({ name: e.name, count: e._count._all })),
    consents,
    preferenceUsers: prefs,
  };
}

/** On-demand connectivity probes (admin action, not automatic). */
export async function probeAllProviders(): Promise<Record<string, { ok: boolean; detail: string }>> {
  const results: Record<string, { ok: boolean; detail: string }> = {};
  const [web, fcm, os, tg, bl] = await Promise.all([
    webPushProvider.probe(),
    fcmProvider.probe(),
    oneSignalProvider.probe(),
    probeMessenger("TELEGRAM" as BotProvider),
    probeMessenger("BALE" as BotProvider),
  ]);
  results.webpush = web;
  results.fcm = fcm;
  results.onesignal = os;
  results.telegram = tg;
  results.bale = bl;
  return results;
}
