import { createHash } from "node:crypto";

/**
 * Stable issue identity for reconciliation between audit runs.
 * Query strings and fragments are ignored; host and pathname are retained.
 */
export function createSeoFindingFingerprint(ruleId: string, rawUrl: string): string {
  const cleanRuleId = String(ruleId ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{1,79}$/.test(cleanRuleId)) {
    throw new TypeError("SEO finding ruleId is invalid");
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new TypeError("SEO finding URL must be an absolute URL");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new TypeError("SEO finding URL must use HTTP or HTTPS");
  }

  const identity = `${cleanRuleId}\u0000${url.origin.toLowerCase()}${url.pathname}`;
  return createHash("sha256").update(identity, "utf8").digest("hex");
}
