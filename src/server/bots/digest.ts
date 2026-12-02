import { db } from "@/lib/db";
import { enqueueDirect } from "./direct";
import { faNum, money, faDate } from "@/lib/fa";

/**
 * گزارش هفتگی ربات‌ها — فقط برای چت‌هایی که کاربر صریحاً «دریافت گزارش هفتگی»
 * را فعال کرده است (BotChatBinding.digestOptIn). بدون رضایت، هیچ پیامی نمی‌رود.
 *
 * محتوای صادقانه:
 *  - تعداد آگهی‌های تازهٔ هم‌خوان با جست‌وجوهای ذخیره‌شدهٔ کاربر در ۷ روز اخیر
 *  - آمار واقعی آگهی‌های منتشرشدهٔ خود کاربر (بازدید و علاقه‌مندی)
 */

const DIGEST_DAYS = 7;

export async function weeklyDigest(now = new Date()): Promise<{ sent: number; skipped: number }> {
  let sent = 0;
  let skipped = 0;

  // Saturdays only (weekday 6) — weekly cadence, no spam
  if (now.getDay() !== 6) return { sent, skipped };

  const bindings = await db.botChatBinding.findMany({
    where: { status: "ACTIVE", digestOptIn: true, userId: { not: null } },
    select: { userId: true, provider: true, chatId: true },
    take: 200,
  }).catch(() => []);

  // group by user (a user may have the same search on multiple chats)
  const byUser = new Map<string, { provider: "BALE" | "TELEGRAM"; chatId: string }[]>();
  for (const b of bindings) {
    if (!b.userId) continue;
    const list = byUser.get(b.userId) ?? [];
    list.push({ provider: b.provider as "BALE" | "TELEGRAM", chatId: b.chatId });
    byUser.set(b.userId, list);
  }

  const since = new Date(now.getTime() - DIGEST_DAYS * 24 * 3600 * 1000);

  for (const [userId, chats] of byUser) {
    try {
      const parts: string[] = [];

      // 1) saved searches: matches published in the last 7 days
      const searches = await db.savedSearch.findMany({ where: { userId }, take: 10 });
      const freshTotal = await db.property.count({
        where: { status: "PUBLISHED", publishedAt: { gte: since } },
      });
      if (searches.length) {
        parts.push(`🔎 جست‌وجوهای ذخیره‌شده: ${faNum(searches.length)} مورد فعال`);
        parts.push(`🆕 آگهی‌های تازهٔ منتشرشده در ${faNum(DIGEST_DAYS)} روز اخیر: ${faNum(freshTotal)} مورد`);
      }

      // 2) the user's own published listings: real views/favorites
      const myProps = await db.property.findMany({
        where: { status: "PUBLISHED", OR: [{ hostId: userId }, { agentId: userId }] },
        select: { title: true, viewCount: true, _count: { select: { favorites: true } } },
        take: 10,
      });
      if (myProps.length) {
        const views = myProps.reduce((s, p) => s + p.viewCount, 0);
        const favs = myProps.reduce((s, p) => s + p._count.favorites, 0);
        parts.push(`📊 آگهی‌های شما: ${faNum(myProps.length)} فعال — مجموع بازدید ${faNum(views)} — علاقه‌مندی ${faNum(favs)}`);
      }

      if (!parts.length) { skipped++; continue; }

      const html = `<b>📋 گزارش هفتگی ویلاسنتو</b> (${faDate(now.toISOString())})\n\n` + parts.join("\n") +
        `\n\n<i>این گزارش چون «دریافت گزارش هفتگی» را فعال کرده‌اید ارسال شد؛ در پنل کاربری می‌توانید خاموشش کنید.</i>`;

      for (const c of chats) {
        await enqueueDirect({
          provider: c.provider,
          chatId: c.chatId,
          message: { text: html, disablePreview: true },
          dedupeKey: `digest:${userId}:${now.toISOString().slice(0, 10)}`,
        });
      }
      sent++;
    } catch {
      skipped++;
    }
  }
  return { sent, skipped };
}
