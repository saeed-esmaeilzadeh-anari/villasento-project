import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { isAdmin } from "@/server/services/properties";
import { priceLabelOf } from "@/server/services/assistant";
import { forbidden, badRequest, notFound } from "@/server/http";
import { tehranDayKey } from "@/server/seo-autopilot/schedule";
import type { SafeUser } from "@/server/session";
import { aiAssistantChat } from "@/server/services/assistant";
import { getGrowthSetting } from "./settings";
import { enqueueDirect } from "@/server/bots/direct";
import { isBotProvider, type BotProvider } from "@/server/bots/types";

/**
 * Real traffic acquisition tools for the AI Growth Engine (task §6).
 *
 * Honest rules:
 *  - Share links append REAL UTM parameters; clicks are counted AGGREGATED at
 *    the /go/[code] redirect (no IP, no fingerprint, no raw hit rows, no PII).
 *  - Social post drafts are generated from the real listing row (real title,
 *    real area, real price label, real code); AI is best-effort and the
 *    deterministic text always works. Nothing is auto-published.
 *  - Telegram/Bale publishing goes through the EXISTING durable bots outbox
 *    and only to chat ids the administrator explicitly configured. No fake
 *    clicks or visits are ever generated.
 */

const SHARE_CODE_BYTES = 6;

function normalizeUrl(raw: string): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) throw badRequest("نشانی هدف الزامی است");
  const origin = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/+$/, "");
  const url = trimmed.startsWith("/") ? `${origin}${trimmed}` : trimmed;
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("protocol");
    return parsed.toString();
  } catch {
    throw badRequest("نشانی هدف معتبر نیست");
  }
}

/** Pure UTM builder (deterministic; existing params are preserved). */
export function buildUtmUrl(
  targetUrl: string,
  utm: { source?: string; medium?: string; campaign?: string; content?: string; term?: string }
): string {
  const url = new URL(targetUrl);
  if (utm.source) url.searchParams.set("utm_source", utm.source.slice(0, 64));
  if (utm.medium) url.searchParams.set("utm_medium", utm.medium.slice(0, 64));
  if (utm.campaign) url.searchParams.set("utm_campaign", utm.campaign.slice(0, 64));
  if (utm.content) url.searchParams.set("utm_content", utm.content.slice(0, 64));
  if (utm.term) url.searchParams.set("utm_term", utm.term.slice(0, 64));
  return url.toString();
}

export function buildShareLinkUrl(code: string): string {
  const origin = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/+$/, "");
  return `${origin}/go/${code}`;
}

type ShareUtmValues = {
  source: string;
  medium: string;
  campaign: string;
  content: string;
  term: string;
};

/** Map URL-facing UTM names to the exact Prisma GrowthShareLink column names. */
export function toGrowthShareLinkUtmFields(utm: ShareUtmValues) {
  return {
    utmSource: utm.source,
    utmMedium: utm.medium,
    utmCampaign: utm.campaign,
    utmContent: utm.content,
    utmTerm: utm.term,
  };
}

/** Create a tracked share link (administrator action). */
export async function createShareLink(
  user: Pick<SafeUser, "role" | "id">,
  input: {
    propertyId?: string | null;
    targetUrl?: string;
    channel?: string;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    utmContent?: string;
    utmTerm?: string;
    label?: string;
  }
) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");

  let targetUrl = input.targetUrl ?? "";
  if (input.propertyId) {
    const property = await db.property.findUnique({
      where: { id: input.propertyId },
      select: { id: true, slug: true, status: true },
    });
    if (!property || property.status !== "PUBLISHED") {
      throw badRequest("آگهی منتشرشده‌ای با این شناسه پیدا نشد");
    }
    targetUrl = `/property/${property.slug ?? property.id}`;
  }
  const normalized = normalizeUrl(targetUrl);

  const utm = {
    source: (input.utmSource ?? input.channel ?? "share").slice(0, 64),
    medium: (input.utmMedium ?? "social").slice(0, 64),
    campaign: (input.utmCampaign ?? "vilasento-share").slice(0, 64),
    content: (input.utmContent ?? "").slice(0, 64),
    term: (input.utmTerm ?? "").slice(0, 64),
  };

  let code = randomBytes(SHARE_CODE_BYTES).toString("base64url").replace(/[-_]/g, "a");
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const clash = await db.growthShareLink.findUnique({ where: { code } });
    if (!clash) break;
    code = randomBytes(SHARE_CODE_BYTES).toString("base64url").replace(/[-_]/g, "a");
  }

  const link = await db.growthShareLink.create({
    data: {
      code,
      propertyId: input.propertyId ?? null,
      targetUrl: normalized,
      channel: (input.channel ?? "LINK").slice(0, 32),
      ...toGrowthShareLinkUtmFields(utm),
      label: (input.label ?? "").slice(0, 120),
      createdBy: user.id,
    },
  });
  return { link, shareUrl: buildShareLinkUrl(link.code), finalUrl: buildUtmUrl(normalized, utm) };
}

export async function listShareLinks(user: Pick<SafeUser, "role">, take = 50) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  return db.growthShareLink.findMany({
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true, code: true, propertyId: true, targetUrl: true, channel: true,
      utmSource: true, utmMedium: true, utmCampaign: true, label: true,
      clickCount: true, lastClickAt: true, createdAt: true,
    },
  });
}

/** Resolve + count a /go/[code] click (public; aggregated, no PII). */
export async function resolveShareClick(code: string): Promise<string | null> {
  const link = await db.growthShareLink.findUnique({ where: { code } });
  if (!link) return null;
  const day = tehranDayKey(new Date());
  // Two short writes (per-row windows, same pattern as the rest of the engine).
  await db.growthShareLink.update({
    where: { id: link.id },
    data: { clickCount: { increment: 1 }, lastClickAt: new Date() },
  }).catch(() => {});
  await db.growthCampaignDaily.upsert({
    where: { linkId_day: { linkId: link.id, day } },
    create: { linkId: link.id, day, clicks: 1 },
    update: { clicks: { increment: 1 } },
  }).catch(() => {});
  return buildUtmUrl(link.targetUrl, {
    source: link.utmSource,
    medium: link.utmMedium,
    campaign: link.utmCampaign,
    content: link.utmContent,
    term: link.utmTerm,
  });
}

// ── Social post drafts (from real listing data) ─────────────────────────────

function deterministicSharePost(p: {
  title: string; code: string; type: string; transactionType: string;
  salePrice: number | null; rahnAmount: number | null; rentAmount: number | null;
  city: string | null; regionName: string | null; bedrooms: number; shareUrl: string;
}): string {
  const area = p.regionName ?? p.city ?? "مشهد";
  const price = priceLabelOf({
    transactionType: p.transactionType,
    salePrice: p.salePrice,
    rahnAmount: p.rahnAmount,
    rentAmount: p.rentAmount,
  });
  return (
    `🏡 ${p.title}\n` +
    `📍 ${area} | کد آگهی: ${p.code}\n` +
    `🛏 ${p.bedrooms} خواب | ${price}\n\n` +
    `مشخصات کامل، عکس‌ها و تماس مستقیم:\n${p.shareUrl}\n\n` +
    `ویلاسنتو | آگهی‌های واقعی املاک و اقامتگاه`
  );
}

/** Generate a share post for a real published listing (admin action). */
export async function generateSocialPost(
  user: Pick<SafeUser, "id" | "role">,
  propertyId: string,
  shareUrl?: string
): Promise<{ text: string; aiEnhanced: boolean; shareUrl: string }> {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  const property = await db.property.findUnique({
    where: { id: propertyId },
    select: {
      id: true, code: true, title: true, type: true, transactionType: true,
      salePrice: true, rahnAmount: true, rentAmount: true, bedrooms: true,
      city: { select: { name: true } }, region: { select: { name: true } },
      slug: true, status: true,
    },
  });
  if (!property || property.status !== "PUBLISHED") {
    throw badRequest("آگهی منتشرشده‌ای با این شناسه پیدا نشد");
  }
  let linkUrl = shareUrl ?? "";
  if (!linkUrl) {
    const created = await createShareLink(user, {
      propertyId,
      channel: "LINK",
      utmSource: "share",
      utmMedium: "social",
      utmCampaign: "listing-share",
    });
    linkUrl = created.shareUrl;
  }

  const real = {
    title: property.title,
    code: property.code,
    type: property.type,
    transactionType: property.transactionType,
    salePrice: property.salePrice,
    rahnAmount: property.rahnAmount,
    rentAmount: property.rentAmount,
    city: property.city?.name ?? null,
    regionName: property.region?.name ?? null,
    bedrooms: property.bedrooms,
    shareUrl: linkUrl,
  };
  const deterministic = deterministicSharePost(real);

  // AI polish — same provider, evidence-bound prompt, honest fallback.
  try {
    const evidence =
      `عنوان: ${real.title}\nکد: ${real.code}\nمنطقه: ${real.regionName ?? real.city ?? "—"}\n` +
      `نوع: ${real.type}\nقیمت واقعی: ${deterministic.split("\n")[2] ?? ""}`;
    const text = await aiAssistantChat(
      "تو کپی‌رایتر فارسی ویلاسنتو هستی. فقط بر اساس داده‌های واقعی پست شبکهٔ اجتماعی بنویس؛ هیچ عدد، قیمت یا ادعایی از خودت نساز. حداکثر ۵ خط + لینک.",
      evidence + "\nلینک واقعی آگهی: " + linkUrl + "\nیک پست کوتاه جذاب بنویس و لینک را عیناً آخر پست بیاور."
    );
    if (text && text.includes(linkUrl) && text.length < 700 && text.length > 40) {
      return { text: text.trim(), aiEnhanced: true, shareUrl: linkUrl };
    }
  } catch {
    /* deterministic text below */
  }
  return { text: deterministic, aiEnhanced: false, shareUrl: linkUrl };
}

// ── Telegram / Bale publishing (existing bots outbox) ────────────────────────

/** Queue a share post for a configured channel (explicit administrator action). */
export async function publishPostToChannel(
  user: Pick<SafeUser, "role">,
  input: { provider: string; text: string }
) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  if (!isBotProvider(input.provider)) throw badRequest("سرویس پیام‌رسان نامعتبر است");
  const provider = input.provider as BotProvider;
  const chatId = (await getGrowthSetting(
    provider === "TELEGRAM" ? "growthEngine.publish.telegramChatId" : "growthEngine.publish.baleChatId"
  )).trim();
  if (!chatId) {
    throw badRequest(
      `شناسهٔ کانال ${provider === "TELEGRAM" ? "تلگرام" : "بله"} تنظیم نشده است؛ ابتدا در بخش ارتباطات و ربات‌ها ربات را متصل و شناسهٔ کانال را وارد کنید`
    );
  }
  const text = (input.text ?? "").trim().slice(0, 3500);
  if (!text) throw badRequest("متن پست خالی است");

  await enqueueDirect({
    provider,
    chatId,
    message: { text },
    dedupeKey: `growth-post:${Date.now()}:${randomBytes(4).toString("hex")}`,
  });
  return { queued: true, provider, chatIdMasked: chatId.slice(0, 4) + "•••" };
}

/** Campaign performance: per-link totals + per-day clicks (real aggregates). */
export async function campaignStats(user: Pick<SafeUser, "role">, days = 30) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  const links = await db.growthShareLink.findMany({
    orderBy: { clickCount: "desc" },
    take: 20,
    select: { id: true, label: true, channel: true, utmSource: true, utmCampaign: true, clickCount: true, propertyId: true, createdAt: true },
  }).catch(() => []);
  // growthCampaignDaily.day uses the Tehran calendar day — keep the rolling
  // window on the same convention so evening clicks are never cut off.
  const since = tehranDayKey(new Date(Date.now() - days * 24 * 60 * 60_000));
  const daily = await db.growthCampaignDaily.findMany({
    where: { day: { gte: since } },
    orderBy: { day: "asc" },
  }).catch(() => [] as { day: string; clicks: number }[]);
  const byDay = new Map<string, number>();
  for (const row of daily) byDay.set(row.day, (byDay.get(row.day) ?? 0) + row.clicks);
  const perLink = await db.growthCampaignDaily.groupBy({
    by: ["linkId"],
    where: { day: { gte: since } },
    _sum: { clicks: true },
  }).catch(() => [] as { linkId: string; _sum: { clicks: number | null } }[]);
  const sumByLink = new Map<string, number>();
  for (const row of perLink) sumByLink.set(row.linkId, row._sum.clicks ?? 0);
  return {
    links: links.map((l) => ({ ...l, clicksInRange: sumByLink.get(l.id) ?? 0 })),
    daily: [...byDay.entries()].map(([day, clicks]) => ({ day, clicks })).sort((a, b) => a.day.localeCompare(b.day)),
    totalClicksInRange: [...byDay.values()].reduce((a, b) => a + b, 0),
  };
}
