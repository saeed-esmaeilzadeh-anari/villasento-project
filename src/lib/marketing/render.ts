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

import { createHmac, timingSafeEqual } from "node:crypto";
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

/**
 * Versioned HMAC-SHA256 unsubscribe token. The base64url digest is deterministic
 * for a phone + secret, but cannot be forged without the server-side secret.
 */
export function unsubscribeToken(phoneE164: string, secret: string): string {
  const signingSecret = String(secret ?? "").trim();
  if (!signingSecret) throw new Error("MARKETING_UNSUBSCRIBE_SECRET is required");
  return createHmac("sha256", signingSecret)
    .update("v1:marketing-unsubscribe:" + phoneE164, "utf8")
    .digest("base64url");
}

export function verifyUnsubscribeToken(phoneE164: string, secret: string, token: string): boolean {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  try {
    const expected = Buffer.from(unsubscribeToken(phoneE164, secret), "utf8");
    const actual = Buffer.from(token, "utf8");
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}
