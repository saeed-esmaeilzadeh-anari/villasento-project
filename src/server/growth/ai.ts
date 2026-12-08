import { aiAssistantChat } from "@/server/services/assistant";

/**
 * Thin AI layer for the AI Growth Engine — SAME policy as the SEO Autopilot:
 * it reuses the assistant's single provider through `aiAssistantChat` (same
 * instance, timeout and ASSISTANT_AI_DISABLED switch). No second AI
 * configuration exists anywhere in this project.
 *
 * Every prompt forbids inventing numbers; AI output is an explanation layer
 * on top of deterministic, evidence-based results. When the provider is
 * unavailable the engine keeps working deterministically and
 * `isGrowthAiAvailable()` honestly reports false.
 */

export function isGrowthAiAvailable(): boolean {
  return process.env.ASSISTANT_AI_DISABLED !== "true";
}

const EVIDENCE_SYSTEM_PROMPT =
  "تو تحلیلگر رشد و سئوی فارسیِ سایت املاک ویلاسنتو (مشهد و حومه) هستی. " +
  "فقط بر اساس شواهد عددی داده‌شده توضیح بده؛ هیچ عدد، حجم جست‌وجو، قیمت، آمار یا وعدهٔ رتبه‌ای از خودت نساز. " +
  "پاسخ را در حداکثر ۳ جملهٔ فارسی روان بده.";

/** Best-effort Persian explanation for a keyword opportunity. */
export async function growthAiExplainOpportunity(input: {
  query: string;
  intent: string;
  area: string;
  metricsText: string;
  suggestedLanding: string;
}): Promise<string | null> {
  if (!isGrowthAiAvailable()) return null;
  const user =
    "کوئری واقعی گوگل: " + input.query.slice(0, 120) +
    (input.intent ? "\nنیت شناسایی‌شده: " + input.intent : "") +
    (input.area ? "\nمنطقهٔ واقعی: " + input.area : "") +
    "\nداده‌های واقعی Search Console: " + input.metricsText.slice(0, 200) +
    (input.suggestedLanding ? "\nصفحهٔ پیشنهادی (موجود در سایت): " + input.suggestedLanding : "") +
    "\n" +
    "در دو جمله بگو این کوئری چه فرصتی برای ویلاسنتو دارد و کدام صفحهٔ موجود را باید تقویت کرد. " +
    "از ذکر هر عددی که در شواهد نیست خودداری کن.";
  try {
    return await aiAssistantChat(EVIDENCE_SYSTEM_PROMPT, user);
  } catch {
    return null;
  }
}

/** Best-effort Persian rationale for an SEO/content suggestion. */
export async function growthAiExplainSuggestion(input: {
  kind: string;
  targetLabel: string;
  evidenceText: string;
  proposedValue: string;
}): Promise<string | null> {
  if (!isGrowthAiAvailable()) return null;
  const user =
    "نوع پیشنهاد: " + input.kind +
    "\nموضوع: " + input.targetLabel.slice(0, 120) +
    "\nشواهد واقعی: " + input.evidenceText.slice(0, 250) +
    "\nپیشنهاد: " + input.proposedValue.slice(0, 200) +
    "\n" +
    "در دو جمله بگو چرا این پیشنهاد به بازدید واقعی گوگل کمک می‌کند؛ بدون عدد و وعده.";
  try {
    return await aiAssistantChat(EVIDENCE_SYSTEM_PROMPT, user);
  } catch {
    return null;
  }
}

/**
 * Draft Persian content from VERIFIED inventory evidence only.
 * Returns null when the provider is unavailable — the deterministic draft
 * builder keeps working without it. The prompt forbids prices, statistics
 * and fake claims; the caller still stores the result as an admin-approved
 * DRAFT and never publishes automatically.
 */
export async function growthAiDraftContent(input: {
  title: string;
  kind: string;
  area: string | null;
  evidenceText: string;
}): Promise<string | null> {
  if (!isGrowthAiAvailable()) return null;
  const user =
    "عنوان: " + input.title +
    "\nنوع محتوا: " + input.kind +
    (input.area ? "\nمنطقهٔ واقعی: " + input.area : "") +
    "\nفقط از این داده‌های واقعی و تأییدشده استفاده کن:\n" + input.evidenceText.slice(0, 1200) +
    "\n" +
    "یک مقالهٔ فارسی مفید (۴ تا ۶ پاراگراف، بدون ساختار Markdown سنگین) بنویس که واقعاً به خریدار یا اجاره‌کننده کمک کند. " +
    "قواعد سخت: هیچ قیمتی ننویس؛ هیچ آمار بازار از خودت نساز؛ هیچ آگهی یا نظری جعل نکن؛ " +
    "عددها فقط از داده‌های بالا (تعداد آگهی واقعی و امکانات) بیایند؛ ادعای مشاورهٔ حقوقی نکن.";
  try {
    return await aiAssistantChat(EVIDENCE_SYSTEM_PROMPT, user);
  } catch {
    return null;
  }
}
