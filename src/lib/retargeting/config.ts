import { getSetting } from "@/server/settings";
import { PUSH_PROVIDERS, type PushProviderId } from "./types";
import {
  envDefaultProvider,
  fcmClientConfigured,
  fcmConfigured,
  fcmServerConfigured,
  getWebpushPublicKey,
  onesignalConfigured,
  publicClientConfig,
  webpushConfigured,
} from "./env";

/**
 * Smart Retargeting runtime configuration — merges Admin settings
 * (SystemSetting) with deployment env vars. The pure env-capability helpers
 * live in ./env.ts; everything here that needs the database stays server-side.
 *
 * Security model:
 *  - VAPID private key, Firebase service account and OneSignal REST key are
 *    read from ENV ONLY. They never enter the database and never leave the
 *    server (public keys are exposed through /api/retargeting/config).
 *  - Everything this module returns is capability booleans + public values.
 */

/**
 * Retargeting settings defaults — kept HERE (not in server/settings.ts) so
 * the retargeting stack stays one self-contained, additive module. The
 * stored SystemSetting value always wins over these defaults.
 */
export const RETARGETING_SETTING_DEFAULTS: Record<string, string> = {
  // Active Web Push provider, switchable from Admin without redeploy:
  // "webpush" = native VAPID (zero-cost default, no external account)
  // "fcm" = Firebase Cloud Messaging (needs service account + web config env)
  // "onesignal" = OneSignal (needs app id + REST key; free-plan capped)
  // "disabled" = Web Push fully off; Telegram/Bale/in-app unaffected
  "retargeting.pushProvider": "webpush",
  "retargeting.pushEnabled": "true",
  // Anonymous (logged-out) push subscriptions: only when explicitly enabled,
  // and always behind a consent row — see consent-service.ts.
  "retargeting.anonymousPush": "false",
  // User-directed Telegram/Bale notifications reuse the existing bot
  // integrations (token/webhook live in BotProviderConfig); these toggles
  // switch the retargeting usage per messenger independently.
  "retargeting.telegramEnabled": "true",
  "retargeting.baleEnabled": "true",
  "retargeting.inAppEnabled": "true",
  // Max retargeting notifications per user per Tehran day.
  "retargeting.frequencyCapPerDay": "3",
  // Self-managed scheduler (scheduled campaigns + sweeps), Tehran window.
  "retargeting.schedulerEnabled": "true",
  "retargeting.schedulerHour": "9",
  "retargeting.schedulerMinute": "25",
};

async function getRtSetting(key: string): Promise<string | null> {
  const stored = await getSetting(key);
  return stored ?? RETARGETING_SETTING_DEFAULTS[key] ?? null;
}

async function getRtSettingNumber(key: string, fallback = 0): Promise<number> {
  const v = await getRtSetting(key);
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export type RetargetingSettings = {
  pushProviderSetting: PushProviderId; // what the admin selected
  activePushProvider: PushProviderId | null; // what can actually run now
  pushEnabled: boolean;
  anonymousPush: boolean;
  telegramEnabled: boolean;
  baleEnabled: boolean;
  inAppEnabled: boolean;
  frequencyCapPerDay: number;
  schedulerEnabled: boolean;
  schedulerHour: number;
  schedulerMinute: number;
};

function normalizeProvider(raw: string | undefined | null): PushProviderId {
  const value = (raw ?? "").trim().toLowerCase();
  return (PUSH_PROVIDERS as string[]).includes(value) ? (value as PushProviderId) : "webpush";
}

// Re-exported for the admin dashboard / config API (single import surface).
export {
  webpushConfigured,
  fcmServerConfigured,
  fcmClientConfigured,
  fcmConfigured,
  onesignalConfigured,
  getWebpushPublicKey,
  publicClientConfig,
};

/**
 * Resolve the ACTIVE Web Push provider: the admin setting wins, but a
 * provider whose credentials are missing is auto-downgraded so the site
 * keeps working with zero configuration (webpush is the zero-cost default).
 */
export async function resolveActivePushProvider(): Promise<PushProviderId | null> {
  const setting = normalizeProvider(await getRtSetting("retargeting.pushProvider"));
  if (setting === "disabled") return null;
  if (setting === "fcm" && fcmConfigured()) return "fcm";
  if (setting === "onesignal" && onesignalConfigured()) return "onesignal";
  if (setting === "webpush" && webpushConfigured()) return "webpush";
  // selected provider is not usable → fall back to the first usable one
  if (setting !== "webpush" && webpushConfigured()) return "webpush";
  if (setting !== "fcm" && fcmConfigured()) return "fcm";
  if (setting !== "onesignal" && onesignalConfigured()) return "onesignal";
  return null;
}

async function settingBool(key: string): Promise<boolean> {
  return (await getRtSetting(key)) === "true";
}

export async function getRetargetingSettings(): Promise<RetargetingSettings> {
  return {
    pushProviderSetting: normalizeProvider(await getRtSetting("retargeting.pushProvider")),
    activePushProvider: await resolveActivePushProvider(),
    pushEnabled: await settingBool("retargeting.pushEnabled"),
    anonymousPush: await settingBool("retargeting.anonymousPush"),
    telegramEnabled: await settingBool("retargeting.telegramEnabled"),
    baleEnabled: await settingBool("retargeting.baleEnabled"),
    inAppEnabled: await settingBool("retargeting.inAppEnabled"),
    frequencyCapPerDay: await getRtSettingNumber("retargeting.frequencyCapPerDay", 3),
    schedulerEnabled: await settingBool("retargeting.schedulerEnabled"),
    schedulerHour: await getRtSettingNumber("retargeting.schedulerHour", 9),
    schedulerMinute: await getRtSettingNumber("retargeting.schedulerMinute", 25),
  };
}
