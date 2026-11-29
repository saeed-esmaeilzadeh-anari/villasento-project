import { db } from "@/lib/db";
import { faNum } from "@/lib/fa";
import { esc, faDateTime, PROPERTY_TYPE_LABELS } from "./templates";

/**
 * Real-database report queries backing the bot commands
 * (/status /summary /stats /pending /listings /users /leads /support /errors).
 * No sample/mock numbers — if a section is missing it is reported as such.
 */

function fa(n: number): string {
  return faNum(n);
}

const ADMIN_ROLES = ["ADMIN", "SUPER_ADMIN"] as const;

export async function siteStatus() {
  const [propsPending, dbCheck, providers] = await Promise.all([
    db.property.count({ where: { status: "PENDING" } }),
    db.$queryRaw`SELECT 1 AS ok`,
    db.botProviderConfig.findMany({ select: { provider: true, enabled: true, status: true, lastOkAt: true, lastError: true } }),
  ]);
  return {
    dbOk: Array.isArray(dbCheck),
    propsPending,
    providers: providers.map((p) => ({
      provider: p.provider,
      enabled: p.enabled,
      status: p.status,
      lastOkAt: p.lastOkAt,
      lastError: p.lastError,
    })),
    uptimeSec: Math.round(process.uptime()),
    nodeVersion: process.version,
  };
}

export async function dailySummary(): Promise<string> {
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  const [newUsers, newAgents, newListings, approvedToday, pending, newVisits, newContacts, newSupport, errors24h] =
    await Promise.all([
      db.user.count({ where: { createdAt: { gte: dayStart, lt: dayEnd } } }),
      db.user.count({ where: { role: "AGENT", createdAt: { gte: dayStart, lt: dayEnd } } }),
      db.property.count({ where: { createdAt: { gte: dayStart, lt: dayEnd } } }),
      db.property.count({ where: { status: { in: ["PUBLISHED", "APPROVED"] }, updatedAt: { gte: dayStart } } }),
      db.property.count({ where: { status: "PENDING" } }),
      db.visitRequest.count({ where: { createdAt: { gte: dayStart, lt: dayEnd } } }),
      db.contactMessage.count({ where: { createdAt: { gte: dayStart, lt: dayEnd } } }),
      db.supportConversation.count({ where: { createdAt: { gte: dayStart, lt: dayEnd } } }),
      db.botAuditLog.count({
        where: { action: { startsWith: "SYSTEM_" }, createdAt: { gte: new Date(Date.now() - 86_400_000) } },
      }),
    ]);

  return (
    `📊 <b>گزارش خلاصه روزانه ویلاسنتو</b>\n` +
    `<i>${faDateTime(now)}</i>\n\n` +
    `👥 کاربران جدید امروز: <b>${fa(newUsers)}</b> (مشاور: ${fa(newAgents)})\n` +
    `🏠 آگهی ثبت‌شده امروز: <b>${fa(newListings)}</b>\n` +
    `✅ تأییدشده امروز: <b>${fa(approvedToday)}</b>\n` +
    `⏳ در انتظار بررسی: <b>${fa(pending)}</b>\n` +
    `📅 درخواست بازدید: <b>${fa(newVisits)}</b>\n` +
    `📞 پیام تماس با ما: <b>${fa(newContacts)}</b>\n` +
    `💬 گفتگوی جدید پشتیبانی: <b>${fa(newSupport)}</b>\n` +
    `🚨 خطاهای مهم ۲۴ ساعت اخیر: <b>${fa(errors24h)}</b>`
  );
}

export async function weeklyReport(): Promise<string> {
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);
  const [newListings, newUsers, newAgents, published, newVisits, newContacts, supportConvs, closedSupport, errors] =
    await Promise.all([
      db.property.count({ where: { createdAt: { gte: weekAgo } } }),
      db.user.count({ where: { createdAt: { gte: weekAgo } } }),
      db.user.count({ where: { role: "AGENT", createdAt: { gte: weekAgo } } }),
      db.property.count({ where: { status: "PUBLISHED", publishedAt: { gte: weekAgo } } }),
      db.visitRequest.count({ where: { createdAt: { gte: weekAgo } } }),
      db.contactMessage.count({ where: { createdAt: { gte: weekAgo } } }),
      db.supportConversation.count({ where: { createdAt: { gte: weekAgo } } }),
      db.supportConversation.count({ where: { status: "CLOSED", closedAt: { gte: weekAgo } } }),
      db.botAuditLog.count({
        where: { action: { startsWith: "SYSTEM_" }, createdAt: { gte: weekAgo } },
      }),
    ]);

  return (
    `🗓 <b>گزارش هفتگی ویلاسنتو</b> (۷ روز اخیر)\n\n` +
    `📈 رشد آگهی‌ها: <b>${fa(newListings)}</b> آگهی جدید، ${fa(published)} منتشرشده\n` +
    `👥 رشد کاربران: <b>${fa(newUsers)}</b> (مشاور: ${fa(newAgents)})\n` +
    `📈 سرنخ‌ها: ${fa(newVisits)} بازدید + ${fa(newContacts)} تماس\n` +
    `💬 پشتیبانی: ${fa(supportConvs)} گفتگوی جدید، ${fa(closedSupport)} بسته‌شده\n` +
    `🚨 خطاهای مهم: <b>${fa(errors)}</b>`
  );
}

export async function siteStats(): Promise<string> {
  const [propsTotal, propsPublished, propsPending, usersTotal, agents, owners, visitsNew, contactsNew] =
    await Promise.all([
      db.property.count(),
      db.property.count({ where: { status: "PUBLISHED" } }),
      db.property.count({ where: { status: "PENDING" } }),
      db.user.count(),
      db.user.count({ where: { role: "AGENT" } }),
      db.user.count({ where: { role: "OWNER" } }),
      db.visitRequest.count({ where: { status: "NEW" } }),
      db.contactMessage.count({ where: { status: "NEW" } }),
    ]);

  return (
    `📊 <b>آمار کلی سایت</b>\n\n` +
    `🏠 کل آگهی‌ها: <b>${fa(propsTotal)}</b> — منتشر: ${fa(propsPublished)} — در انتظار: ${fa(propsPending)}\n` +
    `👥 کاربران: <b>${fa(usersTotal)}</b> — مشاور: ${fa(agents)} — مالک: ${fa(owners)}\n` +
    `📅 بازدید درخواستی جدید: ${fa(visitsNew)}\n` +
    `📞 پیام جدید: ${fa(contactsNew)}`
  );
}

export async function pendingListings(): Promise<string> {
  const count = await db.property.count({ where: { status: "PENDING" } });
  const items = await db.property.findMany({
    where: { status: "PENDING" },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { id: true, title: true, type: true, createdAt: true },
  });
  const lines = items.map(
    (it) =>
      `• <code>${it.id.slice(-8)}</code> ${esc(it.title.slice(0, 40))} (${PROPERTY_TYPE_LABELS[it.type] ?? it.type}) — ${faDateTime(it.createdAt)}`
  );
  return (
    `⏳ <b>آگهی‌های در انتظار تأیید: ${fa(count)}</b>\n\n` +
    (lines.length ? lines.join("\n") + "\n\n" : "موردی در صف بررسی نیست.\n\n") +
    `برای تأیید: <code>/approve شناسه</code> — برای رد: <code>/reject شناسه دلیل</code>\n` +
    `شناسه کامل در پنل مدیریت (ستون شناسه) قابل مشاهده است.`
  );
}

export async function listingsSummary(): Promise<string> {
  const rows = await db.property.groupBy({ by: ["status"], _count: { _all: true } });
  const labels: Record<string, string> = {
    DRAFT: "پیش‌نویس", PENDING: "در انتظار", APPROVED: "تأییدشده",
    PUBLISHED: "منتشرشده", REJECTED: "ردشده", EXPIRED: "منقضی", ARCHIVED: "آرشیو",
  };
  const total = rows.reduce((s, r) => s + r._count._all, 0);
  const lines = rows
    .sort((a, b) => b._count._all - a._count._all)
    .map((r) => `• ${labels[r.status] ?? r.status}: <b>${fa(r._count._all)}</b>`);
  return `🏠 <b>خلاصه آگهی‌ها (کل: ${fa(total)})</b>\n\n${lines.join("\n")}`;
}

export async function usersSummary(): Promise<string> {
  const [total, customers, agents, owners, blocked, last24h] = await Promise.all([
    db.user.count(),
    db.user.count({ where: { role: "CUSTOMER" } }),
    db.user.count({ where: { role: "AGENT" } }),
    db.user.count({ where: { role: "OWNER" } }),
    db.user.count({ where: { isBlocked: true } }),
    db.user.count({ where: { createdAt: { gte: new Date(Date.now() - 86_400_000) } } }),
  ]);
  return (
    `👥 <b>آمار کاربران</b>\n\n` +
    `کل: <b>${fa(total)}</b> (۲۴ ساعت اخیر: ${fa(last24h)})\n` +
    `مشتری: ${fa(customers)} — مشاور: ${fa(agents)} — مالک: ${fa(owners)}\n` +
    `مسدودشده: ${fa(blocked)}`
  );
}

export async function leadsSummary(): Promise<string> {
  const [visitsNew, visitsTotal, contactsNew, contactsTotal] = await Promise.all([
    db.visitRequest.count({ where: { status: "NEW" } }),
    db.visitRequest.count(),
    db.contactMessage.count({ where: { status: "NEW" } }),
    db.contactMessage.count(),
  ]);
  return (
    `📈 <b>درخواست‌های مشتریان</b>\n\n` +
    `📅 بازدید: ${fa(visitsNew)} جدید از ${fa(visitsTotal)}\n` +
    `📞 تماس/پیام: ${fa(contactsNew)} جدید از ${fa(contactsTotal)}`
  );
}

export async function supportSummary(): Promise<string> {
  const [open, unanswered] = await Promise.all([
    db.supportConversation.count({ where: { status: { not: "CLOSED" } } }),
    db.supportConversation.count({
      where: { status: { not: "CLOSED" }, unreadForAgent: { gt: 0 }, lastMessageAt: { lt: new Date(Date.now() - 30 * 60_000) } },
    }),
  ]);
  return (
    `🎧 <b>وضعیت پشتیبانی آنلاین</b>\n\n` +
    `گفتگوهای باز: <b>${fa(open)}</b>\n` +
    `بی‌پاسخ (بیش از ۳۰ دقیقه): <b>${fa(unanswered)}</b>`
  );
}

export async function recentErrors(): Promise<string> {
  const rows = await db.botAuditLog.findMany({
    where: { action: { startsWith: "SYSTEM_" } },
    orderBy: { createdAt: "desc" },
    take: 8,
  });
  if (!rows.length) return `✅ در ساعت‌های اخیر خطای مهمی ثبت نشده است.`;
  const lines = rows.map((r) => {
    let msg = "";
    try {
      msg = (JSON.parse(r.meta ?? "{}") as { message?: string }).message ?? "";
    } catch { /* ignore */ }
    return `• ${esc((msg || r.entity).slice(0, 120))} — ${faDateTime(r.createdAt)}`;
  });
  return `🚨 <b>خطاهای مهم اخیر</b>\n\n${lines.join("\n")}`;
}

export async function notificationsStatus(): Promise<string> {
  const prefs = await db.botNotificationPreference.findMany();
  const { EVENT_CATALOG } = await import("./types");
  const perProvider = (provider: string) =>
    EVENT_CATALOG.filter((e) => e.defaultEnabled || prefs.some((p) => p.provider === provider && p.eventKey === e.key && p.enabled)).length;
  return (
    `🔔 <b>وضعیت اعلان‌ها</b>\n\n` +
    `بله: ${fa(perProvider("BALE"))} رویداد فعال\n` +
    `تلگرام: ${fa(perProvider("TELEGRAM"))} رویداد فعال\n\n` +
    `مدیریت دقیق: پنل مدیریت ← مرکز ارتباطات و اعلان‌ها ← تب اعلان‌ها`
  );
}

export { ADMIN_ROLES };
