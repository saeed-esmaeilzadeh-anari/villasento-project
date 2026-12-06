/**
 * Deterministic Asia/Tehran calendar helpers for the internal SEO scheduler.
 *
 * The daily audit window is fixed at 03:15 Asia/Tehran (matching the legacy
 * `15 3 * * *` default) and needs no environment variable. Iran abolished
 * daylight saving time in 2022, so a fixed +03:30 offset is used to build
 * absolute instants; Intl still performs all day-boundary calculations so the
 * helpers stay correct regardless of the host machine timezone.
 */

export const SEO_DAILY_RUN_TEHRAN_HOUR = 3;
export const SEO_DAILY_RUN_TEHRAN_MINUTE = 15;
const TEHRAN_OFFSET_MINUTES = 3 * 60 + 30; // UTC+03:30, no DST since 2022

const DAY_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Tehran",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** "YYYY-MM-DD" calendar date of `date` as seen in Asia/Tehran. */
export function tehranDayKey(date: Date): string {
  return DAY_FORMATTER.format(date);
}

/** Minutes after Tehran-midnight for `date` (wall clock in Asia/Tehran). */
export function tehranMinutesOfDay(date: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tehran",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
}

/**
 * Absolute instant of `hour:minute` Asia/Tehran on the Tehran calendar day of
 * `date`. Since no DST is in force the fixed offset is deterministic.
 */
export function tehranInstantOnDay(date: Date, hour: number, minute: number): Date {
  const dayKey = tehranDayKey(date);
  const asUtc = new Date(`${dayKey}T00:00:00.000Z`);
  // Tehran midnight = 20:30 UTC of the previous UTC day for +03:30.
  const utcMillis = asUtc.getTime() + (hour * 60 + minute - TEHRAN_OFFSET_MINUTES) * 60_000;
  return new Date(utcMillis);
}

/** Absolute instant of the next (or current day's) 03:15 Tehran run window. */
export function dailyRunInstantOnTehranDay(date: Date): Date {
  return tehranInstantOnDay(date, SEO_DAILY_RUN_TEHRAN_HOUR, SEO_DAILY_RUN_TEHRAN_MINUTE);
}

/** Absolute instant of the next future 03:15 Tehran run, strictly after `date`. */
export function nextDailyRunInstant(date: Date): Date {
  const todayRun = dailyRunInstantOnTehranDay(date);
  if (todayRun.getTime() > date.getTime()) return todayRun;
  return new Date(todayRun.getTime() + 24 * 60 * 60_000);
}

/**
 * Is a daily audit due at `now`?
 *
 * - Initial run: no successful audit has ever completed → due immediately.
 * - Daily run: due once the 03:15 Tehran window has passed and the last
 *   successful completion happened on an earlier Tehran calendar day.
 */
export function isDueForDailyAudit(now: Date, lastSuccessAt: Date | null): boolean {
  if (!lastSuccessAt) return true;
  const window = dailyRunInstantOnTehranDay(now);
  if (now.getTime() < window.getTime()) return false;
  return tehranDayKey(lastSuccessAt) !== tehranDayKey(now);
}
