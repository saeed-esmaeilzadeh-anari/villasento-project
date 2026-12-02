import { z } from "zod";
import { db } from "@/lib/db";
import { badRequest, forbidden, notFound } from "./guard";
import type { SafeUser } from "./guard";
import { notifyEvent } from "@/server/bots/events";
import { enqueueDirect } from "@/server/bots/direct";
import { faNum, money, PROPERTY_TYPE_LABELS, TRANSACTION_TYPE_LABELS } from "@/lib/fa";

/**
 * Reverse market (بازار معکوس) — buyers/renters publish what they are looking
 * for; owners and agents of PUBLISHED listings respond by introducing one of
 * their own listings. Every mutation is authorized server-side; the requester
 * is notified in-site (and via their connected bot chat, if any).
 */

export const REQUEST_STATUSES = ["OPEN", "FULFILLED", "CLOSED", "BLOCKED"] as const;
export const OFFER_STATUSES = ["SENT", "ACCEPTED", "REJECTED"] as const;

const PHONE_RE = /^09\d{9}$/;
const TT_KEYS = Object.keys(TRANSACTION_TYPE_LABELS);
const TYPE_KEYS = Object.keys(PROPERTY_TYPE_LABELS);

export const createRequestSchema = z.object({
  name: z.string().trim().min(2, "نام را وارد کنید").max(80),
  phone: z.string().trim().regex(PHONE_RE, "شمارهٔ موبایل معتبر نیست (۰۹xxxxxxxxx)"),
  transactionType: z.enum(TT_KEYS as [string, ...string[]]),
  propertyType: z.enum(TYPE_KEYS as [string, ...string[]]),
  cityId: z.string().trim().max(40).optional().nullable(),
  regionId: z.string().trim().max(40).optional().nullable(),
  minPrice: z.number().min(0).optional().nullable(),
  maxPrice: z.number().min(0).optional().nullable(),
  minSize: z.number().int().min(0).max(1_000_000).optional().nullable(),
  minBedrooms: z.number().int().min(0).max(30).optional().nullable(),
  description: z.string().trim().max(1000).optional().default(""),
}).refine((v) => !v.maxPrice || !v.minPrice || v.maxPrice >= v.minPrice, {
  message: "سقف قیمت باید از کف قیمت بیشتر یا برابر باشد",
  path: ["maxPrice"],
});

export const createOfferSchema = z.object({
  propertyId: z.string().trim().min(1),
  message: z.string().trim().max(600).optional().default(""),
});

export type RequestT = {
  id: string;
  name: string;
  phone: string;
  transactionType: string; transactionTypeLabel: string;
  propertyType: string; propertyTypeLabel: string;
  cityId: string | null; city: string | null;
  regionId: string | null; region: string | null;
  minPrice: number | null; maxPrice: number | null;
  minSize: number | null; minBedrooms: number | null;
  description: string;
  status: string; statusLabel: string;
  offersCount: number;
  createdAt: string;
  mine?: boolean;
};

const REQUEST_STATUS_LABELS: Record<string, string> = {
  OPEN: "باز", FULFILLED: "پیدا شد", CLOSED: "بسته‌شده", BLOCKED: "مسدود",
};

export function requestStatusLabel(s: string): string {
  return REQUEST_STATUS_LABELS[s] ?? s;
}

function priceBand(min: number | null, max: number | null): string | null {
  if (min == null && max == null) return null;
  const from = min != null ? money(min) : null;
  const to = max != null ? money(max) : null;
  if (from && to) return `از ${from} تا ${to}`;
  if (to) return `تا ${to}`;
  return `از ${from}`;
}

function mapRequest(
  r: {
    id: string; userId: string | null; name: string; phone: string; transactionType: string; propertyType: string;
    cityId: string | null; city?: { name: string } | null;
    regionId: string | null; region?: { name: string } | null;
    minPrice: number | null; maxPrice: number | null;
    minSize: number | null; minBedrooms: number | null;
    description: string; status: string; createdAt: Date;
    _count?: { offers: number };
  },
  viewerId?: string,
  maskPhone = true,
): RequestT {
  return {
    id: r.id,
    name: r.name,
    phone: maskPhone && r.phone ? r.phone.slice(0, 4) + "****" + r.phone.slice(-3) : r.phone,
    transactionType: r.transactionType,
    transactionTypeLabel: TRANSACTION_TYPE_LABELS[r.transactionType] ?? r.transactionType,
    propertyType: r.propertyType,
    propertyTypeLabel: PROPERTY_TYPE_LABELS[r.propertyType] ?? r.propertyType,
    cityId: r.cityId,
    city: r.city?.name ?? null,
    regionId: r.regionId,
    region: r.region?.name ?? null,
    minPrice: r.minPrice,
    maxPrice: r.maxPrice,
    minSize: r.minSize,
    minBedrooms: r.minBedrooms,
    description: r.description,
    status: r.status,
    statusLabel: requestStatusLabel(r.status),
    offersCount: r._count?.offers ?? 0,
    createdAt: r.createdAt.toISOString(),
    mine: viewerId ? r.userId === viewerId : undefined,
  };
}

/** Public list of open requests (newest first). Phone numbers are masked. */
export async function listRequests(p: {
  page?: number; pageSize?: number; transactionType?: string; propertyType?: string; cityId?: string;
}, viewerId?: string) {
  const page = Math.max(1, p.page ?? 1);
  const pageSize = Math.min(24, Math.max(1, p.pageSize ?? 12));
  const where: Record<string, unknown> = { status: "OPEN" };
  if (p.transactionType) where.transactionType = p.transactionType;
  if (p.propertyType) where.propertyType = p.propertyType;
  if (p.cityId) where.cityId = p.cityId;
  const [total, rows] = await Promise.all([
    db.propertyRequest.count({ where }),
    db.propertyRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        city: { select: { name: true } },
        region: { select: { name: true } },
        _count: { select: { offers: true } },
      },
    }),
  ]);
  return {
    items: rows.map((r) => mapRequest(r, viewerId)),
    total, page, pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function createRequest(user: SafeUser | null, input: z.infer<typeof createRequestSchema>) {
  const row = await db.propertyRequest.create({
    data: {
      userId: user?.id ?? null,
      name: input.name,
      phone: input.phone,
      transactionType: input.transactionType,
      propertyType: input.propertyType,
      cityId: input.cityId || null,
      regionId: input.regionId || null,
      minPrice: input.minPrice ?? null,
      maxPrice: input.maxPrice ?? null,
      minSize: input.minSize ?? null,
      minBedrooms: input.minBedrooms ?? null,
      description: input.description ?? "",
    },
  });
  if (user) {
    await db.notification.create({
      data: {
        userId: user.id, type: "REQUEST",
        title: "درخواست شما در بازار معکوس ثبت شد",
        body: `درخواست «${PROPERTY_TYPE_LABELS[input.propertyType]} — ${TRANSACTION_TYPE_LABELS[input.transactionType]}» ثبت شد؛ به‌محض معرفی ملک هم‌خوان از سمت مشاوران مطلع می‌شوید.`,
        link: "/requests",
      },
    }).catch(() => {});
  }
  // Admin-facing bots event (catalog-controlled)
  await notifyEvent({
    eventKey: "PROPERTY_REQUEST_CREATED",
    payload: {
      requestId: row.id.slice(-8),
      name: input.name,
      phone: input.phone,
      kind: `${PROPERTY_TYPE_LABELS[input.propertyType]} — ${TRANSACTION_TYPE_LABELS[input.transactionType]}`,
      budget: priceBand(input.minPrice ?? null, input.maxPrice ?? null) ?? "بدون سقف مشخص",
    },
    dedupeKey: `PROPERTY_REQUEST_CREATED:${row.id}`,
  });
  return { id: row.id };
}

export async function myRequests(user: SafeUser, includeOffers: boolean) {
  const rows = await db.propertyRequest.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      city: { select: { name: true } },
      region: { select: { name: true } },
      _count: { select: { offers: true } },
      offers: {
        orderBy: { createdAt: "desc" as const },
        take: 20,
        include: {
          property: {
            select: {
              id: true, code: true, slug: true, title: true, transactionType: true,
              salePrice: true, rahnAmount: true, rentAmount: true,
              images: { orderBy: { sort: "asc" as const }, take: 1, select: { url: true } },
            },
          },
          user: { select: { fullName: true } },
        },
      },
    },
  });
  return rows.map((r) => ({
    ...mapRequest(r, user.id, false),
    offers: r.offers
      ? r.offers.map((o) => ({
          id: o.id,
          status: o.status,
          message: o.message,
          createdAt: o.createdAt.toISOString(),
          offerer: o.user?.fullName || "کاربر",
          property: {
            id: o.property.id,
            code: o.property.code,
            title: o.property.title,
            url: o.property.slug ? `/property/${o.property.slug}` : `/property/${o.property.id}`,
            price: priceLineOf(o.property),
            image: o.property.images[0]?.url ?? null,
          },
        }))
      : undefined,
  }));
}

function priceLineOf(p: { transactionType: string; salePrice: number | null; rahnAmount: number | null; rentAmount: number | null }): string {
  if (p.transactionType === "SALE") return p.salePrice != null ? money(p.salePrice) : "توافقی";
  if (p.transactionType === "RAHN") {
    const r = p.rentAmount != null && p.rentAmount > 0 ? ` + ${money(p.rentAmount)}` : "";
    return p.rahnAmount != null ? money(p.rahnAmount) + r : "توافقی";
  }
  return p.rentAmount != null ? money(p.rentAmount) + " شبانه" : "توافقی";
}

async function assertOwnRequest(user: SafeUser, id: string) {
  const row = await db.propertyRequest.findUnique({ where: { id } });
  if (!row) throw notFound("درخواست یافت نشد");
  if (row.userId !== user.id) throw forbidden("این درخواست متعلق به شما نیست");
  return row;
}

/** Close or mark fulfilled — only by the requester. */
export async function closeRequest(user: SafeUser, id: string, status: "FULFILLED" | "CLOSED") {
  await assertOwnRequest(user, id);
  const row = await db.propertyRequest.update({ where: { id }, data: { status } });
  return { id: row.id, status: row.status };
}

async function notifyUser(userId: string | null, title: string, body: string, link: string, htmlBody?: string) {
  if (!userId) return;
  await db.notification.create({ data: { userId, type: "REQUEST", title, body, link } }).catch(() => {});
  const bindings = await db.botChatBinding.findMany({
    where: { userId, status: "ACTIVE" }, select: { provider: true, chatId: true },
  }).catch(() => []);
  const html = htmlBody ?? `<b>${title}</b>\n${body}`;
  for (const b of bindings) {
    await enqueueDirect({
      provider: b.provider as "BALE" | "TELEGRAM",
      chatId: b.chatId,
      message: { text: html, disablePreview: true },
      dedupeKey: `req:${link}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
    });
  }
}

/** Owner/agent introduces one of their own PUBLISHED listings to an open request. */
export async function createOffer(user: SafeUser, requestId: string, input: z.infer<typeof createOfferSchema>) {
  const request = await db.propertyRequest.findUnique({ where: { id: requestId } });
  if (!request) throw notFound("درخواست یافت نشد");
  if (request.status !== "OPEN") throw badRequest("این درخواست دیگر باز نیست");
  if (request.userId === user.id) throw badRequest("برای درخواست خودتان نمی‌توانید پیشنهاد ثبت کنید");

  const property = await db.property.findUnique({
    where: { id: input.propertyId },
    select: { id: true, status: true, hostId: true, agentId: true, title: true, code: true, slug: true, transactionType: true, salePrice: true, rahnAmount: true, rentAmount: true },
  });
  if (!property) throw notFound("ملک یافت نشد");
  if (property.hostId !== user.id && property.agentId !== user.id) {
    throw forbidden("فقط می‌توانید ملک خودتان را معرفی کنید");
  }
  if (property.status !== "PUBLISHED") throw badRequest("فقط آگهی منتشرشده قابل معرفی است");

  const dupe = await db.propertyRequestOffer.findUnique({
    where: { requestId_propertyId: { requestId, propertyId: property.id } },
  });
  if (dupe) throw badRequest("این ملک قبلاً برای این درخواست معرفی شده است");

  const offer = await db.propertyRequestOffer.create({
    data: {
      requestId,
      propertyId: property.id,
      userId: user.id,
      message: input.message ?? "",
    },
  });

  const url = property.slug ? `/property/${property.slug}` : `/property/${property.id}`;
  await notifyUser(
    request.userId,
    "یک ملک هم‌خوان با درخواست شما معرفی شد",
    `«${property.title}» (${property.code}) — ${priceLineOf(property)}`,
    url,
    `<b>یک ملک هم‌خوان با درخواست شما معرفی شد</b>\n«${property.title}» (${property.code})\n<a href="${url}">مشاهدهٔ ملک</a>`
  );
  // Tell agents/admins someone is active on the reverse market (catalog-controlled)
  await notifyEvent({
    eventKey: "PROPERTY_REQUEST_CREATED",
    payload: {
      requestId: request.id.slice(-8),
      name: "پیشنهاد جدید بازار معکوس",
      phone: "—",
      kind: `${PROPERTY_TYPE_LABELS[request.propertyType]} — ${TRANSACTION_TYPE_LABELS[request.transactionType]}`,
      budget: "پیشنهاد ثبت شد",
    },
    dedupeKey: `REQ_OFFER:${offer.id}`,
  }).catch(() => {});

  return { id: offer.id };
}

async function assertOwnOfferRequest(user: SafeUser, offerId: string) {
  const offer = await db.propertyRequestOffer.findUnique({
    where: { id: offerId },
    include: { request: { select: { id: true, userId: true, status: true } } },
  });
  if (!offer) throw notFound("پیشنهاد یافت نشد");
  if (offer.request.userId !== user.id) throw forbidden("این پیشنهاد متعلق به درخواست شما نیست");
  return offer;
}

/** Requester accepts or rejects a received offer. */
export async function respondToOffer(user: SafeUser, offerId: string, action: "ACCEPT" | "REJECT") {
  const offer = await assertOwnOfferRequest(user, offerId);
  if (offer.status !== "SENT") throw badRequest("این پیشنهاد قبلاً پاسخ داده شده است");
  if (offer.request.status !== "OPEN") throw badRequest("این درخواست دیگر باز نیست");

  const status = action === "ACCEPT" ? "ACCEPTED" : "REJECTED";
  await db.$transaction(async (tx) => {
    await tx.propertyRequestOffer.update({ where: { id: offerId }, data: { status } });
    if (action === "ACCEPT") {
      await tx.propertyRequest.update({ where: { id: offer.request.id }, data: { status: "FULFILLED" } });
    }
  });

  const p = await db.property.findUnique({
    where: { id: offer.propertyId },
    select: { title: true, slug: true },
  });
  const url = p?.slug ? `/property/${p.slug}` : "/account/requests";
  await notifyUser(
    offer.userId,
    action === "ACCEPT" ? "پیشنهاد شما پذیرفته شد" : "پیشنهاد شما رد شد",
    p ? `درخواست‌دهنده دربارهٔ «${p.title}» پاسخ داد` : "درخواست‌دهنده به پیشنهاد شما پاسخ داد",
    url
  );
  return { ok: true, status };
}

/** Signals for agents: open requests roughly matching the agent's published listings. */
export async function matchingRequestCount(user: SafeUser): Promise<number> {
  const props = await db.property.findMany({
    where: {
      status: "PUBLISHED",
      OR: [{ hostId: user.id }, { agentId: user.id }],
    },
    select: { transactionType: true, type: true, cityId: true, salePrice: true, rahnAmount: true, rentAmount: true },
    take: 50,
  });
  if (!props.length) return 0;

  const tts = [...new Set(props.map((p) => p.transactionType))];
  const open = await db.propertyRequest.findMany({
    where: { status: "OPEN", transactionType: { in: tts } },
    select: { id: true, transactionType: true, propertyType: true, cityId: true, minPrice: true, maxPrice: true },
    take: 200,
  });

  let count = 0;
  for (const req of open) {
    const match = props.some((p) => {
      if (p.transactionType !== req.transactionType) return false;
      if (req.cityId && p.cityId !== req.cityId) return false;
      const price = p.transactionType === "SALE" ? p.salePrice : p.transactionType === "RAHN" ? p.rahnAmount : p.rentAmount;
      if (price == null) return false;
      if (req.maxPrice != null && price > req.maxPrice) return false;
      if (req.minPrice != null && price < req.minPrice) return false;
      return true;
    });
    if (match) count++;
  }
  return count;
}

export function priceBandLabel(min: number | null, max: number | null): string | null {
  return priceBand(min, max);
}

export { priceLineOf };

export const requestCounters = {
  open: () => db.propertyRequest.count({ where: { status: "OPEN" } }),
};

export function faCount(n: number): string {
  return faNum(n);
}

// ───────────────────── Detail + offers listing ─────────────────────

/** Single request detail. The owner (or an admin) sees the real phone. */
export async function requestDetail(id: string, viewerId: string | null, isAdmin = false) {
  const r = await db.propertyRequest.findUnique({
    where: { id },
    include: {
      city: { select: { name: true } },
      region: { select: { name: true } },
      _count: { select: { offers: true } },
    },
  });
  if (!r) throw notFound("درخواست یافت نشد");
  const owner = !!viewerId && r.userId === viewerId;
  return mapRequest(r, viewerId ?? undefined, !(owner || isAdmin));
}

/** Offers of one request — requester sees them with property info. */
export async function requestOffers(user: SafeUser, requestId: string) {
  const request = await db.propertyRequest.findUnique({ where: { id: requestId } });
  if (!request) throw notFound("درخواست یافت نشد");
  if (request.userId !== user.id && user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") {
    throw forbidden("فقط صاحب درخواست به پیشنهادها دسترسی دارد");
  }
  const rows = await db.propertyRequestOffer.findMany({
    where: { requestId },
    orderBy: { createdAt: "desc" },
    include: {
      property: {
        select: {
          id: true, code: true, slug: true, title: true, transactionType: true,
          salePrice: true, rahnAmount: true, rentAmount: true,
          images: { orderBy: { sort: "asc" }, take: 1, select: { url: true } },
        },
      },
      user: { select: { fullName: true, phone: true } },
    },
  });
  return rows.map((o) => ({
    id: o.id,
    status: o.status,
    message: o.message,
    createdAt: o.createdAt.toISOString(),
    offerer: o.user?.fullName || "کاربر",
    property: {
      id: o.property.id,
      code: o.property.code,
      title: o.property.title,
      url: o.property.slug ? `/property/${o.property.slug}` : `/property/${o.property.id}`,
      price: priceLineOf(o.property),
      image: o.property.images[0]?.url ?? null,
    },
  }));
}
