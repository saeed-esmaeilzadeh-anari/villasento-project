import { db } from "@/lib/db";
import { faNum, money, PROPERTY_TYPE_LABELS, TRANSACTION_TYPE_LABELS } from "@/lib/fa";

/**
 * دستیار هوشمند فارسی ویلاسنتو — با RAG روی دیتابیس واقعی و افت‌گون‌سازی کامل.
 *
 * قواعد سخت (طبق Master Prompt):
 *  - هیچ عددی از خودِ مدل ساخته نمی‌شود؛ فقط دادهٔ واقعی آگهی‌های منتشرشده.
 *  - اگر کلید AI تنظیم نباشد یا خطا بدهد، پاسخ قطعی (rule-based) برگردد —
 *    سایت هرگز به‌خاطر دستیار نمی‌شکند.
 *  - سؤال خارج از حوزهٔ املاک/اقامتگاه با مؤدبانه «خارج از حوزه» رد می‌شود.
 */

const AI_TIMEOUT_MS = 12_000;
const MAX_LISTINGS_IN_CONTEXT = 6;

type ParsedIntent = {
  transactionType?: string;
  types: string[];
  maxPrice?: number;
  minBedrooms?: number;
  regionNames: string[];
  isOffTopic: boolean;
};

const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

function normalizeDigits(s: string): string {
  return s
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
}

/** «تا ۲ میلیارد و ۵۰۰ میلیون» / «زیر 5.5 میلیارد» → toman number */
export function parseBudget(text: string): number | undefined {
  const norm = normalizeDigits(text.replace(/،/g, ""));
  let total: number | undefined;
  const re = /(\d+(?:\.\d+)?)\s*(میلیارد|میلیون)/g;
  let m: RegExpExecArray | null;
  let running = 0;
  let seen = false;
  while ((m = re.exec(norm)) !== null) {
    const n = parseFloat(m[1]);
    if (!Number.isFinite(n)) continue;
    running += m[2] === "میلیارد" ? n * 1_000_000_000 : n * 1_000_000;
    seen = true;
  }
  if (seen) total = Math.round(running);
  return total;
}

const TYPE_HINTS: { re: RegExp; key: string }[] = [
  { re: /باغ\s*ویلا|باغویلا/, key: "GARDEN_VILLA" },
  { re: /ویلا(?!‌)/, key: "VILLA" },
  { re: /باغ(?!‌)/, key: "GARDEN" },
  { re: /آپارتمان|اپارتمان/, key: "APARTMENT" },
  { re: /زمین|کلنگی/, key: "LAND" },
  { re: /خانه\s*ویلایی|خانه\b/, key: "HOUSE" },
];

const TT_HINTS: { re: RegExp; key: string }[] = [
  { re: /اجاره\s*روزانه|اقامت|رزرو|شبانه|سوئیت|مهمانپذیر/, key: "STAY" },
  { re: /فروش|خرید|میخرم|می‌خرم/, key: "SALE" },
  { re: /رهن\s*و\s*اجاره|رهن\s*کامل/, key: "RAHN" },
  { re: /اجاره\s*ماهانه/, key: "RENT" },
  { re: /رهن/, key: "RAHN" },
];

const OFF_TOPIC = /(هوا|آب\s*و\s*هوا|کریست|فوتبال|دوست\s*دختر|شعر|جوک|دانستنی|معنی\s*کلمه|ترجمه|ریاضی|فیزیک|سلام\s*دستیار\s*(گوگل|هوش\s*مصنوعی))|کد\s*نویسی|برنامه\s*نویسی|پایتون|جاوا/;

export function parseIntent(message: string, regionNames: string[]): ParsedIntent {
  const text = message.trim();
  const intent: ParsedIntent = { types: [], regionNames: [], isOffTopic: false };
  if (!text) return intent;
  for (const h of TYPE_HINTS) if (h.re.test(text)) intent.types.push(h.key);
  for (const h of TT_HINTS) if (h.re.test(text)) { intent.transactionType = h.key; break; }
  const budget = parseBudget(text);
  if (budget != null) intent.maxPrice = budget;
  const bedMatch = normalizeDigits(text).match(/(\d+)\s*(خواب|اتاق|اتاق\s*خواب)/);
  if (bedMatch) intent.minBedrooms = Number(bedMatch[1]) || undefined;
  const lower = text.toLowerCase();
  for (const name of regionNames) {
    if (name.length < 3) continue;
    if (text.includes(name) || lower.includes(name.toLowerCase())) {
      intent.regionNames.push(name);
      continue;
    }
    // word-level match: «سنتو» must match region «جاده سنتو»
    const words = name.split(/\s+/).filter((w) => w.length >= 3);
    if (words.some((w) => text.includes(w) || lower.includes(w.toLowerCase()))) {
      intent.regionNames.push(name);
    }
  }
  intent.isOffTopic = OFF_TOPIC.test(text);
  return intent;
}

export type AssistantListing = {
  id: string; code: string; title: string;
  url: string; typeLabel: string; ttLabel: string;
  city: string | null; priceLabel: string; bedrooms: number;
};

export function priceLabelOf(p: { transactionType: string; salePrice: number | null; rahnAmount: number | null; rentAmount: number | null }): string {
  if (p.transactionType === "SALE") return p.salePrice != null ? money(p.salePrice) + " تومان" : "توافقی";
  if (p.transactionType === "RAHN") {
    const r = p.rentAmount ? " + اجارهٔ " + money(p.rentAmount) : "";
    return p.rahnAmount != null ? "رهن " + money(p.rahnAmount) + r : "توافقی";
  }
  return p.rentAmount != null ? money(p.rentAmount) + " تومان / شب" : "توافقی";
}

/** Real RAG retrieval — only PUBLISHED rows, no fabricated numbers. */
export async function retrieveListings(intent: ParsedIntent, limit = MAX_LISTINGS_IN_CONTEXT): Promise<AssistantListing[]> {
  const where: Record<string, unknown> = { status: "PUBLISHED" };
  if (intent.transactionType) where.transactionType = intent.transactionType;
  if (intent.types.length) where.type = { in: intent.types };
  if (intent.minBedrooms) where.bedrooms = { gte: intent.minBedrooms };
  if (intent.regionNames.length) {
    const regions = await db.region.findMany({
      where: { name: { in: intent.regionNames }, isActive: true },
      select: { id: true },
    });
    if (regions.length) where.regionId = { in: regions.map((r) => r.id) };
  }
  const priceConds: unknown[] = [];
  if (intent.maxPrice != null) {
    priceConds.push(
      { transactionType: "SALE", salePrice: { lte: intent.maxPrice } },
      { transactionType: "RAHN", rahnAmount: { lte: intent.maxPrice } },
      { transactionType: "RENT", rentAmount: { lte: intent.maxPrice } },
      { transactionType: "STAY", rentAmount: { lte: intent.maxPrice } },
    );
  }
  const finalWhere = priceConds.length ? { AND: [where, { OR: priceConds }] } : where;
  const rows = await db.property.findMany({
    where: finalWhere,
    orderBy: [{ isFeatured: "desc" }, { createdAt: "desc" }],
    take: limit,
    select: {
      id: true, code: true, slug: true, title: true, type: true, transactionType: true,
      salePrice: true, rahnAmount: true, rentAmount: true, bedrooms: true,
      city: { select: { name: true } }, region: { select: { name: true } },
    },
  });
  return rows.map((p) => ({
    id: p.id,
    code: p.code,
    title: p.title,
    url: (p.transactionType === "STAY" ? "/stay/" : "/property/") + encodeURIComponent(p.slug ?? p.id),
    typeLabel: PROPERTY_TYPE_LABELS[p.type] ?? p.type,
    ttLabel: TRANSACTION_TYPE_LABELS[p.transactionType] ?? p.transactionType,
    city: p.region?.name ?? p.city?.name ?? null,
    priceLabel: priceLabelOf(p),
    bedrooms: p.bedrooms,
  }));
}

// ───────────────────── AI layer (graceful) ─────────────────────

let zaiInstance: unknown | null = null;
let zaiFailed = false;

type ZaiChatCompletion = { choices?: { message?: { content?: string } }[] };
interface ZaiLike {
  chat: {
    completions: {
      create(body: {
        messages: { role: string; content: string }[];
        thinking?: { type: string };
      }): Promise<ZaiChatCompletion>;
    };
  };
}

async function tryZai(): Promise<{ chat: (system: string, user: string) => Promise<string> } | null> {
  if (zaiFailed) return null;
  // Hosts can force the deterministic path (no external AI dependency at all).
  if (process.env.ASSISTANT_AI_DISABLED === "true") {
    zaiFailed = true;
    return null;
  }
  try {
    const mod = await import("z-ai-web-dev-sdk");
    if (!zaiInstance) zaiInstance = await (mod.default as unknown as { create: () => Promise<unknown> }).create();
    const inst = zaiInstance as unknown as ZaiLike;
    return {
      chat: async (system, user) => {
        const res = await Promise.race([
          inst.chat.completions.create({
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
            thinking: { type: "disabled" },
          }),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error("AI timeout")), AI_TIMEOUT_MS)),
        ]);
        return res?.choices?.[0]?.message?.content?.trim() ?? "";
      },
    };
  } catch {
    zaiFailed = true; // no key/config on this host → stay in deterministic mode
    return null;
  }
}

const SYSTEM_PROMPT = `تو «دستیار ویلاسنتو» هستی؛ دستیار خرید، فروش، رهن و اجاره و رزرو اقامتگاه در سایت املاک ویلاسنتو (مشهد و حومه).
قواعد الزامی:
۱) فقط از «متن دادهٔ واقعی» زیر برای معرفی ملک و اعداد استفاده کن. هیچ عدد، قیمت یا آگهی‌ای از خودت نساز.
۲) اگر دادهٔ واقعی برای پاسخ کافی نیست، صادقانه بگو و کاربر را به فیلترهای جست‌وجوی سایت راهنمایی کن.
۳) سؤال خارج از حوزهٔ املاک/اقامتگاه را مؤدبانه رد کن و بگو فقط در حوزهٔ ویلاسنتو پاسخ می‌دهی.
۴) پاسخ کوتاه (حداکثر ۸ خط)، فارسی روان، بدون Markdown سنگین؛ برای هر ملک فقط کد آگهی، عنوان کوتاه، محله و قیمت را بگو.
۵) ادعای ضمانت یا مشاورهٔ حقوقی نکن.`;

/**
 * Shared provider accessor for the SEO Autopilot AI layer.
 *
 * Reuses the SAME provider instance, timeout, caching and ASSISTANT_AI_DISABLED
 * configuration as the site assistant — there is exactly one AI configuration
 * system in this project. Returns null when the provider is unavailable so
 * callers fall back to deterministic behaviour.
 */
export async function aiAssistantChat(system: string, user: string): Promise<string | null> {
  const provider = await tryZai();
  if (!provider) return null;
  try {
    const text = await provider.chat(system, user);
    return text || null;
  } catch {
    return null;
  }
}

export type AssistantReply = {
  reply: string;
  items: AssistantListing[];
  degraded: boolean; // true = AI unavailable, deterministic answer
};

export async function assistantReply(message: string): Promise<AssistantReply> {
  const text = (message ?? "").slice(0, 1000);
  const regionNames = (
    await db.region.findMany({ where: { isActive: true }, select: { name: true } }).catch(() => [])
  ).map((r) => r.name);
  const intent = parseIntent(text, regionNames);

  // Small-talk & greetings still get a helpful deterministic intro.
  if (intent.isOffTopic) {
    return {
      reply: "این سؤال خارج از حوزهٔ ویلاسنتو است؛ من فقط در خرید، فروش، رهن و اجاره و رزرو اقامتگاه می‌توانم کمک کنم. مثلاً بنویسید: «ویلا تا ۵ میلیارد در رضویه» یا «اجاره روزانه ویلا با استخر».",
      items: [],
      degraded: false,
    };
  }

  const listings = await retrieveListings(intent);
  const context = listings.length
    ? listings.map((l) =>
        `- کد ${l.code} | ${l.title} | ${l.typeLabel} | ${l.ttLabel}${l.city ? " | " + l.city : ""} | ${l.bedrooms} خواب | ${l.priceLabel}`
      ).join("\n")
    : "(هیچ آگهی هم‌خوانی در دیتابیس واقعی پیدا نشد)";

  const zai = await tryZai();
  if (zai) {
    try {
      const answer = await zai.chat(
        SYSTEM_PROMPT,
        `پیام کاربر: ${text}\n\nمتن دادهٔ واقعی (آگهی‌های منتشرشدهٔ فعلی):\n${context}`
      );
      if (answer) {
        return { reply: answer, items: listings, degraded: false };
      }
    } catch {
      // fall through to deterministic reply
    }
  }

  // Deterministic fallback — honest, useful, no AI.
  if (!listings.length) {
    return {
      reply:
        "الان هیچ آگهی منتشرشده‌ای با این مشخصات پیدا نکردم. پیشنهاد می‌کنم:" +
        "\n• فیلترهای قیمت یا محله را کمی بازتر کنید" +
        "\n• یا در «بازار معکوس» درخواست خود را ثبت کنید تا مالکان و مشاوران ملک هم‌خوان برایتان معرفی کنند." +
        "\nنکته: ویلاسنتو هیچ عدد یا آگهی جعلی نمایش نمی‌دهد؛ همهٔ نتایج از آگهی‌های واقعی منتشرشده می‌آید.",
      items: [],
      degraded: true,
    };
  }
  const lines = listings.map((l) =>
    `• ${l.title} (${l.code})${l.city ? " — " + l.city : ""} — ${l.priceLabel}`
  );
  return {
    reply:
      `بر اساس جست‌وجوی شما ${faNum(listings.length)} آگهی منتشرشده پیدا کردم:\n` + lines.join("\n") +
      `\n\nبرای دیدن جزئیات و عکس‌ها روی هر آگهی بزنید. اگر فیلتر دقیق‌تری می‌خواهید (قیمت، خواب، محله) بگویید تا دوباره جست‌وجو کنم.`,
    items: listings,
    degraded: true,
  };
}
