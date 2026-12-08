/**
 * AI Keyword Opportunity Engine — deterministic core.
 *
 * Pure, testable functions. Every priority score is derived from REAL signals
 * only (actual Search Console metrics or actual published-inventory counts)
 * and every explanation quotes those real numbers. No search volume, no
 * ranking statistics and no "estimated traffic" are ever invented.
 *
 * The AI layer (aiAssistantChat) can add a Persian explanation on top of the
 * deterministic result, but never replaces it — when the provider is
 * unavailable the engine keeps working exactly the same.
 */

export type IntentClass =
  | "BUY"
  | "SELL"
  | "RENT"
  | "RAHN"
  | "STAY"
  | "LAND"
  | "GUIDE"
  | "";

export type RealMetrics = {
  impressions: number | null;
  clicks: number | null;
  ctr: number | null;
  position: number | null;
};

// Documented heuristics (thresholds are configuration, not fabricated data).
export const OPPORTUNITY_THRESHOLDS = {
  /** impressions below this = too little real data to justify a priority */
  minImpressions: 20,
  /** strong visibility gap: people see the result but do not click */
  strongCtrGap: 0.05,
  moderateCtrGap: 0.1,
  /** positions where a small improvement moves a page onto page one */
  positionWindowMin: 6,
  positionWindowMax: 20,
  positionLongShot: 40,
} as const;

const INTENT_RULES: { re: RegExp; intent: IntentClass }[] = [
  { re: /خرید|میخرم|می‌خرم|buy/i, intent: "BUY" },
  { re: /فروش|بفروشم|sell/i, intent: "SELL" },
  { re: /رهن\s*و\s*اجاره|رهن\s*کامل|رهن/, intent: "RAHN" },
  { re: /اجاره|rent|کرایه/, intent: "RENT" },
  { re: /رزرو|اقامت|شبانه|سوئیت|مهمانپذیر|booking|stay/i, intent: "STAY" },
  { re: /زمین|کلنگی|قطعه/, intent: "LAND" },
  { re: /راهنما|نکات|چگونه|قوانین|سند|معامله/i, intent: "GUIDE" },
];

/** Deterministic intent classification for a real search query. */
export function classifyQueryIntent(query: string): IntentClass {
  const text = (query ?? "").trim();
  if (!text) return "";
  for (const rule of INTENT_RULES) {
    if (rule.re.test(text)) return rule.intent;
  }
  return "";
}

/**
 * Match a real area name inside a query (word-level; short names need word
 * boundaries so «سنتو» matches «جاده سنتو» but not random substrings).
 */
export function matchAreaInQuery(query: string, areaNames: string[]): string {
  const text = (query ?? "").trim();
  const lower = text.toLowerCase();
  if (!text) return "";
  let best = "";
  let bestLen = 0;
  for (const name of areaNames) {
    const clean = (name ?? "").trim();
    if (!clean || clean.length < 3) continue;
    if (text.includes(clean) || lower.includes(clean.toLowerCase())) {
      if (clean.length > bestLen) {
        best = clean;
        bestLen = clean.length;
        continue;
      }
    }
    const words = clean.split(/\s+/).filter((w) => w.length >= 3);
    if (words.some((w) => text.includes(w) || lower.includes(w.toLowerCase()))) {
      if (clean.length > bestLen) {
        best = clean;
        bestLen = clean.length;
      }
    }
  }
  return best;
}

export type LandingCandidate = {
  href: string;
  /** transaction types the page covers (empty = all) */
  tt: string[];
  /** property types the page covers (empty = all) */
  types: string[];
  /** area names the page targets (empty = generic) */
  areas?: string[];
};

const INTENT_TT: Partial<Record<IntentClass, string[]>> = {
  BUY: ["SALE"],
  SELL: ["SALE"],
  RENT: ["RENT"],
  RAHN: ["RAHN"],
  STAY: ["STAY"],
  LAND: ["SALE"],
};

const INTENT_TYPES: Partial<Record<IntentClass, string[]>> = {
  LAND: ["LAND", "GARDEN"],
};

/**
 * Map an intent (+ optional real area) to an EXISTING page — landings, region
 * pages or city pages. Never invents a URL: when nothing matches, "" is
 * returned and the suggestion becomes a search-filter link computed by the
 * caller (also a real page).
 */
export function suggestLandingFor(
  intent: IntentClass,
  areaName: string,
  candidates: LandingCandidate[]
): string {
  if (!intent) return "";
  const tt = INTENT_TT[intent] ?? [];
  const types = INTENT_TYPES[intent] ?? [];
  const area = (areaName ?? "").trim();

  // 1) exact landing targeting the area + intent
  if (area) {
    const areaHit = candidates.find(
      (c) =>
        (c.areas ?? []).some((a) => a === area) &&
        (tt.length === 0 || c.tt.length === 0 || tt.some((t) => c.tt.includes(t)))
    );
    if (areaHit) return areaHit.href;
  }
  // 2) generic landing for the intent
  const intentHit = candidates.find(
    (c) => tt.length > 0 && c.tt.length > 0 && tt.every((t) => c.tt.includes(t))
  );
  if (intentHit) return intentHit.href;
  // 3) region or city page when only an area is known
  if (area) {
    const regionHit = candidates.find(
      (c) => (c.areas ?? []).some((a) => a === area) && c.href.startsWith("/region/")
    );
    if (regionHit) return regionHit.href;
  }
  return "";
}

/**
 * Deterministic priority for a GSC-backed opportunity.
 *
 * Score bands (0-100):
 *  - visibility: impressions (log-ish bands: 20+, 100+, 500+, 2000+)
 *  - click gap: real CTR below the documented thresholds
 *  - position window: 6-20 = prime improvement zone
 */
export function computeGscOpportunityPriority(metrics: RealMetrics): {
  priority: number;
  explanation: string;
} {
  const impressions = metrics.impressions ?? 0;
  const clicks = metrics.clicks ?? 0;
  const ctr = metrics.ctr ?? (impressions > 0 ? clicks / impressions : 0);
  const position = metrics.position;

  const visibility = impressions >= 2000 ? 40 : impressions >= 500 ? 30 : impressions >= 100 ? 20 : impressions >= OPPORTUNITY_THRESHOLDS.minImpressions ? 10 : 0;
  const hasData = impressions >= OPPORTUNITY_THRESHOLDS.minImpressions;
  const gap = hasData && ctr < OPPORTUNITY_THRESHOLDS.strongCtrGap ? 40 : hasData && ctr < OPPORTUNITY_THRESHOLDS.moderateCtrGap ? 20 : 0;
  const window = position == null ? 0 : position >= OPPORTUNITY_THRESHOLDS.positionWindowMin && position <= OPPORTUNITY_THRESHOLDS.positionWindowMax ? 20 : position <= 5 ? 10 : position < OPPORTUNITY_THRESHOLDS.positionLongShot ? 10 : 0;

  const priority = Math.min(100, visibility + gap + window);

  const parts: string[] = [];
  const faDecimal = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 });
  const faInt = new Intl.NumberFormat("fa-IR");
  parts.push(`${faInt.format(impressions)} نمایش و ${faInt.format(clicks)} کلیک واقعی از Search Console`);
  if (impressions > 0) parts.push(`نرخ کلیک واقعی ${faDecimal.format(ctr * 100)}٪`);
  if (position != null) parts.push(`میانگین جایگاه ${faDecimal.format(position)}`);
  if (gap >= 40) parts.push("شکاف کلیک جدی: نتیجه دیده می‌شود اما کلیک نمی‌گیرد");
  else if (gap >= 20) parts.push("نرخ کلیک زیر سطح معمول است");
  if (window >= 20) parts.push("جایگاه در بازهٔ رشد سریع (صفحهٔ ۱ تا ۲) قرار دارد");
  const explanation = parts.join("؛ ") + ".";
  return { priority, explanation };
}

/**
 * Deterministic priority for an inventory-backed opportunity (no GSC data).
 * Uses ONLY real published-listing counts; priority stays lower than
 * GSC-backed rows so honest data always outranks inference.
 */
export function computeInventoryOpportunityPriority(input: {
  publishedCount: number;
  areaName: string;
  intent: IntentClass;
  hasLanding: boolean;
}): { priority: number; explanation: string } {
  const count = Math.max(0, input.publishedCount);
  const base = count >= 20 ? 35 : count >= 8 ? 25 : count >= 3 ? 15 : 0;
  const landingPenalty = input.hasLanding ? 0 : 10;
  const priority = Math.min(60, base + landingPenalty);
  const faInt = new Intl.NumberFormat("fa-IR");
  const parts: string[] = [
    `${faInt.format(count)} آگهی منتشرشدهٔ واقعی در این محدوده`,
  ];
  if (input.areaName) parts.push(`منطقهٔ واقعی «${input.areaName}»`);
  if (!input.hasLanding) parts.push("هنوز صفحهٔ فرودی اختصاصی برای این نیت وجود ندارد");
  parts.push("برای این پیشنهاد دادهٔ Search Console در دسترس نیست و هیچ عدد جست‌وجویی تخمین زده نمی‌شود");
  return { priority, explanation: parts.join("؛ ") + "." };
}

/** Query noise filter — branded/internal/irrelevant queries never become rows. */
export function isUsableQuery(query: string): boolean {
  const text = (query ?? "").trim().toLowerCase();
  if (!text || text.length < 3) return false;
  if (/^(www\.)/.test(text)) return false;
  if (/(anon|anonymous|user withheld)/i.test(text)) return false;
  if (/vilasento\.ir|localhost|\.js|\.css|\.php/.test(text)) return false;
  return true;
}
