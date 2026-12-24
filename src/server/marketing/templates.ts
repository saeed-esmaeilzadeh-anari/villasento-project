/**
 * Marketing template service — CRUD for editable message templates with
 * placeholder whitelisting, plus lazy seeding of the default owner-acquisition
 * template (the exact business-approved Persian text).
 */

import { db } from "@/lib/db";
import {
  DEFAULT_TEMPLATE_BODY, DEFAULT_TEMPLATE_FOOTER, DEFAULT_TEMPLATE_KEY,
  DEFAULT_TEMPLATE_NAME, TEMPLATE_PLACEHOLDERS, extractPlaceholders,
  isTemplatePlaceholder,
} from "@/lib/marketing/constants";
import { audit } from "@/server/audit";
import { badRequest, notFound } from "@/server/http";
import type { SafeUser } from "@/server/session";

/** Creates the default template on first use (idempotent, no build hooks). */
export async function ensureDefaultTemplate(): Promise<void> {
  const existing = await db.marketingTemplate.findUnique({ where: { key: DEFAULT_TEMPLATE_KEY } });
  if (existing) return;
  await db.marketingTemplate.create({
    data: {
      key: DEFAULT_TEMPLATE_KEY,
      name: DEFAULT_TEMPLATE_NAME,
      body: DEFAULT_TEMPLATE_BODY,
      unsubscribeFooter: DEFAULT_TEMPLATE_FOOTER,
      placeholders: JSON.stringify(["firstName", "websiteUrl", "unsubscribeUrl"]),
      isDefault: true,
    },
  }).catch(() => undefined); // unique-race safe
}

export async function listTemplates() {
  await ensureDefaultTemplate();
  const rows = await db.marketingTemplate.findMany({ orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }] });
  return rows.map((t) => ({
    id: t.id, key: t.key, name: t.name, body: t.body,
    unsubscribeFooter: t.unsubscribeFooter, channel: t.channel,
    enabled: t.enabled, isDefault: t.isDefault,
    placeholders: safeParseArray(t.placeholders),
    detectedPlaceholders: extractPlaceholders(t.body),
    updatedAt: t.updatedAt.toISOString(),
  }));
}

function safeParseArray(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

function validatePlaceholders(body: string): string[] {
  const found = extractPlaceholders(body);
  const invalid = found.filter((p) => !isTemplatePlaceholder(p) && p !== "unsubscribeUrl");
  if (invalid.length > 0) {
    throw badRequest(`پلیس‌هولدرهای نامعتبر: ${invalid.join(", ")} — مجاز: ${[...TEMPLATE_PLACEHOLDERS, "unsubscribeUrl"].join(", ")}`);
  }
  return found;
}

export async function saveTemplate(
  actor: SafeUser,
  input: {
    id?: string; key?: string; name: string; body: string;
    unsubscribeFooter?: string; enabled?: boolean;
  }
) {
  if (!input.name?.trim() || !input.body?.trim()) throw badRequest("نام و متن قالب الزامی است");
  const detected = validatePlaceholders(input.body);

  const data = {
    name: input.name.slice(0, 120),
    body: input.body.slice(0, 4000),
    unsubscribeFooter: (input.unsubscribeFooter ?? "").slice(0, 500),
    placeholders: JSON.stringify(detected),
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
  };

  let saved;
  if (input.id) {
    const existing = await db.marketingTemplate.findUnique({ where: { id: input.id } });
    if (!existing) throw notFound("قالب یافت نشد");
    saved = await db.marketingTemplate.update({ where: { id: input.id }, data });
  } else {
    const key = (input.key ?? `tpl-${Date.now().toString(36)}`).slice(0, 60);
    saved = await db.marketingTemplate.create({
      data: { ...data, key, channel: "ALL" },
    });
  }

  await audit({
    actorId: actor.id,
    action: input.id ? "marketing.template.updated" : "marketing.template.created",
    entity: "marketing_template",
    entityId: saved.id,
    meta: { key: saved.key, placeholders: detected },
  });
  return saved;
}

export async function toggleTemplate(actor: SafeUser, id: string, enabled: boolean) {
  const saved = await db.marketingTemplate.update({ where: { id }, data: { enabled } });
  await audit({
    actorId: actor.id,
    action: "marketing.template." + (enabled ? "enabled" : "disabled"),
    entity: "marketing_template",
    entityId: id,
  });
  return saved;
}
