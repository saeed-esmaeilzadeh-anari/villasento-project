import { db } from "@/lib/db";
import { kickOutbox } from "./outbox";
import type { BotMessage, BotProvider } from "./types";

/**
 * Direct (interactive) bot replies — command answers, connect confirmations,
 * error notices. They go through the same durable outbox (so command history
 * survives restarts and temporary API failures) but bypass the event
 * preference catalog: commands must always answer.
 */
export async function enqueueDirect(opts: {
  provider: BotProvider;
  chatId: string;
  message: BotMessage;
  dedupeKey?: string;
}): Promise<void> {
  const { provider, chatId, message } = opts;
  const dedupe =
    opts.dedupeKey ??
    `direct:${provider}:${chatId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  await db.botOutbox
    .create({
      data: {
        provider,
        eventKey: "COMMAND_REPLY",
        dedupeKey: dedupe.slice(0, 180),
        chatId,
        messageJson: JSON.stringify(message),
      },
    })
    .catch(() => {}); // exact duplicate → already queued
  kickOutbox();
}
