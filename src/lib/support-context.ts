"use client";

/**
 * Page → support-messenger context bridge.
 * Detail pages (property / stay / listing form) publish what the visitor is
 * looking at, so a conversation started from there carries real context for
 * the support agent. No auto/fake messages are ever sent from it.
 */

export type SupportPageContext = {
  type: "PROPERTY" | "STAY" | "LISTING_FLOW";
  id?: string;
  title?: string;
  url?: string;
  image?: string;
  /** listing-form step label, e.g. «تصاویر و رسانه» */
  step?: string;
  note?: string;
  at: number;
};

let current: SupportPageContext | null = null;
const listeners = new Set<(c: SupportPageContext | null) => void>();

/** Called by pages when their real data loads. */
export function setSupportContext(ctx: Omit<SupportPageContext, "at">) {
  current = { ...ctx, at: Date.now() };
  for (const fn of listeners) fn(current);
}

/** Clear when leaving a context-carrying page. */
export function clearSupportContext() {
  current = null;
  for (const fn of listeners) fn(null);
}

export function getSupportContext(): SupportPageContext | null {
  return current;
}

export function subscribeSupportContext(fn: (c: SupportPageContext | null) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** URL-based fallback when no page has published context (direct deep links). */
export function contextFromLocation(): SupportPageContext | null {
  if (typeof window === "undefined") return null;
  const path = window.location.pathname;
  const propMatch = /^\/property\/([^/]+)/.exec(path);
  if (propMatch) {
    return { type: "PROPERTY", id: decodeURIComponent(propMatch[1]), url: path, at: Date.now() };
  }
  const stayMatch = /^\/stay\/([^/]+)/.exec(path);
  if (stayMatch) {
    return { type: "STAY", id: decodeURIComponent(stayMatch[1]), url: path, at: Date.now() };
  }
  if (/^\/(host|property-new)/.test(path)) {
    return { type: "LISTING_FLOW", url: path, step: "فرآیند ثبت آگهی", at: Date.now() };
  }
  return null;
}
