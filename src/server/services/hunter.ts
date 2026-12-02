import { z } from "zod";
import { db } from "@/lib/db";
import { badRequest, forbidden, notFound } from "./guard";
import type { SafeUser } from "./guard";
import * as Props from "./properties";
import { enqueueDirect } from "@/server/bots/direct";
import { faNum, money, PROPERTY_TYPE_LABELS, TRANSACTION_TYPE_LABELS } from "@/lib/fa";

/**
 * Property Hunter (شکارچی ملک) — saved searches with periodic new-match
 * notifications. The stored query is the exact public search query string
 * (the same one /api/properties parses), re-validated on every read so a
 * stale or hand-edited row can never inject unexpected filters.
 */

const MAX_SAVED_PER_USER = 10;
/** Hard cap of items reported per saved-search run (honest, compact notice). */
const MAX_NEW_PER_RUN = 5;
/** Cap of searches processed per sweep to keep the hourly job cheap. */
const MAX_SEARCHES_PER_SWEEP = 100;

export const savedSearchQuerySchema = z.record(z.string(), z.string()).superRefine((q, ctx) => {
  const allowed = new Set([
    "q", "provinceId", "cityId", "areaId", "regions", "tt", "types",
    "minPrice", "maxPrice", "minLand", "maxLand", "minBuild", "maxBuild",
    "bedrooms", "amenities", "doc", "negotiable", "featured",
  ]);
  for (const key of Object.keys(q)) {
    if (!allowed.has(key)) {
      ctx.addIssue({ code: "custom", message: `فیلتر «${key}» مجاز نیست` });
      return;
    }
    const v = q[key];
    if (v.length > 300) {
      ctx.addIssue({ code: "custom", message: `مقدار «${key}» بیش از حد طولانی است` });
      return;
    }
  }
  // numeric sanity
  for (const key of ["minPrice", "maxPrice", "minLand", "maxLand", "minBuild", "maxBuild", "bedrooms"]) {
    if (q[key] != null && (!/^\d{1,15}$/.test(q[key]))) {
      ctx.addIssue({ code: "custom", message: `مقدار «${key}» باید عدد باشد` });
    }
  }
});

export type SavedSearchQuery = Record<string, string>;

export type SavedSearchT = {
  id: string;
  name: string;
  query: SavedSearchQuery;
  queryUrl: string;
  summary: string;
  lastCount: number;
  lastRunAt: string;
  createdAt: string;
};

function queryToUrl(q: SavedSearchQuery): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) sp.set(k, v);
  const s = sp.toString();
  return s ? `?${s}` : "";
}

/** Human-readable Persian summary of the saved filter set (no fake data). */
export function summarizeQuery(q: SavedSearchQuery): string {
  const parts: string[] = [];
  const tts = (q.tt ?? "").split(",").filter(Boolean);
  for (const tt of tts) parts.push(TRANSACTION_TYPE_LABELS[tt] ?? tt);
  const types = (q.types ?? "").split(",").filter(Boolean);
  for (const t of types) parts.push(PROPERTY_TYPE_LABELS[t] ?? t);
  if (q.cityId || q.provinceId) parts.push("با محدودهٔ شهر مشخص");
  if (q.regions) parts.push("منطقه‌های انتخابی");
  if (q.minPrice || q.maxPrice) {
    parts.push(`قیمت ${q.minPrice ? "از " + money(Number(q.minPrice)) : ""}${q.minPrice && q.maxPrice ? " " : ""}${q.maxPrice ? "تا " + money(Number(q.maxPrice)) : ""}`);
  }
  if (q.minLand || q.maxLand) parts.push(`زمین ${q.minLand ? faNum(Number(q.minLand)) + "م " : ""}${q.maxLand ? "تا " + faNum(Number(q.maxLand)) + "م" : ""}`.trim());
  if (q.minBuild || q.maxBuild) parts.push(`بنا ${q.minBuild ? faNum(Number(q.minBuild)) + "م " : ""}${q.maxBuild ? "تا " + faNum(Number(q.maxBuild)) + "م" : ""}`.trim());
  if (q.bedrooms) parts.push(`${faNum(Number(q.bedrooms))}+ خوابه`);
  if (q.amenities) parts.push("با امکانات انتخابی");
  if (q.negotiable === "1") parts.push("فقط توافقی");
  if (q.q) parts.push(`«${q.q}»`);
  return parts.length ? parts.join(" · ") : "همهٔ آگهی‌های منتشرشده";
}

function parseStoredQuery(raw: string): SavedSearchQuery {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    throw badRequest("جست‌وجوی ذخیره‌شده معتبر نیست");
  }
  const res = savedSearchQuerySchema.safeParse(obj);
  if (!res.success) throw badRequest("جست‌وجوی ذخیره‌شده معتبر نیست");
  return res.data;
}

export async function listSavedSearches(user: SafeUser): Promise<SavedSearchT[]> {
  const rows = await db.savedSearch.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: MAX_SAVED_PER_USER,
  });
  return rows.map((r) => {
    const q = parseStoredQuery(r.queryJson);
    return {
      id: r.id,
      name: r.name,
      query: q,
      queryUrl: queryToUrl(q),
      summary: summarizeQuery(q),
      lastCount: r.lastCount,
      lastRunAt: r.lastRunAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
    };
  });
}

export async function saveSearch(user: SafeUser, input: { name: string; query: SavedSearchQuery }) {
  const name = input.name.trim().slice(0, 80) || "جست‌وجوی من";
  const count = await db.savedSearch.count({ where: { userId: user.id } });
  if (count >= MAX_SAVED_PER_USER) {
    throw badRequest(`حداکثر ${faNum(MAX_SAVED_PER_USER)} جست‌وجوی ذخیره‌شده مجاز است؛ یکی را حذف کنید`);
  }
  const row = await db.savedSearch.create({
    data: { userId: user.id, name, queryJson: JSON.stringify(input.query) },
  });
  // A fresh search notifies from now on — mark it as already run to avoid a
  // misleading first "N matches" for results the user has already seen.
  await db.savedSearch.update({ where: { id: row.id }, data: { lastRunAt: new Date() } });
  return { id: row.id, name: row.name };
}

export async function deleteSavedSearch(user: SafeUser, id: string) {
  const row = await db.savedSearch.findUnique({ where: { id } });
  if (!row) throw notFound("جست‌وجوی ذخیره‌شده یافت نشد");
  if (row.userId !== user.id) throw forbidden("این جست‌وجو متعلق به شما نیست");
  await db.savedSearch.delete({ where: { id } });
  return { ok: true };
}

// ───────────────────── Hourly sweep (runner integration) ─────────────────────

export type HunterMatchT = {
  id: string;
  code: string;
  title: string;
  url: string;
  priceLabel: string;
};

function priceLabelOf(p: {
  transactionType: string; salePrice: number | null; rahnAmount: number | null; rentAmount: number | null;
}): string {
  if (p.transactionType === "SALE" && p.salePrice != null) return money(p.salePrice);
  if (p.transactionType === "RAHN") {
    const r = p.rentAmount != null && p.rentAmount > 0 ? ` + اجارهٔ ${money(p.rentAmount)}` : "";
    return p.rahnAmount != null ? money(p.rahnAmount) + r : r || "توافقی";
  }
  if (p.rentAmount != null) return money(p.rentAmount) + " شبانه";
  return "توافقی";
}

async function notifyUserChannels(userId: string, title: string, body: string, link: string) {
  // In-site notification (always)
  await db.notification.create({
    data: { userId, type: "HUNTER", title, body, link },
  }).catch(() => {});
  // Messenger direct message when this user has a connected bot chat
  const bindings = await db.botChatBinding.findMany({
    where: { userId, status: "ACTIVE" },
    select: { provider: true, chatId: true },
  }).catch(() => []);
  if (!bindings.length) return;
  const html = `<b>${title}</b>\n${body}\n<a href="${link}">مشاهده در ویلاسنتو</a>`;
  await Promise.all(
    bindings.map((b) =>
      enqueueDirect({
        provider: b.provider as "BALE" | "TELEGRAM",
        chatId: b.chatId,
        message: { text: html, disablePreview: true },
        dedupeKey: `hunter:${userId}:${link}`,
      })
    )
  );
}

/**
 * Periodic Hunter sweep — returns a small report for tests/observability.
 * Only PUBLISHED rows whose publish moment is newer than the last run are
 * considered "new" so edits never re-trigger the same notice.
 */
export async function runSavedSearches(now = new Date()): Promise<{
  scanned: number; notified: number; skipped: number;
}> {
  let scanned = 0;
  let notified = 0;
  let skipped = 0;

  const searches = await db.savedSearch.findMany({
    orderBy: { lastRunAt: "asc" },
    take: MAX_SEARCHES_PER_SWEEP,
    include: { user: { select: { id: true, isBlocked: true } } },
  });

  for (const s of searches) {
    scanned++;
    if (s.user.isBlocked) { skipped++; continue; }
    let q: SavedSearchQuery;
    try {
      q = parseStoredQuery(s.queryJson);
    } catch {
      skipped++;
      continue;
    }
    const sp = new URLSearchParams(queryToUrl(q).replace(/^\?/, ""));
    const num = (k: string) => {
      const v = sp.get(k);
      return v ? Number(v) || undefined : undefined;
    };
    const arr = (k: string) => {
      const v = sp.get(k);
      if (!v) return undefined;
      const list = v.split(",").map((x) => x.trim()).filter(Boolean);
      return list.length ? list : undefined;
    };

    try {
      // Same engine as the public search, restricted to newly published rows.
      const base = await Props.searchProperties({
        q: sp.get("q") ?? undefined,
        provinceId: sp.get("provinceId") ?? undefined,
        cityId: sp.get("cityId") ?? undefined,
        areaId: sp.get("areaId") ?? undefined,
        regions: arr("regions"),
        transactionTypes: arr("tt"),
        types: arr("types"),
        minPrice: num("minPrice"),
        maxPrice: num("maxPrice"),
        minLand: num("minLand"),
        maxLand: num("maxLand"),
        minBuild: num("minBuild"),
        maxBuild: num("maxBuild"),
        minBedrooms: num("bedrooms"),
        amenities: arr("amenities"),
        documentStatus: sp.get("doc") ?? undefined,
        negotiableOnly: sp.get("negotiable") === "1",
        featuredOnly: sp.get("featured") === "1",
        pageSize: MAX_NEW_PER_RUN,
        page: 1,
      });

      // publishedAt is the honest publish moment; treat null as "old".
      const fresh = base.items.filter(
        (it) => it.publishedAt && new Date(it.publishedAt).getTime() > s.lastRunAt.getTime()
      );

      await db.savedSearch.update({
        where: { id: s.id },
        data: { lastRunAt: now, lastCount: fresh.length },
      });

      if (fresh.length) {
        const lines = fresh.map((p) => {
          const label = priceLabelOf(p as never);
          return `• ${p.title} — ${label}`;
        });
        await notifyUserChannels(
          s.userId,
          `شکارچی ملک: ${faNum(fresh.length)} آگهی تازه برای «${s.name}»`,
          lines.join("\n"),
          "/search" + queryToUrl(q)
        );
        notified++;
      }
    } catch {
      // A broken single search must never stop the sweep
      skipped++;
    }
  }

  return { scanned, notified, skipped };
}
