"use client";

import { useEffect } from "react";

/**
 * GrowthFunnelTracker — additive client-side funnel tracking for the AI
 * Growth Engine.
 *
 * What it does (privacy-first):
 *  - Detects a real search usage (the site's hash router navigates to
 *    `#/search?...`) once per distinct query per browser session and:
 *      1. sends ONE aggregated event to /api/growth/track (no IP, no ids,
 *         no personal data — the server stores only a per-day counter),
 *      2. forwards a standard GA4 `search` event when GA4 is configured.
 *  - Everything else (detail views, contact clicks, listing registrations,
 *    inquiries, bookings) is measured server-side from real database rows —
 *    this component deliberately does NOT duplicate those numbers.
 */

type AnalyticsWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
};

function sendTrackEvent(kind: string): void {
  try {
    const payload = JSON.stringify({ kind, channel: "SITE" });
    if (typeof navigator !== "undefined" && "sendBeacon" in navigator) {
      navigator.sendBeacon("/api/growth/track", new Blob([payload], { type: "application/json" }));
    } else {
      void fetch("/api/growth/track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        keepalive: true,
      });
    }
  } catch {
    /* tracking must never break the page */
  }
}

function sendGtagSearch(searchTerm: string): void {
  try {
    const analyticsWindow = window as AnalyticsWindow;
    if (!analyticsWindow.gtag) return;
    analyticsWindow.gtag("event", "search", { search_term: searchTerm.slice(0, 100) });
  } catch {
    /* optional */
  }
}

const SESSION_KEY = "growthSearchTrackedHashes";

function alreadyTracked(hash: string): boolean {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    const list: string[] = raw ? JSON.parse(raw) : [];
    if (list.includes(hash)) return true;
    list.push(hash);
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(list.slice(-30)));
    return false;
  } catch {
    return false;
  }
}

function searchQueryFromHash(hash: string): string | null {
  if (!hash.startsWith("#/search")) return null;
  const query = hash.split("?")[1] ?? "";
  const sp = new URLSearchParams(query);
  const q = (sp.get("q") ?? "").trim();
  if (q) return q;
  // A filter-only search (types/tt/regions) is still a genuine search usage.
  if (sp.get("tt") || sp.get("types") || sp.get("regions") || sp.get("city")) return "";
  return null;
}

export function GrowthFunnelTracker() {
  useEffect(() => {
    const handle = () => {
      const hash = window.location.hash || "";
      const searchTerm = searchQueryFromHash(hash);
      if (searchTerm === null) return;
      if (alreadyTracked(hash)) return;
      sendTrackEvent("SEARCH_USED");
      if (searchTerm) sendGtagSearch(searchTerm);
    };
    handle();
    window.addEventListener("hashchange", handle);
    return () => window.removeEventListener("hashchange", handle);
  }, []);

  return null;
}
