import { aiAssistantChat } from "@/server/services/assistant";

/**
 * Thin AI layer for the SEO Autopilot.
 *
 * It intentionally reuses the assistant's provider infrastructure
 * (`aiAssistantChat` → the same z-ai provider instance, timeout and
 * ASSISTANT_AI_DISABLED switch). No second AI configuration exists.
 *
 * When the provider is unavailable the SEO engine keeps working
 * deterministically: explanations, priorities and fixes are rule-based and
 * nothing is fabricated. `isSeoAiEnhancementAvailable()` only reports the
 * honest availability of the provider.
 */

const SEO_AI_SYSTEM_PROMPT =
  "تو دستیار سئوی فارسیِ سایت املاک ویلاسنتو هستی. " +
  "فقط بر اساس شواهد داده‌شده توضیح بده؛ هیچ عدد، قیمت، آمار یا ادعایی از خودت نساز. " +
  "پیشنهادها باید با داده‌های واقعی همان صفحه قابل انجام باشند. " +
  "پاسخ را در حداکثر ۳ جملهٔ فارسی روان بده.";

export function isSeoAiEnhancementAvailable(): boolean {
  return process.env.ASSISTANT_AI_DISABLED !== "true";
}

/** Best-effort AI explanation for a finding. Returns null when unavailable. */
export async function seoAiExplain(input: {
  ruleTitle: string;
  ruleDescription: string;
  url: string;
  evidence: Record<string, string | number | boolean | null>;
}): Promise<string | null> {
  if (!isSeoAiEnhancementAvailable()) return null;
  const evidence = Object.entries(input.evidence)
    .slice(0, 6)
    .map(([key, value]) => `${key}: ${String(value).slice(0, 120)}`)
    .join(" | ");
  const user =
    "یافتهٔ سئو: " + input.ruleTitle +
    "\nتوضیح فنی: " + input.ruleDescription.slice(0, 300) +
    "\nآدرس: " + input.url +
    (evidence ? "\nشواهد: " + evidence : "") +
    "\n" +
    "در دو جمله توضیح بده این مشکل چرا برای املاک/اقامتگاه ویلاسنتو مهم است و اولین قدم اصلاح چیست. " +
    "از ذکر قیمت، آمار یا وعدهٔ رتبهٔ گوگل خودداری کن.";
  try {
    return await aiAssistantChat(SEO_AI_SYSTEM_PROMPT, user);
  } catch {
    return null;
  }
}
