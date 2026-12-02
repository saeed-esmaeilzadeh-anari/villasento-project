import { db } from "@/lib/db";
import { badRequest, forbidden, notFound } from "../http";
import { audit } from "../audit";
import { notifyEvent } from "@/server/bots/events";
import { isAdmin } from "./properties";
import type { SafeUser } from "../session";

/**
 * Trust & Verification system (Phase 1).
 *
 * Each verification kind is EARNED through its own review process and is never
 * interchangeable with another. Verified status may carry an expiry (e.g.
 * availability re-checks). The public panel shows only what is actually true
 * in the database — no legal guarantees are implied anywhere.
 */

export const VERIFICATION_KINDS: Record<string, string> = {
  OWNER_IDENTITY: "احراز هویت مالک",
  LISTING_REVIEWED: "بررسی اطلاعات آگهی",
  DOCUMENTS_REVIEWED: "بررسی مدارک مالکیت",
  PHYSICAL_INSPECTED: "بازدید حضوری ملک",
  AVAILABILITY_CONFIRMED: "تأیید اخیر موجودی ملک",
  AGENT_VERIFIED: "مشاور تأییدشده",
};

export const VERIFICATION_KIND_KEYS = Object.keys(VERIFICATION_KINDS);

export const VERIFICATION_STATUSES: Record<string, string> = {
  PENDING: "در انتظار بررسی",
  VERIFIED: "تأییدشده",
  REJECTED: "ردشده",
  NEEDS_MORE: "نیازمند مدارک بیشتر",
};

/** AVAILABILITY_CONFIRMED defaults to 30 days validity; other kinds stay valid until re-checked. */
const DEFAULT_EXPIRY_DAYS: Record<string, number> = {
  AVAILABILITY_CONFIRMED: 30,
};

const ADMIN_ROLES = ["ADMIN", "SUPER_ADMIN"];

async function requireOwnershipRow(user: SafeUser, propertyId: string) {
  const prop = await db.property.findUnique({
    where: { id: propertyId },
    select: { id: true, code: true, title: true, hostId: true, agentId: true, status: true },
  });
  if (!prop) throw notFound("آگهی یافت نشد");
  if (prop.hostId !== user.id && prop.agentId !== user.id && !isAdmin(user)) throw forbidden();
  return prop;
}

async function requireAdminRow(user: SafeUser, verificationId: string) {
  if (!isAdmin(user)) throw forbidden("این عملیات فقط برای مدیران سامانه است");
  const row = await db.propertyVerification.findUnique({
    where: { id: verificationId },
    include: {
      property: { select: { id: true, code: true, title: true, hostId: true, agentId: true, status: true } },
    },
  });
  if (!row) throw notFound("درخواست اعتبارسنجی یافت نشد");
  return row;
}

async function notifyAdmins(title: string, body: string, link: string) {
  const admins = await db.user.findMany({ where: { role: { in: ADMIN_ROLES } }, select: { id: true } });
  if (!admins.length) return;
  await db.notification.createMany({
    data: admins.map((a) => ({ userId: a.id, type: "LISTING", title, body, link })),
  });
}

async function notifyUser(userId: string | null | undefined, title: string, body: string, link: string) {
  if (!userId) return;
  await db.notification.create({ data: { userId, type: "LISTING", title, body, link } }).catch(() => {});
}

/** Owner/agent submits (or re-submits) a verification request for one kind. */
export async function requestVerification(
  user: SafeUser,
  propertyId: string,
  kind: string,
  evidenceUrl?: string | null
) {
  if (!VERIFICATION_KINDS[kind]) throw badRequest("نوع اعتبارسنجی نامعتبر است");
  const prop = await requireOwnershipRow(user, propertyId);

  const existing = await db.propertyVerification.findUnique({
    where: { propertyId_kind: { propertyId, kind } },
  });
  if (existing) {
    if (existing.status === "VERIFIED" && (!existing.expiresAt || existing.expiresAt > new Date())) {
      throw badRequest("این مورد هم‌اکنون تأییدشده است");
    }
    if (existing.status === "PENDING") {
      throw badRequest("این مورد قبلاً ثبت شده و در انتظار بررسی است");
    }
  }

  const row = await db.propertyVerification.upsert({
    where: { propertyId_kind: { propertyId, kind } },
    create: {
      propertyId,
      kind,
      status: "PENDING",
      requesterId: user.id,
      evidenceUrl: evidenceUrl?.trim() || null,
    },
    update: {
      status: "PENDING",
      requesterId: user.id,
      evidenceUrl: evidenceUrl?.trim() || null,
      note: null,
      reviewedAt: null,
      expiresAt: null,
      reviewerId: null,
    },
  });

  await db.verificationEvent.create({
    data: { verificationId: row.id, type: "SUBMITTED", actorId: user.id, message: evidenceUrl?.trim() ? "همراه با مدرک" : null },
  });

  await audit({
    actorId: user.id,
    action: "VERIFICATION_REQUESTED",
    entity: "Property",
    entityId: propertyId,
    meta: { kind, code: prop.code },
  });

  await notifyAdmins(
    "درخواست اعتبارسنجی جدید",
    `برای آگهی «${prop.title}» (${prop.code}) درخواست اعتبارسنجی «${VERIFICATION_KINDS[kind]}» ثبت شد.`,
    "#/admin/trust"
  );

  void notifyEvent({
    eventKey: "LISTING_VERIFICATION_REQUESTED",
    payload: { title: prop.title, code: prop.code, kind, kindLabel: VERIFICATION_KINDS[kind] },
    dedupeKey: `LISTING_VERIFICATION_REQUESTED:${row.id}:${row.updatedAt.getTime()}`,
  });

  return { ok: true, id: row.id, status: row.status };
}

/** Admin list of verification requests with property/requester context. */
export async function adminListVerifications(user: SafeUser, status?: string) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  const where = status && status !== "ALL" ? { status } : {};
  const rows = await db.propertyVerification.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }],
    take: 200,
    include: {
      property: {
        select: {
          id: true, code: true, title: true, status: true, hostId: true, agentId: true, type: true, transactionType: true,
          host: { select: { id: true, fullName: true, phone: true, role: true, isHostVerified: true } },
          agent: { select: { id: true, fullName: true, phone: true, role: true, agentProfile: { select: { agencyName: true, isActive: true } } } },
          _count: { select: { complaints: true } },
        },
      },
      reviewer: { select: { fullName: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    kindLabel: VERIFICATION_KINDS[r.kind] ?? r.kind,
    status: r.status,
    statusLabel: VERIFICATION_STATUSES[r.status] ?? r.status,
    evidenceUrl: r.evidenceUrl,
    note: r.note,
    reviewedAt: r.reviewedAt,
    expiresAt: r.expiresAt,
    expired: !!(r.expiresAt && r.expiresAt < new Date() && r.status === "VERIFIED"),
    reviewerName: r.reviewer?.fullName ?? null,
    updatedAt: r.updatedAt,
    createdAt: r.createdAt,
    property: {
      id: r.property.id,
      code: r.property.code,
      title: r.property.title,
      status: r.property.status,
      hostName: r.property.host?.fullName ?? null,
      hostPhone: r.property.host?.phone ?? null,
      hostVerified: r.property.host?.isHostVerified ?? false,
      agentName: r.property.agent?.fullName ?? null,
      agencyName: r.property.agent?.agentProfile?.agencyName ?? null,
      agentActive: r.property.agent?.agentProfile?.isActive ?? null,
      openReports: r.property._count.complaints,
    },
  }));
}

/** Admin decision on a verification request (verify / reject / needs-more). */
export async function adminSetVerification(
  user: SafeUser,
  verificationId: string,
  status: string,
  note?: string | null,
  expiresInDays?: number | null
) {
  if (!["VERIFIED", "REJECTED", "NEEDS_MORE", "PENDING"].includes(status)) {
    throw badRequest("وضعیت اعتبارسنجی نامعتبر است");
  }
  const row = await requireAdminRow(user, verificationId);
  if (status === "PENDING") throw badRequest("بازگرداندن به در انتظار بررسی از این مسیر مجاز نیست");

  const days = expiresInDays ?? DEFAULT_EXPIRY_DAYS[row.kind] ?? null;
  const expiresAt = status === "VERIFIED" && days ? new Date(Date.now() + days * 86400000) : null;
  const reviewedAt = status === "VERIFIED" || status === "REJECTED" || status === "NEEDS_MORE" ? new Date() : null;

  const updated = await db.propertyVerification.update({
    where: { id: row.id },
    data: {
      status,
      note: note?.trim() || null,
      reviewerId: user.id,
      reviewedAt,
      expiresAt: status === "VERIFIED" ? expiresAt : null,
    },
  });

  await db.verificationEvent.create({
    data: { verificationId: row.id, type: status, actorId: user.id, message: note?.trim() || null },
  });

  await audit({
    actorId: user.id,
    action: `VERIFICATION_${status}`,
    entity: "Property",
    entityId: row.property.id,
    meta: { kind: row.kind, code: row.property.code, note: note?.trim() ?? null },
  });

  const kindLabel = VERIFICATION_KINDS[row.kind] ?? row.kind;
  if (status === "VERIFIED") {
    await notifyUser(
      row.property.hostId,
      "اعتبارسنجی تأیید شد",
      `مورد «${kindLabel}» برای آگهی «${row.property.title}» تأیید شد و در صفحه ملک نمایش داده می‌شود.`,
      `#/property/${row.property.id}`
    );
    void notifyEvent({
      eventKey: "LISTING_VERIFICATION_VERIFIED",
      payload: { title: row.property.title, code: row.property.code, kindLabel, expiresAt },
      dedupeKey: `LISTING_VERIFICATION_VERIFIED:${updated.id}:${updated.updatedAt.getTime()}`,
    });
  } else if (status === "REJECTED") {
    await notifyUser(
      row.property.hostId,
      "درخواست اعتبارسنجی رد شد",
      `مورد «${kindLabel}» برای آگهی «${row.property.title}» رد شد. ${note?.trim() ?? "با پشتیبانی تماس بگیرید."}`,
      `#/listings`
    );
    void notifyEvent({
      eventKey: "LISTING_VERIFICATION_REJECTED",
      payload: { title: row.property.title, code: row.property.code, kindLabel, note: note?.trim() ?? "" },
      dedupeKey: `LISTING_VERIFICATION_REJECTED:${updated.id}:${updated.updatedAt.getTime()}`,
    });
  } else {
    await notifyUser(
      row.property.hostId,
      "نیازمند مدارک بیشتر",
      `برای «${kindLabel}» آگهی «${row.property.title}» مدارک بیشتری لازم است. ${note?.trim() ?? ""}`,
      `#/listings`
    );
  }

  return { ok: true, id: updated.id, status: updated.status, expiresAt: updated.expiresAt };
}

/** Admin asks the owner for more documents (NEEDS_MORE + explicit event). */
export async function adminRequestDocuments(user: SafeUser, verificationId: string, note?: string | null) {
  const res = await adminSetVerification(user, verificationId, "NEEDS_MORE", note ?? "لطفاً مدارک کامل‌تر بارگذاری کنید");
  const row = await db.propertyVerification.findUnique({ where: { id: verificationId }, select: { id: true } });
  if (row) {
    await db.verificationEvent.create({
      data: { verificationId: row.id, type: "DOCS_REQUESTED", actorId: user.id, message: note?.trim() || null },
    });
  }
  return res;
}

/** Owner/agent view: verification rows of one listing. */
export async function myVerificationRows(user: SafeUser, propertyId: string) {
  await requireOwnershipRow(user, propertyId);
  const rows = await db.propertyVerification.findMany({
    where: { propertyId },
    orderBy: { updatedAt: "desc" },
    include: { events: { orderBy: { createdAt: "desc" }, take: 5 } },
  });
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    kindLabel: VERIFICATION_KINDS[r.kind] ?? r.kind,
    status: r.status,
    statusLabel: VERIFICATION_STATUSES[r.status] ?? r.status,
    expired: !!(r.status === "VERIFIED" && r.expiresAt && r.expiresAt < new Date()),
    note: r.note,
    expiresAt: r.expiresAt,
    updatedAt: r.updatedAt,
    lastEvent: r.events[0] ? { type: r.events[0].type, message: r.events[0].message, createdAt: r.events[0].createdAt } : null,
  }));
}

export type TrustBadge = {
  kind: string;
  label: string;
  verified: boolean;
  status: string | null;
  verifiedAt: string | Date | null;
  expiresAt: string | Date | null;
  expired: boolean;
};

/**
 * Public trust summary for the property page (and dashboards).
 * Honesty rules: a VERIFIED badge past its expiry is reported as expired and
 * NOT verified; nothing here implies a legal guarantee.
 */
export async function trustSummary(propertyId: string): Promise<TrustBadge[]> {
  const rows = await db.propertyVerification.findMany({
    where: { propertyId },
    select: { kind: true, status: true, reviewedAt: true, expiresAt: true },
  });
  const now = new Date();
  return VERIFICATION_KIND_KEYS.map((kind) => {
    const row = rows.find((r) => r.kind === kind);
    const expired = !!(row?.expiresAt && row.expiresAt < now && row.status === "VERIFIED");
    const verified = !!row && row.status === "VERIFIED" && !expired;
    return {
      kind,
      label: VERIFICATION_KINDS[kind],
      verified,
      status: row?.status ?? null,
      verifiedAt: verified ? row!.reviewedAt : null,
      expiresAt: row?.expiresAt ?? null,
      expired,
    };
  });
}

/**
 * Hourly sweep: flag VERIFIED rows past their validity window.
 * The row KEEPS its VERIFIED status with the (past) expiry so the public
 * panel can honestly render "previous verification expired" instead of a
 * misleading pending state; an EXPIRED history event is recorded once.
 */
export async function expireStaleVerifications() {
  const stale = await db.propertyVerification.findMany({
    where: { status: "VERIFIED", expiresAt: { lt: new Date() } },
    select: { id: true, events: { where: { type: "EXPIRED" }, select: { id: true }, take: 1 } },
    take: 200,
  });
  let count = 0;
  for (const row of stale) {
    if (row.events.length) continue; // already flagged once — never spam the history
    await db.verificationEvent.create({
      data: { verificationId: row.id, type: "EXPIRED", message: "مهلت اعتبار این تأیید به پایان رسید" },
    });
    count++;
  }
  return { expired: count };
}
