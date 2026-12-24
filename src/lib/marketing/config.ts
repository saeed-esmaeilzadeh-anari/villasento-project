/**
 * Marketing automation settings — resolved from SystemSetting (via the
 * existing `@/server/settings` helpers) with safe clamped defaults from
 * `constants.ts`. No new settings infrastructure is introduced; values are
 * edited by the «Automation Settings» admin subsection.
 */

import { getSetting } from "@/server/settings";
import {
  MARKETING_SETTING_DEFAULTS,
  MARKETING_SETTING_KEYS,
  clampInt,
} from "./constants.ts";

export type MarketingAutomationSettings = {
  queueEnabled: boolean;
  realSendEnabled: boolean;
  ratePerMinute: number;
  maxAttempts: number;
  quietStartHour: number;
  quietEndHour: number;
  frequencyCapPerDay: number;
};

export async function getMarketingAutomationSettings(): Promise<MarketingAutomationSettings> {
  const [queueEnabled, realSendEnabled, rate, attempts, qStart, qEnd, freq] = await Promise.all([
    getSetting(MARKETING_SETTING_KEYS.queueEnabled),
    getSetting(MARKETING_SETTING_KEYS.realSendEnabled),
    getSetting(MARKETING_SETTING_KEYS.ratePerMinute),
    getSetting(MARKETING_SETTING_KEYS.maxAttempts),
    getSetting(MARKETING_SETTING_KEYS.quietStartHour),
    getSetting(MARKETING_SETTING_KEYS.quietEndHour),
    getSetting(MARKETING_SETTING_KEYS.frequencyCapPerDay),
  ]);
  return {
    queueEnabled: (queueEnabled ?? MARKETING_SETTING_DEFAULTS.queueEnabled) === "true",
    // Master switch for REAL provider sends. When false, the queue processor
    // renders + logs messages but providers run in "demo" mode only —
    // nothing is ever really sent without an explicit admin decision.
    realSendEnabled: (realSendEnabled ?? MARKETING_SETTING_DEFAULTS.realSendEnabled) === "true",
    ratePerMinute: clampInt(rate, 20, 1, 120),
    maxAttempts: clampInt(attempts, 3, 1, 5),
    quietStartHour: clampInt(qStart, 9, 0, 23),
    quietEndHour: clampInt(qEnd, 21, 0, 23),
    frequencyCapPerDay: clampInt(freq, 1, 1, 10),
  };
}

/** Is `now` inside the quiet window (Asia/Tehran)? Quiet window may wrap midnight. */
export function isQuietHour(now: Date, quietStartHour: number, quietEndHour: number): boolean {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Tehran" }).format(now)
  );
  if (quietStartHour === quietEndHour) return false; // degenerate → no quiet window
  if (quietStartHour < quietEndHour) return hour >= quietStartHour && hour < quietEndHour;
  return hour >= quietStartHour || hour < quietEndHour; // wraps midnight
}
