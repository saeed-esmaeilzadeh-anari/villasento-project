import { enqueueMessengerNotification, type MessengerNotification } from "../messenger-link";
import type { BotProvider } from "@/server/bots/types";

/**
 * Telegram retargeting provider — a thin adapter over the EXISTING bot
 * infrastructure (adapter, outbox, webhook). Delivery runs through
 * BotOutbox → TelegramAdapter (api.telegram.org) with the shared dedupe +
 * retry/backoff machinery. See messenger-link.ts for the gate chain.
 */
export async function sendTelegram(opts: {
  userId: string;
  eventKey: string;
  dedupeKey: string;
  notification: MessengerNotification;
}) {
  return enqueueMessengerNotification({ ...opts, provider: "TELEGRAM" as BotProvider });
}

export const telegramProvider = {
  id: "telegram" as const,
  label: "تلگرام",
  channel: "TELEGRAM" as const,
};
