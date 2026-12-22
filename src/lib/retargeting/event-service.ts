import { db } from "@/lib/db";
import { badRequest } from "@/server/http";
import {
  isRetargetingEventName,
  scrubEventProps,
  tehranDayKey,
  type RetargetingEventName,
} from "./types";
import { clientIp } from "@/server/rateLimit";

/**
 * First-party event store — the zero-cost operational event library.
 *
 * GA4 remains an ANALYTICS MIRROR (client-side gtag, see
 * src/lib/analytics/ga4.ts); this store is the source of truth for the
 * admin dashboards, audiences and campaign attribution. PII never reaches
 * this table: props are scrubbed (PII patterns dropped) server-side.
 */

export type RecordEventInput = {
  name: string;
  userId?: string | null;
  anonymousId?: string | null;
  listingId?: string | null;
  regionId?: string | null;
  campaignId?: string | null;
  channel?: string | null;
  props?: Record<string, unknown> | null;
};

export async function recordEvent(input: RecordEventInput) {
  if (!isRetargetingEventName(input.name)) {
    throw badRequest("نام رویداد در فهرست مجاز نیست");
  }
  const row = await db.retargetingEvent.create({
    data: {
      name: input.name as RetargetingEventName,
      userId: input.userId ?? null,
      anonymousId: input.anonymousId ?? null,
      listingId: input.listingId ?? null,
      regionId: input.regionId ?? null,
      campaignId: input.campaignId ?? null,
      channel: (input.channel ?? "SITE").slice(0, 20),
      props: JSON.stringify(scrubEventProps(input.props)),
      day: tehranDayKey(),
    },
  });
  return row.id;
}

export type EventStats = {
  day: string;
  name: string;
  count: number;
};

/** Daily per-name counts for the admin analytics tab (last N Tehran days). */
export async function eventStats(days = 30): Promise<EventStats[]> {
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await db.retargetingEvent.groupBy({
    by: ["day", "name"],
    where: { createdAt: { gte: since } },
    _count: { _all: true },
    orderBy: { day: "desc" },
  });
  return rows.map((r) => ({ day: r.day, name: r.name, count: r._count._all }));
}

export async function recentEvents(limit = 60) {
  return db.retargetingEvent.findMany({
    orderBy: { createdAt: "desc" },
    take: Math.min(200, Math.max(1, limit)),
    select: {
      id: true, name: true, userId: true, listingId: true, regionId: true,
      campaignId: true, channel: true, props: true, day: true, createdAt: true,
    },
  });
}

/** Request-derived anonymous browser id (cookie-less, session-scoped). */
export function anonymousIdFrom(req: Request): string | null {
  const ip = clientIp(req);
  const ua = req.headers.get("user-agent") ?? "";
  if (!ip) return null;
  // Deterministic per (ip, ua) per Tehran day — enough to gate anonymous
  // consent without any persistent tracking identifier.
  const day = tehranDayKey();
  const raw = `${day}:${ip}:${ua}`;
  let hash = 0;
  for (let i = 0; i < raw.length; i++) {
    hash = (hash * 31 + raw.charCodeAt(i)) | 0;
  }
  return `anon-${Math.abs(hash).toString(36)}`;
}
