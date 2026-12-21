import { db } from "@/lib/db";

/** Central system settings with sensible defaults (commission, penalties, OTP demo mode…) */
export const SETTING_DEFAULTS: Record<string, string> = {
  // ── General / brand ──
  "commission.rate": "0.12", // 12% platform commission
  "booking.holdMinutes": "30", // temporary hold while paying
  "site.name": "ویلاسنتو",
  "site.nameEn": "VillaSento",
  "site.supportPhone": "09356966365",
  "site.email": "info@vilasento.ir",
  "site.address": "تهران، ایران",
  "site.workingHours": "شنبه تا پنجشنبه ۹ تا ۱۸",

  // ── SEO ──
  "seo.defaultTitle": "",
  "seo.defaultDescription": "",
  "seo.keywords": "",
  "seo.googleVerification": "",
  "seo.ogImage": "/og-cover.png",
  // AI SEO Autopilot is auto-activated on fresh installs; an administrator can
  // still pause it explicitly from the dashboard (stored value wins).
  "seoAutopilot.enabled": "true",
  "seoAutopilot.autoFix": "true",
  "seoAutopilot.maxUrls": "100",
  "seoAutopilot.cronExpression": "15 3 * * *",

  // ── Contact / social (only filled with real accounts) ──
  "site.whatsapp": "",
  "site.telegram": "",
  "site.instagram": "",

  // ── Listings ──
  "listing.validityDays": "60",
  "listing.maxImages": "12",
  "listing.pageSize": "12",
  "listing.requireApproval": "true", // false → submitted listings publish immediately
  "listing.showPhone": "true", // false → show official support phone instead of poster phone
  "listing.featuredEnabled": "true",

  "upload.videoMaxSizeMB": "50",

  // ── Appearance / theme ──
  "appearance.defaultMode": "auto", // auto | light | dark (per-user override still wins)

  // ── Map / provider ──
  // The map engine stays provider-independent: an administrator can pin the
  // tile vendor from the dashboard (Settings → نقشه) or leave "auto".
  "map.provider": "auto", // auto | openfreemap | neshan | osm-raster
  "map.neshanKey": "", // Neshan Web key — public browser key by design, optional
  "map.lightStyleUrl": "", // empty → engine default (OpenFreeMap positron)
  "map.darkStyleUrl": "", // empty → engine default (OpenFreeMap dark)
  "map.rtlPluginUrl": "", // empty → engine default (jsdelivr RTL plugin)
  "map.centerLat": "36.5214", // default viewport when a map has no anchor of its own
  "map.centerLng": "59.3925",
  "map.zoom": "12",

  // ── Notifications ──
  "notify.adminNewListing": "true", // notify admins when a listing is submitted
  "notify.listingStatus": "true", // notify owner on status change

  // ── Security ──
  "security.sessionMaxAgeDays": "30",
  "security.passwordMinLength": "6",

  "cancelPolicy.FLEXIBLE": JSON.stringify([
    { untilDays: 1, percent: 0 }, { untilDays: 0, percent: 30 },
  ]),
  "cancelPolicy.MODERATE": JSON.stringify([
    { untilDays: 3, percent: 0 }, { untilDays: 1, percent: 30 }, { untilDays: 0, percent: 60 },
  ]),
  "cancelPolicy.STRICT": JSON.stringify([
    { untilDays: 7, percent: 0 }, { untilDays: 2, percent: 50 }, { untilDays: 0, percent: 100 },
  ]),
  "sms.demoMode": "true", // server-side only; the OTP code is NEVER returned to the frontend
  "site.demoMode": "true", // DEMO_MODE env overrides; controls demo hints in UI
};

export async function getSetting(key: string): Promise<string | null> {
  const row = await db.systemSetting.findUnique({ where: { key } });
  return row?.value ?? SETTING_DEFAULTS[key] ?? null;
}

export async function getSettingNumber(key: string, fallback = 0): Promise<number> {
  const v = await getSetting(key);
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export async function setSetting(key: string, value: string) {
  await db.systemSetting.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  });
}

export async function getAllSettings(): Promise<Record<string, string>> {
  const rows = await db.systemSetting.findMany();
  const out: Record<string, string> = { ...SETTING_DEFAULTS };
  for (const r of rows) out[r.key] = r.value;
  return out;
}

export type CancelTier = { untilDays: number; percent: number };

export async function getCancelPolicy(policy: string): Promise<CancelTier[]> {
  const raw = await getSetting(`cancelPolicy.${policy}`);
  try {
    const parsed = JSON.parse(raw || "[]") as CancelTier[];
    if (Array.isArray(parsed) && parsed.length) return parsed;
  } catch { /* fallthrough */ }
  return [{ untilDays: 2, percent: 50 }];
}
