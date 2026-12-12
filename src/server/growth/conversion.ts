import { db } from "@/lib/db";
import { isAdmin } from "@/server/services/properties";
import { forbidden } from "@/server/http";
import { tehranDayKey } from "@/server/seo-autopilot/schedule";
import type { SafeUser } from "@/server/session";

/**
 * Conversion tracking for the AI Growth Engine (task §8).
 *
 * What counts (and how honestly):
 *  - Property detail views and phone/contact clicks already exist as REAL,
 *    deduped PropertyView rows (kind VIEW / CONTACT) — reused, never
 *    double-counted, and never modified.
 *  - Search usage and successful form submissions that are not already
 *    recorded anywhere arrive through the public /api/growth/track endpoint
 *    and are stored AGGREGATED per Tehran day + channel. No IP, no user id,
 *    no fingerprint, no personal information — nothing personal is sent to
 *    analytics either.
 *  - Listing registrations, property inquiries (بازار معکوس), visit requests
 *    and bookings are DERIVED from the real tables at read time — a live
 *    count of actual rows, impossible to inflate by client calls.
 *
 * Day-key convention: every bucket of the funnel series is labeled with the
 * ASIA/TEHRAN calendar day (tehranDayKey) — the same convention the
 * growthEventDaily aggregates and the GrowthSearchDaily snapshots use. Before
 * this fix the series labels were UTC dates, so events recorded between
 * 00:00 and 03:30 Tehran (20:30–24:00 UTC) were silently dropped from the
 * funnel because their Tehran day key had no matching bucket.
 */

export type FunnelEventKind = "SEARCH_USED" | "FORM_SUCCESS";

export const FUNNEL_EVENT_KINDS: FunnelEventKind[] = ["SEARCH_USED", "FORM_SUCCESS"];

export function isFunnelEventKind(value: unknown): value is FunnelEventKind {
  return typeof value === "string" && (FUNNEL_EVENT_KINDS as string[]).includes(value);
}

export type FunnelChannel = "SITE" | "TELEGRAM" | "BALE" | "CAMPAIGN" | "OTHER";

export function normalizeChannel(value: unknown): FunnelChannel {
  const raw = typeof value === "string" ? value.toUpperCase() : "";
  return (["SITE", "TELEGRAM", "BALE", "CAMPAIGN"] as const).find((c) => c === raw) ?? "SITE";
}

/** Aggregate one funnel event (public endpoint; caller applies rate limits). */
export async function recordFunnelEvent(kind: FunnelEventKind, channel: FunnelChannel = "SITE"): Promise<void> {
  const day = tehranDayKey(new Date());
  await db.growthEventDaily.upsert({
    where: { day_kind_channel: { day, kind, channel } },
    create: { day, kind, channel, count: 1 },
    update: { count: { increment: 1 } },
  }).catch(() => {});
}

export type FunnelDaySeries = {
  day: string;
  detailViews: number;
  contactClicks: number;
  searchUsed: number;
  formSuccess: number;
  listingRegisters: number;
  inquiries: number;
  visitRequests: number;
  bookings: number;
};

function daySeries(days: number, now: Date): FunnelDaySeries[] {
  const out: FunnelDaySeries[] = [];
  // Tehran-calendar day labels — one bucket per day, oldest first.
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60_000);
    out.push({
      day: tehranDayKey(d),
      detailViews: 0, contactClicks: 0, searchUsed: 0, formSuccess: 0,
      listingRegisters: 0, inquiries: 0, visitRequests: 0, bookings: 0,
    });
  }
  return out;
}

function addTo(series: FunnelDaySeries[], day: string, field: keyof FunnelDaySeries) {
  const hit = series.find((s) => s.day === day);
  if (hit) (hit[field] as number) += 1;
}

function sinceDate(days: number, now: Date): Date {
  const d = new Date(now.getTime() - days * 24 * 60 * 60_000);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Real funnel statistics: every number is a count of actual rows or the
 * existing PropertyView aggregates. Nothing is estimated.
 */
export async function funnelStats(user: Pick<SafeUser, "role">, days = 30) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  const bounded = Math.min(Math.max(days, 7), 90);
  const now = new Date();
  const series = daySeries(bounded, now);
  const since = sinceDate(bounded, now);
  const sinceDay = series[0]?.day ?? tehranDayKey(now);

  const [views, contacts, events, listingRows, inquiryRows, visitRows, bookingRows] = await Promise.all([
    db.propertyView.findMany({ where: { day: { gte: sinceDay }, kind: "VIEW" }, select: { day: true } }).catch(() => [] as { day: string }[]),
    db.propertyView.findMany({ where: { day: { gte: sinceDay }, kind: "CONTACT" }, select: { day: true } }).catch(() => [] as { day: string }[]),
    db.growthEventDaily.findMany({ where: { day: { gte: sinceDay } } }).catch(() => [] as { day: string; kind: string; channel: string; count: number }[]),
    db.property.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }).catch(() => [] as { createdAt: Date }[]),
    db.propertyRequest.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }).catch(() => [] as { createdAt: Date }[]),
    db.visitRequest.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }).catch(() => [] as { createdAt: Date }[]),
    db.booking.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }).catch(() => [] as { createdAt: Date }[]),
  ]);

  for (const v of views) addTo(series, v.day, "detailViews");
  for (const c of contacts) addTo(series, c.day, "contactClicks");
  for (const e of events) {
    const target = series.find((s) => s.day === e.day);
    if (!target) continue;
    if (e.kind === "SEARCH_USED") target.searchUsed += e.count;
    if (e.kind === "FORM_SUCCESS") target.formSuccess += e.count;
  }
  for (const row of listingRows) addTo(series, tehranDayKey(row.createdAt), "listingRegisters");
  for (const row of inquiryRows) addTo(series, tehranDayKey(row.createdAt), "inquiries");
  for (const row of visitRows) addTo(series, tehranDayKey(row.createdAt), "visitRequests");
  for (const row of bookingRows) addTo(series, tehranDayKey(row.createdAt), "bookings");

  const totals = series.reduce(
    (acc, day) => ({
      detailViews: acc.detailViews + day.detailViews,
      contactClicks: acc.contactClicks + day.contactClicks,
      searchUsed: acc.searchUsed + day.searchUsed,
      formSuccess: acc.formSuccess + day.formSuccess,
      listingRegisters: acc.listingRegisters + day.listingRegisters,
      inquiries: acc.inquiries + day.inquiries,
      visitRequests: acc.visitRequests + day.visitRequests,
      bookings: acc.bookings + day.bookings,
    }),
    { detailViews: 0, contactClicks: 0, searchUsed: 0, formSuccess: 0, listingRegisters: 0, inquiries: 0, visitRequests: 0, bookings: 0 }
  );

  return { series, totals, days: bounded };
}

/** Top internal landing pages (real view counts) for the dashboard. */
export async function topLandingPages(user: Pick<SafeUser, "role">, take = 8) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  const top = await db.property.findMany({
    where: { status: "PUBLISHED" },
    orderBy: { viewCount: "desc" },
    select: { id: true, title: true, slug: true, viewCount: true, region: { select: { name: true } } },
    take,
  }).catch(() => []);
  return top.map((p) => ({
    title: p.title,
    url: `/property/${p.slug ?? p.id}`,
    area: p.region?.name ?? "",
    viewCount: p.viewCount,
  }));
}
