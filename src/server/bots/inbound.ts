import { db } from "@/lib/db";
import { tryConnectWithCode } from "./connect";
import { enqueueDirect } from "./direct";
import { handleBotCallback, handleBotMessage } from "./commands";
import { commandReply } from "./templates";
import type { BotProvider } from "./types";
import { tryUserLinkWithCode, handleMessengerStop } from "@/lib/retargeting/messenger-link";

/**
 * Webhook update processing:
 *  1. Persist the update first — (provider, updateId) unique → replays and
 *     duplicate deliveries are dropped before any side effect.
 *  2. Respond to HTTP immediately; heavy work runs detached.
 */

type TgUser = { id: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string };
type TgChat = { id: number; type?: string; title?: string; first_name?: string };
type TgMessage = {
  message_id: number;
  from?: TgUser;
  chat: TgChat;
  date?: number;
  text?: string;
};
type TgCallbackQuery = {
  id: string;
  from: TgUser;
  message?: { message_id: number; chat: TgChat };
  data?: string;
};
export type BotUpdate = {
  update_id: number;
  message?: TgMessage;
  edited_message?: TgMessage;
  callback_query?: TgCallbackQuery;
};

/** Persist + dedupe. Returns null when this update was already seen. */
export async function rememberUpdate(provider: BotProvider, update: BotUpdate) {
  const msg = update.message ?? update.edited_message;
  const cb = update.callback_query;
  const chat = msg?.chat ?? cb?.message?.chat;
  const from = msg?.from ?? cb?.from;
  const kind = cb ? "CALLBACK" : msg ? "MESSAGE" : "OTHER";

  const row = await db.botInboundUpdate
    .create({
      data: {
        provider,
        updateId: String(update.update_id),
        chatId: chat ? String(chat.id) : null,
        fromBotUserId: from ? String(from.id) : null,
        fromUsername: from?.username ?? null,
        kind,
        text: (msg?.text ?? cb?.data ?? "").slice(0, 400) || null,
        payloadJson: JSON.stringify(update).slice(0, 8000),
      },
    })
    .catch(() => null); // unique(provider, updateId) → duplicate

  return row;
}

function chatIdOf(update: BotUpdate): string | null {
  const chat = update.message?.chat ?? update.callback_query?.message?.chat;
  return chat ? String(chat.id) : null;
}

/** Process one deduped update (runs detached from the HTTP response). */
export async function processUpdate(provider: BotProvider, update: BotUpdate, rowId: string) {
  let processError: string | null = null;
  try {
    const cb = update.callback_query;
    const msg = update.message ?? update.edited_message;
    const chatId = chatIdOf(update);

    if (cb) {
      // Inline keyboard presses (approve/reject/cancel). Chat must be bound.
      if (chatId && cb.data) {
        await handleBotCallback({
          provider,
          chatId,
          callbackQueryId: cb.id,
          data: cb.data.slice(0, 200),
        });
      }
    } else if (msg && chatId) {
      const text = (msg.text ?? "").trim();
      const chatType = msg.chat.type ?? "private";
      const isGroup = chatType === "group" || chatType === "supergroup" || chatType === "channel";

      // Commands must come from private chats only — safer and simpler.
      if (!text) {
        await enqueueDirect({
          provider,
          chatId,
          message: commandReply("این ربات فقط دستور متنی می‌پذیرد."),
          dedupeKey: `nonText:${provider}:${update.update_id}`,
        });
      } else if (isGroup) {
        await enqueueDirect({
          provider,
          chatId,
          message: commandReply("برای امنیت، دستورها فقط در چت خصوصی ربات پاسخ داده می‌شوند."),
          dedupeKey: `group:${provider}:${update.update_id}`,
        });
      } else {
        // /start CODE → secure connect flow; /stop → retargeting opt-out;
        // other texts → commands.
        const m = /^\/start(?:\s+([A-Za-z0-9-]{4,20}))?$/.exec(text);
        if (m?.[1]) {
          // Smart Retargeting USER link codes first (additive, kind="USER").
          // Returns null for admin codes → the legacy admin flow handles it.
          const userOutcome = await tryUserLinkWithCode({
            provider,
            chatId,
            code: m[1],
            chatTitle: msg.chat.first_name ?? msg.chat.title ?? undefined,
            from: msg.from,
          });
          if (userOutcome) {
            await enqueueDirect({
              provider,
              chatId,
              message: commandReply(userOutcome.message),
              dedupeKey: `start:${provider}:${update.update_id}`,
            });
          } else {
            const outcome = await tryConnectWithCode({
              provider,
              chatId,
              code: m[1],
              chatTitle: msg.chat.first_name ?? msg.chat.title ?? undefined,
              from: msg.from,
            });
            await enqueueDirect({
              provider,
              chatId,
              message: commandReply(outcome.message),
              dedupeKey: `start:${provider}:${update.update_id}`,
            });
          }
        } else if (/^\/(stop|unsubscribe)$/i.test(text)) {
          // Smart Retargeting opt-out (USER chats only; admin bindings untouched).
          const stop = await handleMessengerStop(provider, chatId);
          await enqueueDirect({
            provider,
            chatId,
            message: commandReply(stop.message),
            dedupeKey: `stop:${provider}:${update.update_id}`,
          });
        } else {
          await handleBotMessage({
            provider,
            chatId,
            text: text.slice(0, 500),
            isGroup,
            senderName: msg.from?.first_name,
          });
        }
      }
    }
  } catch (e) {
    processError = e instanceof Error ? e.message.slice(0, 500) : String(e);
    console.error("[BOT_UPDATE_PROCESS]", provider, processError);
  }

  await db.botInboundUpdate
    .update({ where: { id: rowId }, data: { processedAt: new Date(), processError } })
    .catch(() => {});
}
