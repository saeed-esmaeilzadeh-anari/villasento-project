import { getSetting, setSetting } from "@/server/settings";

/**
 * AI Growth Engine settings.
 *
 * Stored in the shared SystemSetting table, but with growth-scoped defaults
 * kept HERE so the shared settings module stays untouched (additive policy:
 * the growth engine owns its keys; other modules are never modified).
 *
 * Keys mirror the SEO Autopilot conventions:
 *  - the engine is enabled by default on fresh installs,
 *  - an explicit administrator value always wins,
 *  - scheduled jobs are honest: when prerequisites (a connected Google
 *    account) are missing, the job records "skipped/unavailable" instead of
 *    inventing anything.
 */

export const GROWTH_SETTING_DEFAULTS: Record<string, string> = {
  "growthEngine.enabled": "true",
  // Scheduled Search Console sync window (Asia/Tehran, HH:MM). 04:05 keeps a
  // safe distance from the SEO Autopilot's 03:15 window on small cPanel hosts.
  "growthEngine.syncWindowTehran": "04:05",
  // Weekly report day-of-week, JS getUTCDay() numbering (0=Sunday … 4=Thursday
  // … 6=Saturday). 4 = پنجشنبه, the end of the Iranian working week. The
  // scheduler compares this value against getUTCDay() of the Tehran calendar
  // day, so 4 really runs on Thursday.
  "growthEngine.weeklyReportTehranWeekday": "4",
  "growthEngine.weeklyReportWindowTehran": "04:35",
  // Sync depth (Search Console API allows up to 16 months; bounded here).
  "growthEngine.syncDaysBack": "90",
  // Bounded keyword opportunities kept per analysis run.
  "growthEngine.maxOpportunitiesPerRun": "40",
  // Content drafts are never generated in bulk; a bounded, admin-approved flow.
  "growthEngine.maxContentDraftsPerRun": "2",
  "growthEngine.schedulerDisabled": "false",
  // Telegram/Bale channel publishing targets (chat ids). Empty = disabled;
  // publishing ALWAYS requires an explicit administrator action.
  "growthEngine.publish.telegramChatId": "",
  "growthEngine.publish.baleChatId": "",
};

export async function getGrowthSetting(key: string): Promise<string> {
  const stored = await getSetting(key).catch(() => null);
  if (stored != null) return stored;
  return GROWTH_SETTING_DEFAULTS[key] ?? "";
}

export async function getGrowthSettingBoolean(key: string, fallback = false): Promise<boolean> {
  const raw = (await getGrowthSetting(key)).trim().toLowerCase();
  if (!raw) return fallback;
  return raw === "true" || raw === "1" || raw === "yes" || raw === "on";
}

export async function getGrowthSettingNumber(key: string, fallback: number): Promise<number> {
  const n = Number((await getGrowthSetting(key)).trim());
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export async function setGrowthSetting(key: string, value: string): Promise<void> {
  await setSetting(key, value);
}

export function isGrowthEngineSettingKey(key: string): boolean {
  return key.startsWith("growthEngine.");
}
