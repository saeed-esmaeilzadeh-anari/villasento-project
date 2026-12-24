/**
 * Template rendering — whitelisted {{placeholder}} interpolation.
 *
 * Contract:
 *  - Only the four whitelisted placeholders are substituted.
 *  - Unknown placeholders / foreign keys are left UNTOUCHED (no injection).
 *  - Values are plain-text escaped for angle brackets (message bodies are
 *    plain text — no HTML), truncated to sane lengths.
 *  - No fabricated personalization: missing values render as empty string,
 *    never invented data.
 */

import { TEMPLATE_PLACEHOLDERS } from "./constants.ts";

export type TemplateVars = Partial<Record<(typeof TEMPLATE_PLACEHOLDERS)[number], string>> & {
  unsubscribeUrl?: string;
};

function safeValue(v: string | undefined, max = 120): string {
  if (v == null) return "";
  return String(v).replace(/[<>]/g, "").trim().slice(0, max);
}

/** Renders {{key}} tokens with vars; unknown tokens stay as-is. */
export function renderTemplate(body: string, vars: TemplateVars): string {
  return String(body ?? "").replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (full, key: string) => {
    if (!(key in vars)) return full; // unknown keys untouched
    const value = safeValue(vars[key as keyof TemplateVars]);
    return value;
  });
}

/**
 * Builds the final message body: template + unsubscribe footer (opt-in).
 * SMS bodies are truncated to 480 chars (concatenated-SMS safe); messenger
 * channels allow more, but 2000 is a hard cap everywhere.
 */
export function buildMessageBody(
  templateBody: string,
  templateFooter: string,
  vars: TemplateVars,
  channel: string
): string {
  const withFooter = renderTemplate(templateBody, vars) + renderTemplate(templateFooter ?? "", {
    ...vars,
    unsubscribeUrl: vars.unsubscribeUrl ?? "",
  });
  const cap = channel === "SMS" ? 480 : 2000;
  return withFooter.slice(0, cap);
}

/** Deterministic unsubscribe token: HMAC-ish signed phone hash. */
export function unsubscribeToken(phoneE164: string, secret: string): string {
  // FNV-1a over phone+secret — short, deterministic, non-reversible for this
  // purpose; enough to prevent forged unsubscribe links without shipping a
  // crypto dependency into this pure module.
  const data = phoneE164 + ":" + secret;
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) {
    h ^= data.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  let h2 = 0x811c9dc5;
  for (let i = data.length - 1; i >= 0; i--) {
    h2 ^= data.charCodeAt(i);
    h2 = Math.imul(h2, 0x01000193) >>> 0;
  }
  return (h >>> 0).toString(36).padStart(7, "0") + (h2 >>> 0).toString(36).padStart(7, "0");
}

export function verifyUnsubscribeToken(phoneE164: string, secret: string, token: string): boolean {
  const expected = unsubscribeToken(phoneE164, secret);
  return typeof token === "string" && token.length === expected.length &&
    constantTimeEqual(token, expected);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
