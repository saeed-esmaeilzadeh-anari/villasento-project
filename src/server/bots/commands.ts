import { db } from "@/lib/db";
import { badRequest } from "@/server/http";
import { botAudit } from "./audit";
import { setListingStatus } from "@/server/services/admin";
import type { SafeUser } from "@/server/session";
import { providerToken, adapterFor } from "./config";
import { enqueueDirect } from "./direct";
import { resolveBoundUser } from "./connect";
import {
  commandReply,
  confirmApproveKeyboard,
  esc,
} from "./templates";
import {
  dailySummary,
  leadsSummary,
  listingsSummary,
  notificationsStatus,
  pendingListings,
  recentErrors,
  siteStats,
  siteStatus,
  supportSummary,
  usersSummary,
  weeklyReport,
} from "./reports";
import type { BotProvider, InlineButton } from "./types";
import { PROVIDER_LABEL } from "./types";

/**
 * Bot command handler. Every inbound message/callback is authorized here:
 *  - the chat must be an ACTIVE binding for this provider
 *  - the bound user's role is re-checked from the database at command time
 *  - sensitive operations (/approve /reject) are limited to SUPER_ADMIN
 *  - nothing here ever runs raw SQL or shell commands
 */

const HELP_TEXT =
  `🤖 <b>ربات مدیریت ویلاسنتو</b>\n\n` +
  `دستورهای عمومی (مدیر و مدیر ارشد):\n` +
  `<code>/status</code> — وضعیت کلی سایت و سرویس‌ها\n` +
  `<code>/summary</code> — گزارش خلاصه روزانه\n` +
  `<code>/weekly</code> — گزارش هفتگی\n` +
  `<code>/stats</code> — آمار کلی سایت\n` +
  `<code>/pending</code> — آگهی‌های در انتظار تأیید\n` +
  `<code>/listings</code> — خلاصه آمار آگهی‌ها\n` +
  `<code>/users</code> — آمار کاربران\n` +
  `<code>/leads</code> — درخواست‌های جدید مشتریان\n` +
  `<code>/support</code> — وضعیت پشتیبانی آنلاین\n` +
  `<code>/errors</code> — خطاهای مهم اخیر\n` +
  `<code>/notifications</code> — وضعیت اعلان‌ها\n` +
  `<code>/disconnect</code> — قطع اتصال این چت\n\n` +
  `دستورهای حساس (فقط مدیر ارشد):\n` +
  `<code>/approve شناسه</code> — تأیید و انتشار ملک (با تأیید دومرحله‌ای)\n` +
  `<code>/reject شناسه دلیل</code> — رد ملک همراه با ذکر دلیل`;

async function reply(provider: BotProvider, chatId: string, text: string, buttons?: InlineButton[]) {
  await enqueueDirect({ provider, chatId, message: commandReply(text, buttons) });
}

function sysUser(u: { id: string; phone: string; fullName: string | null; email: string | null; role: string; isHostVerified: boolean; isBlocked: boolean; avatarUrl: string | null; nationalId: string | null }): SafeUser {
  return { ...u, hasPassword: true };
}

async function handleApprove(provider: BotProvider, chatId: string, user: SafeUser, id: string) {
  const prop = await db.property.findUnique({
    where: { id },
    select: { id: true, title: true, status: true },
  });
  if (!prop) {
    await reply(provider, chatId, `❌ ملکی با شناسه <code>${esc(id)}</code> یافت نشد. شناسه را از /pending یا پنل مدیریت بردارید.`);
    return;
  }
  // Two-step confirmation: show an inline keyboard instead of executing.
  await reply(
    provider,
    chatId,
    `⚠️ <b>تأیید دومرحله‌ای</b>\n\nملک «${esc(prop.title)}» تأیید و منتشر شود؟`,
    confirmApproveKeyboard(prop.id)
  );
}

async function handleReject(provider: BotProvider, chatId: string, user: SafeUser, id: string, reason: string) {
  const prop = await db.property.findUnique({
    where: { id },
    select: { id: true, title: true, status: true },
  });
  if (!prop) {
    await reply(provider, chatId, `❌ ملکی با شناسه <code>${esc(id)}</code> یافت نشد.`);
    return;
  }
  if (!reason.trim()) {
    await reply(
      provider,
      chatId,
      `📝 برای رد ملک، دلیل را در همان پیام بنویسید:\n<code>/reject ${esc(id)} دلیل رد</code>`
    );
    return;
  }
  try {
    await setListingStatus(sysUser(user), id, "REJECTED", reason.trim());
    await reply(provider, chatId, `✅ ملک «${esc(prop.title)}» با دلیل «${esc(reason.trim())}» رد شد.`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await reply(provider, chatId, `❌ اجرای دستور ناموفق بود:\n${esc(msg)}`);
  }
}

async function runCommand(provider: BotProvider, chatId: string, user: SafeUser, text: string) {
  const [rawCmd, ...rest] = text.trim().split(/\s+/);
  const cmd = rawCmd.toLowerCase();
  const arg = rest.join(" ");

  switch (cmd) {
    case "/start": {
      if (arg) return; // handled by the connect flow in inbound.ts
      await reply(provider, chatId, HELP_TEXT);
      return;
    }
    case "/help":
      await reply(provider, chatId, HELP_TEXT);
      return;
    case "/status": {
      const s = await siteStatus();
      const provs = s.providers
        .map((p) => `• ${PROVIDER_LABEL[p.provider as BotProvider]}: ${p.enabled ? "فعال" : "غیرفعال"} (${p.status})`)
        .join("\n");
      await reply(
        provider,
        chatId,
        `🟢 <b>وضعیت سایت ویلاسنتو</b>\n\n` +
          `دیتابیس: ${s.dbOk ? "✅ سالم" : "❌ خطا"}\n` +
          `آگهی در انتظار بررسی: <b>${s.propsPending}</b>\n` +
          `ربات‌ها:\n${provs}\n` +
          `Node: ${esc(s.nodeVersion)} — Uptime: ${Math.floor(s.uptimeSec / 60)} دقیقه`
      );
      return;
    }
    case "/summary":
      await reply(provider, chatId, await dailySummary());
      return;
    case "/weekly":
      await reply(provider, chatId, await weeklyReport());
      return;
    case "/stats":
      await reply(provider, chatId, await siteStats());
      return;
    case "/pending":
      await reply(provider, chatId, await pendingListings());
      return;
    case "/listings":
      await reply(provider, chatId, await listingsSummary());
      return;
    case "/users":
      await reply(provider, chatId, await usersSummary());
      return;
    case "/leads":
      await reply(provider, chatId, await leadsSummary());
      return;
    case "/support":
      await reply(provider, chatId, await supportSummary());
      return;
    case "/errors":
      await reply(provider, chatId, await recentErrors());
      return;
    case "/notifications":
      await reply(provider, chatId, await notificationsStatus());
      return;
    case "/disconnect": {
      await resolveBoundUser(provider, chatId); // refresh checks first
      const { revokeBinding } = await import("./connect");
      await revokeBinding(provider, chatId, user.id);
      await reply(provider, chatId, "🔌 اتصال این چت قطع شد. برای اتصال مجدد، از پنل مدیریت کد جدید بگیرید و /start CODE را بفرستید.");
      return;
    }
    case "/approve": {
      if (user.role !== "SUPER_ADMIN") {
        await reply(provider, chatId, "⛔ تأیید ملک فقط برای «مدیر ارشد» مجاز است.");
        return;
      }
      if (!arg) {
        await reply(provider, chatId, "استفاده: <code>/approve شناسه</code>");
        return;
      }
      await handleApprove(provider, chatId, user, arg.trim());
      return;
    }
    case "/reject": {
      if (user.role !== "SUPER_ADMIN") {
        await reply(provider, chatId, "⛔ رد ملک فقط برای «مدیر ارشد» مجاز است.");
        return;
      }
      const [id, ...reasonParts] = arg.split(/\s+/);
      if (!id) {
        await reply(provider, chatId, "استفاده: <code>/reject شناسه دلیل</code>");
        return;
      }
      await handleReject(provider, chatId, user, id, reasonParts.join(" "));
      return;
    }
    default:
      await reply(
        provider,
        chatId,
        "دستور ناشناخته بود. فهرست دستورها: /help"
      );
  }
}

/** Entry point for a plain message update (already deduped & bound-checked). */
export async function handleBotMessage(opts: {
  provider: BotProvider;
  chatId: string;
  text: string;
  isGroup: boolean;
  senderName?: string;
}) {
  const { provider, chatId, text } = opts;
  const bound = await resolveBoundUser(provider, chatId);
  if (!bound) {
    // Unknown chat: only ever answer with the generic connect instructions.
    await enqueueDirect({
      provider,
      chatId,
      message: commandReply(
        `این چت به هیچ حساب مدیریتی متصل نیست.\n` +
        `برای اتصال، از پنل مدیریت ویلاسنتو (مرکز ارتباطات و اعلان‌ها) یک کد یک‌بارمصرف بگیرید و اینجا بفرستید:\n<code>/start XXXX-XXXX</code>`
      ),
    });
    return;
  }
  await db.botChatBinding.update({
    where: { id: bound.binding.id },
    data: { lastSeenAt: new Date() },
  }).catch(() => {});

  try {
    await runCommand(provider, chatId, sysUser(bound.user), text);
    await botAudit({
      actorUserId: bound.user.id,
      provider,
      action: "BOT_COMMAND",
      entity: "Bot",
      entityId: chatId,
      meta: { text: text.slice(0, 120) },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await reply(provider, chatId, `⚠️ خطا در اجرای دستور:\n${esc(msg.slice(0, 300))}`);
  }
}

/** Inline keyboard callback (approve / cancel / reject). */
export async function handleBotCallback(opts: {
  provider: BotProvider;
  chatId: string;
  callbackQueryId: string;
  data: string;
}) {
  const { provider, chatId, data } = opts;
  const bound = await resolveBoundUser(provider, chatId);
  const answer = async (text?: string, alert = false) => {
    try {
      const token = await providerToken(provider);
      await adapterFor(provider).answerCallback(token, opts.callbackQueryId, text, alert);
    } catch { /* best-effort */ }
  };

  if (!bound) {
    await answer("این چت متصل به حساب مدیریتی نیست.", true);
    return;
  }
  const user = sysUser(bound.user);

  const [action, entityId] = data.split(":");
  switch (action) {
    case "appr": {
      if (user.role !== "SUPER_ADMIN") {
        await answer("فقط مدیر ارشد مجاز است.", true);
        return;
      }
      try {
        await setListingStatus(user, entityId, "PUBLISHED");
        await answer("ملک تأیید و منتشر شد ✅");
        await reply(provider, chatId, `✅ ملک با شناسه <code>${esc(entityId.slice(-8))}</code> تأیید و منتشر شد.`);
        await botAudit({
          actorUserId: user.id, provider, action: "BOT_LISTING_APPROVE",
          entity: "Property", entityId,
        });
      } catch (e) {
        await answer(e instanceof Error ? e.message.slice(0, 180) : "خطا", true);
      }
      return;
    }
    case "rejq": {
      // jump to reject-with-reason instructions
      if (user.role !== "SUPER_ADMIN") {
        await answer("فقط مدیر ارشد مجاز است.", true);
        return;
      }
      await answer("برای رد، دلیل را بفرستید");
      await reply(
        provider,
        chatId,
        `📝 برای رد ملک، دلیل را در یک پیام بنویسید:\n<code>/reject ${esc(entityId)} دلیل رد</code>`
      );
      return;
    }
    case "cncl": {
      await answer("عملیات لغو شد.");
      return;
    }
    case "noop":
    default:
      await answer();
  }
}
