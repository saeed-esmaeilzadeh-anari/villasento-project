import { cookies } from "next/headers";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { db, assertSupportPrismaClient } from "@/lib/db";
import { badRequest, forbidden, notFound } from "../http";
import { limitOrThrow } from "../rateLimit";
import { audit } from "../audit";
import type { SafeUser } from "../session";
import type { SupportConversation, SupportMessage } from "@prisma/client";
import { notifyEvent } from "@/server/bots/events";
import {
  connectedVisitorCount,
  hasConnectionFor,
  pushToAgents,
  pushToUserAndAgents,
} from "../realtime";
import {
  SUPPORT_AGENT_ROLES,
  isSupportAgentRole,
  isSupportVisitorRole,
  canAccessSupportConversation,
  resolveSupportAgentPresence,
} from "@/lib/supportPresence";

export { SUPPORT_AGENT_ROLES };

// ───────────────────────── constants ─────────────────────────



export const SUPPORT_CATEGORIES: { key: string; label: string }[] = [
  { key: "LISTING_CREATE", label: "مشکل ثبت آگهی ملک" },
  { key: "STAY_CREATE", label: "مشکل ثبت اقامتگاه" },
  { key: "LISTING_FOLLOWUP", label: "پیگیری آگهی" },
  { key: "LISTING_EDIT", label: "مشکل ویرایش آگهی" },
  { key: "UPLOAD", label: "مشکل آپلود تصاویر یا ویدئو" },
  { key: "BUY_SELL", label: "سؤال درباره خرید و فروش ملک" },
  { key: "RENT", label: "سؤال درباره اجاره" },
  { key: "RESERVATION", label: "مشکل رزرو اقامتگاه" },
  { key: "ACCOUNT", label: "مشکلات حساب کاربری" },
  { key: "PAYMENT", label: "مشکلات مالی و پرداخت" },
  { key: "OTHER", label: "سایر موارد" },
];

export const SUPPORT_STATUSES: { key: string; label: string }[] = [
  { key: "NEW", label: "جدید" },
  { key: "OPEN", label: "در انتظار رسیدگی" },
  { key: "IN_PROGRESS", label: "در حال رسیدگی" },
  { key: "WAITING_FOR_USER", label: "در انتظار کاربر" },
  { key: "WAITING_FOR_SUPPORT", label: "در انتظار پشتیبانی" },
  { key: "RESOLVED", label: "پاسخ داده شده" },
  { key: "CLOSED", label: "بسته شده" },
];

const GUEST_COOKIE = "support_guest";
const GUEST_MAX_AGE = 60 * 60 * 24 * 180; // 180 days
const TEXT_MAX = 2000;
const CONTEXT_MAX = 1500;
const FILE_MAX_MB = 10;
const FILE_MIME_WHITELIST = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const FILE_EXT_WHITELIST = [".jpg", ".jpeg", ".png", ".webp", ".pdf"];

/** Private storage for support attachments — deliberately OUTSIDE the public
 *  /api/files tree; downloads go through /api/support/file/[id] with a
 *  participation check. */
export const SUPPORT_UPLOAD_ROOT = resolve(
  process.env.SUPPORT_UPLOAD_DIR?.trim() || "uploads-private/support"
);

export function categoryLabel(key: string): string {
  return SUPPORT_CATEGORIES.find((c) => c.key === key)?.label ?? key;
}
export function statusLabel(key: string): string {
  return SUPPORT_STATUSES.find((s) => s.key === key)?.label ?? key;
}

// ───────────────────────── identity ─────────────────────────

export type SupportIdentity =
  | { kind: "user"; user: SafeUser }
  | { kind: "guest"; token: string };

export function isSupportAgent(user: { role: string }): boolean {
  return isSupportAgentRole(user.role);
}

function assertVisitorIdentity(identity: SupportIdentity): void {
  if (identity.kind === "user" && !isSupportVisitorRole(identity.user.role)) {
    throw forbidden("این حساب فقط از طریق پنل کارشناسی به گفتگوهای مشتریان دسترسی دارد");
  }
}

/** Resolve visitor identity: logged-in user wins, otherwise a stable signed
 *  guest session cookie (created on first bootstrap). */
export async function resolveIdentity(user: SafeUser | null): Promise<SupportIdentity> {
  if (user) return { kind: "user", user };
  const store = await cookies();
  const existing = store.get(GUEST_COOKIE)?.value;
  if (existing && /^[a-f0-9]{48}$/.test(existing)) return { kind: "guest", token: existing };
  const token = randomBytes(24).toString("hex");
  store.set(GUEST_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: GUEST_MAX_AGE,
    secure: process.env.NODE_ENV === "production",
  });
  return { kind: "guest", token };
}

function identityWhere(identity: SupportIdentity) {
  return identity.kind === "user"
    ? { userId: identity.user.id }
    : { guestToken: identity.token };
}

// ───────────────────────── conversation shape ─────────────────────────

export type SupportMessageT = {
  id: string;
  conversationId: string;
  senderId: string | null;
  senderType: "USER" | "AGENT" | "SYSTEM";
  messageType: "TEXT" | "FILE";
  content: string;
  fileUrl: string | null;
  fileName: string | null;
  fileSize: number | null;
  fileMime: string | null;
  status: string;
  deliveredAt: string | null;
  readAt: string | null;
  createdAt: string;
  senderName: string | null;
};

export type SupportConversationT = {
  id: string;
  subject: string;
  category: string;
  categoryLabel: string;
  status: string;
  statusLabel: string;
  priority: string;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  context: Record<string, unknown> | null;
  contextTitle: string | null;
  contextUrl: string | null;
  unreadForAgent: number;
  unreadForUser: number;
  lastMessageAt: string;
  firstResponseAt: string | null;
  closedAt: string | null;
  createdAt: string;
  guestName: string | null;
  guestPhone: string | null;
  user: { id: string; fullName: string | null; phone: string; avatarUrl: string | null } | null;
  assignedAgent: { id: string; fullName: string | null; avatarUrl: string | null } | null;
  lastMessage: { content: string; senderType: string; messageType: string; createdAt: string } | null;
};

function serializeContext(conv: SupportConversation): { context: Record<string, unknown> | null; title: string | null; url: string | null } {
  if (!conv.contextJson) return { context: null, title: null, url: null };
  try {
    const parsed = JSON.parse(conv.contextJson) as Record<string, unknown>;
    return {
      context: parsed,
      title: typeof parsed.title === "string" ? parsed.title : null,
      url: typeof parsed.url === "string" ? parsed.url : null,
    };
  } catch {
    return { context: null, title: null, url: null };
  }
}

function serializeConversation(
  conv: SupportConversation & {
    user?: { id: string; fullName: string | null; phone: string; avatarUrl: string | null } | null;
    assignedAgent?: { id: string; fullName: string | null; avatarUrl: string | null } | null;
    messages?: { content: string; senderType: string; messageType: string; createdAt: Date }[];
  }
): SupportConversationT {
  const { context, title, url } = serializeContext(conv);
  const last = conv.messages?.[0];
  return {
    id: conv.id,
    subject: conv.subject,
    category: conv.category,
    categoryLabel: categoryLabel(conv.category),
    status: conv.status,
    statusLabel: statusLabel(conv.status),
    priority: conv.priority,
    relatedEntityType: conv.relatedEntityType,
    relatedEntityId: conv.relatedEntityId,
    context,
    contextTitle: title,
    contextUrl: url,
    unreadForAgent: conv.unreadForAgent,
    unreadForUser: conv.unreadForUser,
    lastMessageAt: conv.lastMessageAt.toISOString(),
    firstResponseAt: conv.firstResponseAt?.toISOString() ?? null,
    closedAt: conv.closedAt?.toISOString() ?? null,
    createdAt: conv.createdAt.toISOString(),
    guestName: conv.guestName,
    guestPhone: conv.guestPhone,
    user: conv.user ?? null,
    assignedAgent: conv.assignedAgent ?? null,
    lastMessage: last
      ? { content: last.content, senderType: last.senderType, messageType: last.messageType, createdAt: last.createdAt.toISOString() }
      : null,
  };
}

const CONVERSATION_INCLUDE = {
  user: { select: { id: true, fullName: true, phone: true, avatarUrl: true } },
  assignedAgent: { select: { id: true, fullName: true, avatarUrl: true } },
  messages: {
    select: { content: true, senderType: true, messageType: true, createdAt: true },
    orderBy: { createdAt: "desc" as const },
    take: 1,
  },
};

function serializeMessage(m: SupportMessage, senderName: string | null): SupportMessageT {
  return {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    senderType: m.senderType as SupportMessageT["senderType"],
    messageType: m.messageType as SupportMessageT["messageType"],
    content: m.content,
    fileUrl: m.fileUrl,
    fileName: m.fileName,
    fileSize: m.fileSize,
    fileMime: m.fileMime,
    status: m.status,
    deliveredAt: m.deliveredAt?.toISOString() ?? null,
    readAt: m.readAt?.toISOString() ?? null,
    createdAt: m.createdAt.toISOString(),
    senderName,
  };
}

// ───────────────────────── access ─────────────────────────

async function getConversationForIdentity(identity: SupportIdentity, id: string) {
  assertSupportPrismaClient();
  const conv = await db.supportConversation.findUnique({ where: { id }, include: CONVERSATION_INCLUDE });
  if (!conv) throw notFound("گفتگو یافت نشد");
  if (identity.kind === "user") {
    if (canAccessSupportConversation(identity.user.role, identity.user.id, conv)) return conv;
    throw forbidden("به این گفتگو دسترسی ندارید یا امکان گفتگوی خودارجاعی وجود ندارد");
  }
  if (conv.guestToken === identity.token) return conv;
  throw forbidden("به این گفتگو دسترسی ندارید");
}

// ───────────────────────── visitor API ─────────────────────────

export async function bootstrap(identity: SupportIdentity) {
  assertVisitorIdentity(identity);
  assertSupportPrismaClient();
  const [conversations, unread] = await Promise.all([
    db.supportConversation.findMany({
      where: { ...identityWhere(identity), status: { not: "CLOSED" } },
      orderBy: { lastMessageAt: "desc" },
      take: 1,
    }),
    db.supportConversation.aggregate({
      where: identityWhere(identity),
      _sum: { unreadForUser: true },
    }),
  ]);
  return {
    identity: identity.kind === "user"
      ? { kind: "user" as const, id: identity.user.id, fullName: identity.user.fullName, avatarUrl: identity.user.avatarUrl, role: identity.user.role }
      : { kind: "guest" as const },
    unreadCount: unread._sum.unreadForUser ?? 0,
    openConversationId: conversations[0]?.id ?? null,
    agents: await onlineAgents(),
  };
}

export async function listConversations(identity: SupportIdentity) {
  assertVisitorIdentity(identity);
  assertSupportPrismaClient();
  const rows = await db.supportConversation.findMany({
    where: identityWhere(identity),
    include: CONVERSATION_INCLUDE,
    orderBy: { lastMessageAt: "desc" },
    take: 50,
  });
  return { items: rows.map(serializeConversation) };
}

export type ConversationContextInput = {
  type?: string;
  id?: string;
  title?: string;
  url?: string;
  image?: string;
  step?: string;
  note?: string;
};

async function resolveEntityContext(input: ConversationContextInput) {
  // Server verifies entity existence and uses the real title — never fabricates data.
  const type = input.type === "PROPERTY" || input.type === "STAY" || input.type === "LISTING_FLOW" ? input.type : null;
  let id = input.id?.trim().slice(0, 64) || null;
  let title = input.title?.trim().slice(0, 200) || null;
  let url = input.url?.trim().slice(0, 300) || null;
  if (type === "PROPERTY" && id) {
    const p = await db.property.findUnique({ where: { id }, select: { id: true, title: true, slug: true } }).catch(() => null);
    if (p) {
      title = p.title;
      url = url ?? `/property/${p.slug ?? p.id}`;
    } else {
      id = null; // unknown property → drop the id, keep only free-text note
    }
  }
  if (type === "STAY" && id) {
    const s = await db.property.findUnique({ where: { id }, select: { id: true, title: true, slug: true } }).catch(() => null);
    if (s) {
      title = s.title;
      url = url ?? `/stay/${s.slug ?? s.id}`;
    } else {
      id = null;
    }
  }
  return { type, id, title, url };
}

export async function createConversation(
  identity: SupportIdentity,
  input: { subject?: string; category?: string; context?: ConversationContextInput; guestName?: string; guestPhone?: string }
) {
  assertVisitorIdentity(identity);
  assertSupportPrismaClient();
  await limitOrThrow(
    identity.kind === "user" ? `supconv:${identity.user.id}` : `supconv:${identity.token}`,
    8,
    3600_000
  );
  const category = SUPPORT_CATEGORIES.some((c) => c.key === input.category) ? input.category! : "OTHER";
  const subject = input.subject?.trim().slice(0, 120) ?? "";
  const entity = await resolveEntityContext(input.context ?? {});
  const contextJson = entity.type || entity.title || entity.url
    ? JSON.stringify({
        type: entity.type, id: entity.id, title: entity.title, url: entity.url,
        step: input.context?.step?.slice(0, 80) || undefined,
        image: input.context?.image?.slice(0, 300) || undefined,
        note: input.context?.note?.trim().slice(0, 300) || undefined,
      })
    : "";
  const now = new Date();
  const conv = await db.supportConversation.create({
    data: {
      userId: identity.kind === "user" ? identity.user.id : null,
      guestToken: identity.kind === "guest" ? identity.token : null,
      guestName: identity.kind === "guest" ? input.guestName?.trim().slice(0, 60) || null : null,
      guestPhone: identity.kind === "guest" ? input.guestPhone?.trim().slice(0, 20) || null : null,
      subject,
      category,
      status: "NEW",
      relatedEntityType: entity.type,
      relatedEntityId: entity.id,
      contextJson,
      lastMessageAt: now,
    },
    include: CONVERSATION_INCLUDE,
  });

  // Real notifications for support agents on a brand-new conversation.
  const agents = await db.user.findMany({
    where: { role: { in: [...SUPPORT_AGENT_ROLES] }, isBlocked: false },
    select: { id: true },
    take: 20,
  });
  const who = identity.kind === "user"
    ? identity.user.fullName ?? identity.user.phone
    : input.guestName?.trim() || "مهمان";
  if (agents.length) {
    await db.notification.createMany({
      data: agents.map((a) => ({
        userId: a.id,
        type: "SUPPORT",
        title: "گفتگوی پشتیبانی جدید",
        body: `${who} گفتگویی با موضوع «${categoryLabel(category)}» شروع کرد.`,
        link: `/#/admin/support?c=${conv.id}`,
      })),
    });
    pushToAgents({ name: "notification", data: { kind: "NEW_CONVERSATION", conversationId: conv.id, title: "گفتگوی پشتیبانی جدید", body: `${who} — ${categoryLabel(category)}` } });
    pushToAgents({ name: "conversation", data: serializeConversation(conv) });
  }

  // Messenger bots: new support conversation (fire-and-forget).
  void notifyEvent({
    eventKey: "SUPPORT_CONVERSATION_CREATED",
    payload: {
      conversationId: conv.id.slice(-8),
      userName: who,
      subject: subject || "—",
      category: categoryLabel(category),
    },
    dedupeKey: `SUPPORT_CONV_CREATED:${conv.id}`,
  });

  return serializeConversation(conv);
}

export async function getThread(identity: SupportIdentity, conversationId: string, before?: string) {
  const conv = await getConversationForIdentity(identity, conversationId);
  const messages = await db.supportMessage.findMany({
    where: { conversationId },
    ...(before ? { cursor: { id: before }, skip: 1 } : {}),
    orderBy: { createdAt: "desc" },
    take: 40,
  });
  const senderIds = [...new Set(messages.map((m) => m.senderId).filter((v): v is string => !!v))];
  const senders = senderIds.length
    ? await db.user.findMany({ where: { id: { in: senderIds } }, select: { id: true, fullName: true, role: true } })
    : [];
  const senderName = (sid: string | null) =>
    sid ? senders.find((s) => s.id === sid)?.fullName ?? "کارشناس ویلاسنتو" : "کارشناس ویلاسنتو";
  return {
    conversation: serializeConversation(conv),
    messages: messages
      .slice()
      .reverse()
      .map((m) => serializeMessage(m, m.senderType === "USER" ? senderName(m.senderId) : "کارشناس ویلاسنتو")),
    hasMore: messages.length === 40,
  };
}

export async function sendMessage(
  identity: SupportIdentity,
  input: { conversationId: string; text?: string; messageType?: "TEXT" | "FILE"; fileRef?: string; fileName?: string; fileSize?: number; fileMime?: string }
) {
  await limitOrThrow(
    identity.kind === "user" ? `supmsg:${identity.user.id}` : `supmsg:${identity.token}`,
    40,
    60_000,
    "تعداد پیام‌ها بیش از حد مجاز است؛ کمی بعد تلاش کنید"
  );
  const text = (input.text ?? "").trim().slice(0, TEXT_MAX);
  const messageType = input.messageType === "FILE" ? "FILE" : "TEXT";
  if (messageType === "TEXT" && !text) throw badRequest("متن پیام خالی است");
  if (messageType === "FILE" && !input.fileRef) throw badRequest("فایل پیام یافت نشد");

  const conv = await getConversationForIdentity(identity, input.conversationId);
  if (conv.status === "CLOSED") throw badRequest("این گفتگو بسته شده است؛ لطفاً گفتگوی جدیدی شروع کنید");

  let fileUrl: string | null = null;
  let fileName: string | null = null;
  let fileSize: number | null = null;
  let fileMime: string | null = null;
  if (messageType === "FILE") {
    const saved = await validateFileRef(input.fileRef!);
    fileUrl = saved.relPath;
    fileName = (input.fileName || saved.relPath.split("/").pop() || "file").slice(0, 120);
    fileSize = saved.size;
    fileMime = saved.mime;
  }

  const senderType = identity.kind === "user" && isSupportAgent(identity.user) ? "AGENT" : "USER";
  const senderId = identity.kind === "user" ? identity.user.id : null;

  const created = await db.$transaction(async (tx) => {
    const msg = await tx.supportMessage.create({
      data: {
        conversationId: conv.id,
        senderId,
        senderType,
        messageType,
        content: text,
        fileUrl, fileName, fileSize, fileMime,
        status: "SENT",
      },
    });
    const isAgentMsg = senderType === "AGENT";
    await tx.supportConversation.update({
      where: { id: conv.id },
      data: {
        lastMessageAt: msg.createdAt,
        unreadForAgent: isAgentMsg ? 0 : { increment: 1 },
        unreadForUser: isAgentMsg ? { increment: 1 } : 0,
        status: isAgentMsg
          ? ["NEW", "OPEN", "WAITING_FOR_SUPPORT"].includes(conv.status) ? "IN_PROGRESS" : conv.status
          : conv.status === "IN_PROGRESS" || conv.status === "WAITING_FOR_USER"
            ? "WAITING_FOR_SUPPORT"
            : conv.status,
        firstResponseAt: isAgentMsg && !conv.firstResponseAt ? msg.createdAt : undefined,
      },
    });
    return msg;
  });

  const msgT = serializeMessage(created, senderType === "AGENT" ? "کارشناس ویلاسنتو" : null);

  // Notifications (real rows, deduped): assigned agent or all agents for user msgs.
  if (senderType === "USER") {
    await notifyAgentsOfMessage(conv, msgT, identity);
    // Messenger bots: customer message in an open conversation.
    void notifyEvent({
      eventKey: "SUPPORT_NEW_CUSTOMER_MESSAGE",
      payload: {
        conversationId: conv.id.slice(-8),
        userName: identity.kind === "user"
          ? identity.user.fullName ?? identity.user.phone
          : conv.guestName ?? "مهمان",
        excerpt: msgT.messageType === "FILE"
          ? `📎 فایل: ${msgT.fileName ?? ""}`
          : msgT.content.slice(0, 120),
      },
      dedupeKey: `SUPPORT_MSG:${created.id}`,
    });
  } else if (conv.userId) {
    await db.notification.create({
      data: {
        userId: conv.userId,
        type: "SUPPORT",
        title: "پاسخ پشتیبانی ویلاسنتو",
        body: text.slice(0, 120) || (fileName ?? "پیام جدید"),
        link: "/",
      },
    }).catch(() => {});
    void notifyEvent({
      eventKey: "SUPPORT_AGENT_REPLIED",
      payload: {
        conversationId: conv.id.slice(-8),
        agentName: identity.kind === "user" ? identity.user.fullName ?? "کارشناس" : "کارشناس",
      },
      dedupeKey: `SUPPORT_AGENT_REPLY:${created.id}`,
    });
  }

  // Real-time push: recipient side(s).
  pushToUserAndAgents(conv.userId, conv.guestToken, { name: "message", data: msgT });
  const refreshed = await db.supportConversation.findUnique({ where: { id: conv.id }, include: CONVERSATION_INCLUDE });
  if (refreshed) {
    pushToUserAndAgents(conv.userId, conv.guestToken, { name: "conversation", data: serializeConversation(refreshed) });
  }

  // Delivered immediately when the recipient has a live SSE connection.
  const deliveredNow = hasConnectionFor(conv.userId, conv.guestToken);
  if (deliveredNow) {
    const updated = await db.supportMessage.update({
      where: { id: created.id },
      data: { deliveredAt: new Date() },
    }).catch(() => null);
    if (updated) {
      pushToUserAndAgents(conv.userId, conv.guestToken, {
        name: "read",
        data: { conversationId: conv.id, messageId: updated.id, kind: "DELIVERED", at: updated.deliveredAt?.toISOString() },
      });
    }
  }
  return { message: { ...msgT, deliveredAt: deliveredNow ? new Date().toISOString() : msgT.deliveredAt } };
}

async function notifyAgentsOfMessage(
  conv: SupportConversation & { user?: unknown },
  msg: SupportMessageT,
  identity: SupportIdentity
) {
  const targets: string[] = [];
  if (conv.assignedAgentId) {
    targets.push(conv.assignedAgentId);
  } else {
    const agents = await db.user.findMany({
      where: { role: { in: [...SUPPORT_AGENT_ROLES] }, isBlocked: false },
      select: { id: true },
      take: 20,
    });
    targets.push(...agents.map((a) => a.id));
  }
  if (!targets.length) return;
  const who = identity.kind === "user"
    ? identity.user.fullName ?? identity.user.phone
    : conv.guestName ?? "مهمان";
  const preview = msg.messageType === "FILE" ? `فایل: ${msg.fileName ?? ""}` : msg.content.slice(0, 120);
  try {
    await db.notification.createMany({
      data: targets.map((id) => ({
        userId: id,
        type: "SUPPORT",
        title: `پیام جدید از ${who}`,
        body: preview,
        link: `/#/admin/support?c=${conv.id}`,
      })),
    });
  } catch { /* notifications are best-effort */ }
}

// ───────────────────────── read receipts ─────────────────────────

export async function markRead(identity: SupportIdentity, conversationId: string) {
  assertSupportPrismaClient();
  const conv = await getConversationForIdentity(identity, conversationId);
  const viewerIsAgent = identity.kind === "user" && isSupportAgent(identity.user);
  const counterpartType = viewerIsAgent ? "USER" : "AGENT";
  const now = new Date();

  // Keep the message receipts and denormalized unread counter in one transaction.
  // This prevents a concurrent incoming message from being lost between the
  // updateMany(readAt) and resetting unreadForAgent/unreadForUser.
  const marked = await db.$transaction(async (tx) => {
    const updated = await tx.supportMessage.updateMany({
      where: { conversationId, senderType: counterpartType, readAt: null },
      data: { readAt: now, status: "READ" },
    });
    await tx.supportConversation.update({
      where: { id: conversationId },
      data: viewerIsAgent ? { unreadForAgent: 0 } : { unreadForUser: 0 },
    });
    return updated.count;
  });

  if (marked > 0) {
    pushToUserAndAgents(conv.userId, conv.guestToken, {
      name: "read",
      data: { conversationId, kind: "READ", by: viewerIsAgent ? "AGENT" : "USER", at: now.toISOString() },
    });
  }
  return { ok: true, marked };
}

/** Mark counterpart messages delivered when a live connection appears. */
export async function markDeliveredFor(identity: SupportIdentity) {
  assertSupportPrismaClient();
  const viewerIsAgent = identity.kind === "user" && isSupportAgent(identity.user);
  const counterpartType = viewerIsAgent ? "USER" : "AGENT";
  const conversationScope = identity.kind === "user" && isSupportAgent(identity.user)
    ? agentScope(identity.user).where
    : identityWhere(identity);
  const convs = await db.supportConversation.findMany({
    where: { ...conversationScope, status: { not: "CLOSED" } },
    select: { id: true, userId: true, guestToken: true },
  });
  if (!convs.length) return;
  const updated = await db.supportMessage.updateMany({
    where: { conversationId: { in: convs.map((c) => c.id) }, senderType: counterpartType, deliveredAt: null },
    data: { deliveredAt: new Date(), status: "DELIVERED" },
  });
  if (updated.count > 0) {
    for (const c of convs) {
      pushToUserAndAgents(c.userId, c.guestToken, {
        name: "read",
        data: { conversationId: c.id, kind: "DELIVERED_BATCH", at: new Date().toISOString() },
      });
    }
  }
}

// ───────────────────────── typing ─────────────────────────

export async function relayTyping(
  identity: SupportIdentity,
  input: { conversationId: string; isTyping: boolean }
) {
  await limitOrThrow(
    identity.kind === "user" ? `suptyp:${identity.user.id}` : `suptyp:${identity.token}`,
    90, 60_000
  );
  const conv = await getConversationForIdentity(identity, input.conversationId);
  const senderType = identity.kind === "user" && isSupportAgent(identity.user) ? "AGENT" : "USER";
  pushToUserAndAgents(conv.userId, conv.guestToken, {
    name: "typing",
    data: { conversationId: conv.id, senderType, isTyping: !!input.isTyping },
  });
  return { ok: true };
}

// ───────────────────────── presence ─────────────────────────

export type AgentPresenceT = {
  id: string;
  name: string | null;
  avatarUrl: string | null;
  status: "AVAILABLE" | "BUSY" | "OFFLINE";
  online: boolean;
};

export async function onlineAgents(): Promise<AgentPresenceT[]> {
  // Fail with a clear deployment diagnostic instead of undefined.findMany.
  assertSupportPrismaClient();
  // The database heartbeat is authoritative. Do not trust a process-local SSE
  // socket by itself: on cPanel/proxy restarts, stale sockets can linger and
  // falsely keep an agent online indefinitely.
  const rows = await db.supportAgent.findMany({
    include: { user: { select: { id: true, fullName: true, avatarUrl: true, isBlocked: true, role: true } } },
    orderBy: { lastSeenAt: "desc" },
    take: 100,
  });
  const now = Date.now();
  return rows
    .filter((row) => !row.user.isBlocked && isSupportAgentRole(row.user.role))
    .map((row) => {
      const presence = resolveSupportAgentPresence({
        role: row.user.role,
        isBlocked: row.user.isBlocked,
        availabilityStatus: row.availabilityStatus,
        lastSeenAt: row.lastSeenAt,
      }, now);
      return {
        id: row.userId,
        name: row.user.fullName,
        avatarUrl: row.user.avatarUrl,
        ...presence,
      };
    })
    .sort((a, b) => Number(b.online) - Number(a.online));
}

export async function agentHeartbeat(user: SafeUser, availability?: "AVAILABLE" | "BUSY" | "OFFLINE") {
  assertSupportPrismaClient();
  if (!isSupportAgent(user)) throw forbidden("این عملیات فقط برای کارشناسان پشتیبانی است");
  const now = new Date();
  // Upsert avoids duplicate-row races when the same account opens multiple tabs.
  await db.supportAgent.upsert({
    where: { userId: user.id },
    create: {
      userId: user.id,
      availabilityStatus: availability ?? "AVAILABLE",
      lastSeenAt: now,
    },
    update: {
      lastSeenAt: now,
      ...(availability ? { availabilityStatus: availability } : {}),
    },
  });
  const agents = await onlineAgents();
  const { broadcastPresenceIfChanged } = await import("../realtime");
  broadcastPresenceIfChanged(agents);
  return { ok: true, agents };
}

// ───────────────────────── knowledge base ─────────────────────────

export async function searchKnowledge(q: string) {
  const query = q.trim().slice(0, 80);
  if (!query) return { faqs: [], articles: [] };
  const [faqs, articles] = await Promise.all([
    db.faq.findMany({
      where: { isActive: true, OR: [{ question: { contains: query } }, { answer: { contains: query } }] },
      orderBy: { sort: "asc" },
      take: 8,
    }),
    db.article.findMany({
      where: {
        isPublished: true,
        OR: [{ title: { contains: query } }, { excerpt: { contains: query } }, { content: { contains: query } }],
      },
      select: { id: true, title: true, slug: true, excerpt: true, coverUrl: true, publishedAt: true },
      orderBy: { publishedAt: "desc" },
      take: 6,
    }),
  ]);
  return { faqs, articles };
}

export async function guideContent() {
  const [faqs, categories, articles] = await Promise.all([
    db.faq.findMany({ where: { isActive: true }, orderBy: { sort: "asc" }, take: 40 }),
    db.articleCategory.findMany({ orderBy: { sort: "asc" } }),
    db.article.findMany({
      where: { isPublished: true },
      select: { id: true, title: true, slug: true, excerpt: true, coverUrl: true, categoryId: true, publishedAt: true },
      orderBy: { publishedAt: "desc" },
      take: 30,
    }),
  ]);
  return { faqs, categories, articles };
}

// ───────────────────────── files ─────────────────────────

function safeExt(name: string): string {
  const ext = extname(name).toLowerCase();
  return FILE_EXT_WHITELIST.includes(ext) ? ext : "";
}

function detectMime(head: Buffer, declared: string, ext: string): string | null {
  // real magic-byte checks — declared MIME alone is not trusted
  if (ext === ".pdf") return head.subarray(0, 5).toString("latin1") === "%PDF-" ? "application/pdf" : null;
  if (head.length < 12) return null;
  const b = head;
  const isJpeg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  const isPng = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  const isWebp = b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP";
  if (isJpeg) return "image/jpeg";
  if (isPng) return "image/png";
  if (isWebp) return "image/webp";
  if (FILE_MIME_WHITELIST.includes(declared)) return declared;
  return null;
}

export async function saveSupportFile(identity: SupportIdentity, file: { name: string; type: string; size: number; buffer: Buffer }) {
  await limitOrThrow(
    identity.kind === "user" ? `supfile:${identity.user.id}` : `supfile:${identity.token}`,
    30, 3600_000, "تعداد فایل‌های ارسالی بیش از حد مجاز است"
  );
  if (file.size > FILE_MAX_MB * 1024 * 1024) throw badRequest(`حجم فایل باید کمتر از ${FILE_MAX_MB} مگابایت باشد`);
  if (file.size < 8) throw badRequest("فایل نامعتبر است");
  const ext = safeExt(file.name);
  if (!ext) throw badRequest("پسوند فایل مجاز نیست؛ فقط تصویر (JPG/PNG/WebP) و PDF پذیرفته می‌شود");
  const mime = detectMime(file.buffer.subarray(0, 16), (file.type || "").toLowerCase(), ext);
  if (!mime) throw badRequest("نوع فایل مجاز نیست؛ محتوای فایل با پسوند آن هم‌خوانی ندارد");
  const relDir = new Date().toISOString().slice(0, 7).replace("-", "-"); // YYYY-MM
  const dir = join(SUPPORT_UPLOAD_ROOT, relDir);
  await mkdir(dir, { recursive: true });
  const name = `${randomUUID()}${ext}`;
  await writeFile(join(dir, name), file.buffer, { flag: "wx" });
  return { fileRef: `${relDir}/${name}`, mime, size: file.size };
}

async function validateFileRef(ref: string): Promise<{ relPath: string; size: number; mime: string }> {
  const clean = ref.replace(/\\/g, "/").trim();
  if (!/^\d{4}-\d{2}\/[a-f0-9-]{36}\.(jpg|jpeg|png|webp|pdf)$/.test(clean)) {
    throw badRequest("ارجاع فایل نامعتبر است");
  }
  const full = resolve(SUPPORT_UPLOAD_ROOT, clean);
  if (!full.startsWith(SUPPORT_UPLOAD_ROOT + sep)) throw badRequest("ارجاع فایل نامعتبر است");
  try {
    const st = await stat(full);
    if (!st.isFile() || st.size > FILE_MAX_MB * 1024 * 1024) throw badRequest("فایل نامعتبر است");
    const ext = extname(full).toLowerCase();
    const mime = ext === ".pdf" ? "application/pdf" : ext === ".webp" ? "image/webp" : ext === ".png" ? "image/png" : "image/jpeg";
    return { relPath: clean, size: st.size, mime };
  } catch (e) {
    if (e instanceof Error && "status" in e) throw e;
    throw badRequest("فایل ارسالی یافت نشد؛ دوباره آپلود کنید");
  }
}

export async function resolveMessageFile(identity: SupportIdentity, messageId: string) {
  assertSupportPrismaClient();
  const msg = await db.supportMessage.findUnique({ where: { id: messageId } });
  if (!msg || msg.messageType !== "FILE" || !msg.fileUrl) throw notFound("فایل یافت نشد");
  await getConversationForIdentity(identity, msg.conversationId);
  const full = resolve(SUPPORT_UPLOAD_ROOT, msg.fileUrl);
  if (!full.startsWith(SUPPORT_UPLOAD_ROOT + sep)) throw notFound("فایل یافت نشد");
  return { full, mime: msg.fileMime ?? "application/octet-stream", name: msg.fileName ?? "file", size: msg.fileSize ?? 0 };
}

// ───────────────────────── agent side ─────────────────────────

function agentScope(user: SafeUser) {
  const isAdmin = ["ADMIN", "SUPER_ADMIN"].includes(user.role);
  // Exclude legacy self-created operator conversations while preserving guest
  // records (userId = null). This scope is shared by lists, receipts and stats.
  const notSelfOwned = { OR: [{ userId: null }, { userId: { not: user.id } }] };
  if (isAdmin) {
    return { admin: true, where: { AND: [notSelfOwned] } as Record<string, unknown> };
  }
  return {
    admin: false,
    where: {
      AND: [
        notSelfOwned,
        { OR: [{ assignedAgentId: user.id }, { assignedAgentId: null }] },
      ],
    } as Record<string, unknown>,
  };
}

export async function agentConversations(
  user: SafeUser,
  filters: { status?: string; category?: string; assign?: "mine" | "unassigned" | "all"; q?: string; page?: number }
) {
  assertSupportPrismaClient();
  if (!isSupportAgent(user)) throw forbidden("این بخش فقط برای کارشناسان پشتیبانی است");
  const { admin, where: scope } = agentScope(user);
  const where: Record<string, unknown> = { ...scope };
  if (filters.status) where.status = filters.status;
  else where.status = { not: "CLOSED" };
  if (filters.category) where.category = filters.category;
  if (filters.assign === "mine") where.assignedAgentId = user.id;
  if (filters.assign === "unassigned") where.assignedAgentId = null;
  const q = filters.q?.trim().slice(0, 60);
  if (q) {
    // Keep the authorization scope intact; never replace the agent's OR filter
    // with the search OR (which previously exposed other agents' private chats).
    const conditions = Array.isArray(where.AND) ? [...where.AND] : [];
    conditions.push({
      OR: [
        { subject: { contains: q } },
        { guestName: { contains: q } },
        { guestPhone: { contains: q } },
        { relatedEntityId: { contains: q } },
        { user: { is: { OR: [{ fullName: { contains: q } }, { phone: { contains: q } }] } } },
      ],
    });
    where.AND = conditions;
  }
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = 25;
  const [total, rows] = await Promise.all([
    db.supportConversation.count({ where }),
    db.supportConversation.findMany({
      where,
      include: CONVERSATION_INCLUDE,
      orderBy: { lastMessageAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  return { items: rows.map(serializeConversation), total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)), adminScope: admin };
}

export async function agentStats(user: SafeUser) {
  assertSupportPrismaClient();
  if (!isSupportAgent(user)) throw forbidden("این بخش فقط برای کارشناسان پشتیبانی است");
  const { admin, where: scope } = agentScope(user);
  const [byStatus, unread, responseAgg, agents, visitors] = await Promise.all([
    db.supportConversation.groupBy({ by: ["status"], where: scope, _count: { _all: true } }),
    db.supportConversation.aggregate({ where: scope, _sum: { unreadForAgent: true } }),
    db.supportConversation.aggregate({
      where: { AND: [scope, { firstResponseAt: { not: null } }] },
      _count: { _all: true },
    }),
    onlineAgents(),
    Promise.resolve(connectedVisitorCount()),
  ]);
  // average first-response seconds (real data only; null when no answered conv yet)
  const responded = await db.supportConversation.findMany({
    where: { AND: [scope, { firstResponseAt: { not: null } }] },
    select: { createdAt: true, firstResponseAt: true },
    take: 200,
    orderBy: { createdAt: "desc" },
  });
  const avgFirstResponseSec = responded.length
    ? Math.round(responded.reduce((acc, c) => acc + (c.firstResponseAt!.getTime() - c.createdAt.getTime()) / 1000, 0) / responded.length)
    : null;
  const statusCount = (k: string) => byStatus.find((s) => s.status === k)?._count._all ?? 0;
  return {
    scope: admin ? "ALL" : "ASSIGNED",
    total: byStatus.reduce((a, s) => a + s._count._all, 0),
    byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
    newCount: statusCount("NEW"),
    openCount: statusCount("OPEN"),
    inProgressCount: statusCount("IN_PROGRESS"),
    waitingUserCount: statusCount("WAITING_FOR_USER"),
    waitingSupportCount: statusCount("WAITING_FOR_SUPPORT"),
    resolvedCount: statusCount("RESOLVED"),
    closedCount: statusCount("CLOSED"),
    unreadTotal: unread._sum.unreadForAgent ?? 0,
    answeredCount: responseAgg._count._all,
    avgFirstResponseSec,
    agents,
    visitorsOnline: visitors,
  };
}

export async function assignConversation(user: SafeUser, conversationId: string, agentUserId: string | null) {
  assertSupportPrismaClient();
  if (!isSupportAgent(user)) throw forbidden();
  const { admin } = agentScope(user);
  if (!admin && agentUserId !== user.id) throw forbidden("انتقال گفتگو فقط توسط مدیر امکان‌پذیر است");
  const conv = await db.supportConversation.findUnique({ where: { id: conversationId } });
  if (!conv) throw notFound("گفتگو یافت نشد");
  if (conv.userId === user.id) throw forbidden("کارشناس نمی‌تواند گفتگوی متعلق به حساب خودش را مدیریت کند");
  let target: { fullName: string | null } | null = null;
  if (agentUserId) {
    const found = await db.user.findUnique({ where: { id: agentUserId } });
    if (!found || !isSupportAgent(found) || found.isBlocked) throw badRequest("کارشناس مقصد معتبر نیست");
    target = { fullName: found.fullName };
  }
  const updated = await db.supportConversation.update({
    where: { id: conversationId },
    data: { assignedAgentId: agentUserId, status: conv.status === "NEW" && agentUserId ? "OPEN" : conv.status },
    include: CONVERSATION_INCLUDE,
  });
  await audit({ actorId: user.id, action: agentUserId ? "SUPPORT_ASSIGN" : "SUPPORT_UNASSIGN", entity: "SupportConversation", entityId: conversationId, meta: { agentUserId } });
  if (agentUserId) {
    void notifyEvent({
      eventKey: "SUPPORT_ASSIGNED",
      payload: {
        conversationId: conversationId.slice(-8),
        agentName: target?.fullName ?? null,
      },
      dedupeKey: `SUPPORT_ASSIGN:${conversationId}:${agentUserId}`,
    });
  }
  pushToUserAndAgents(updated.userId, updated.guestToken, { name: "conversation", data: serializeConversation(updated) });
  return serializeConversation(updated);
}

export async function setConversationStatus(user: SafeUser, conversationId: string, status: string) {
  assertSupportPrismaClient();
  if (!isSupportAgent(user)) throw forbidden();
  if (!SUPPORT_STATUSES.some((s) => s.key === status)) throw badRequest("وضعیت نامعتبر است");
  const { admin } = agentScope(user);
  const conv = await db.supportConversation.findUnique({ where: { id: conversationId } });
  if (!conv) throw notFound("گفتگو یافت نشد");
  if (conv.userId === user.id) throw forbidden("کارشناس نمی‌تواند گفتگوی متعلق به حساب خودش را مدیریت کند");
  if (!admin && conv.assignedAgentId !== user.id && conv.assignedAgentId !== null) throw forbidden("این گفتگو به کارشناس دیگری تخصیص یافته است");
  const updated = await db.supportConversation.update({
    where: { id: conversationId },
    data: { status, closedAt: status === "CLOSED" ? new Date() : null },
    include: CONVERSATION_INCLUDE,
  });
  await audit({ actorId: user.id, action: `SUPPORT_STATUS_${status}`, entity: "SupportConversation", entityId: conversationId });
  if (status === "CLOSED") {
    void notifyEvent({
      eventKey: "SUPPORT_CLOSED",
      payload: {
        conversationId: conversationId.slice(-8),
        userName: updated.user?.fullName ?? updated.guestName ?? "—",
        actor: user.fullName ?? user.phone,
      },
      dedupeKey: `SUPPORT_CLOSED:${conversationId}`,
    });
  }
  pushToUserAndAgents(updated.userId, updated.guestToken, { name: "conversation", data: serializeConversation(updated) });
  return serializeConversation(updated);
}

export async function assignableAgents() {
  const users = await db.user.findMany({
    where: { role: { in: [...SUPPORT_AGENT_ROLES] }, isBlocked: false },
    select: { id: true, fullName: true, phone: true, role: true, avatarUrl: true },
    orderBy: { role: "asc" },
    take: 30,
  });
  const presences = await onlineAgents();
  return users.map((u) => ({
    ...u,
    online: presences.find((p) => p.id === u.id)?.online ?? false,
    status: presences.find((p) => p.id === u.id)?.status ?? "OFFLINE",
  }));
}

export { serializeConversation, CONVERSATION_INCLUDE };

/** Fingerprint helper kept for potential audit correlation (no PII stored). */
export function identityFingerprint(identity: SupportIdentity): string {
  const raw = identity.kind === "user" ? `u:${identity.user.id}` : `g:${identity.token}`;
  return createHash("sha256").update(raw).digest("hex").slice(0, 16);
}

export type { SupportConversation, SupportMessage };
