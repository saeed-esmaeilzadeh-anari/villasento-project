import { enqueueMessengerNotification, type MessengerNotification } from "../messenger-link";
import type { BotProvider } from "@/server/bots/types";

/**
 * Bale (بله) retargeting provider — REUSES the existing Bale bot integration
 * (BotProviderConfig BALE row, BaleAdapter at tapi.bale.ai, BotOutbox queue).
 * Bale-specific quirks (no secret_token webhook param, plain-text fallback,
 * ble.ir deep links) are already handled by the existing adapter and are NOT
 * re-implemented here. Unverifiable API claims are never assumed: only the
 * capabilities the adapter already exercises in production are used.
 */
export async function sendBale(opts: {
  userId: string;
  eventKey: string;
  dedupeKey: string;
  notification: MessengerNotification;
}) {
  return enqueueMessengerNotification({ ...opts, provider: "BALE" as BotProvider });
}

export const baleProvider = {
  id: "bale" as const,
  label: "بله",
  channel: "BALE" as const,
};
