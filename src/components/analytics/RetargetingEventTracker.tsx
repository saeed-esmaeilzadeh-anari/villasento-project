"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { trackEvent } from "@/lib/analytics/ga4";

/**
 * RetargetingEventTracker — the SINGLE client-side wiring point for all 14
 * retargeting events (additive to the existing trackers; never duplicates
 * them):
 *
 *  1. Route-level events: view_listing (/property, /l), search_performed
 *     (#/search), listing_submission_started (/new-listing).
 *  2. Landing attribution: ntf_click=1 params → notification_clicked +
 *     campaign_return_visit (push/messenger return paths).
 *  3. Interaction events via a same-origin fetch interceptor: the app's own
 *     api.ts wrapper is the source of truth for favorites, contact clicks,
 *     visit-request leads, bookings and listing submissions — the tracker
 *     derives favorite_added/removed, contact_clicked, lead_submitted,
 *     booking_started/completed and listing_submission_completed from those
 *     REAL requests (no UI component edits needed, server-authoritative).
 */

const VIEW_SESSION_KEY = "rtViewedListings";
const SEARCH_SESSION_KEY = "rtSearchHashes";
const ROUTE_EVENT_KEY = "rtRouteEvents";

function sessionSeen(key: string, id: string, max = 40): boolean {
  try {
    const raw = sessionStorage.getItem(key);
    const list: string[] = raw ? JSON.parse(raw) : [];
    if (list.includes(id)) return true;
    list.push(id);
    sessionStorage.setItem(key, JSON.stringify(list.slice(-max)));
    return false;
  } catch {
    return false;
  }
}

// ───────────────────── 1) Route-level events ─────────────────────

function searchFromHash(hash: string): string | null {
  if (!hash.startsWith("#/search")) return null;
  const sp = new URLSearchParams(hash.split("?")[1] ?? "");
  const term = (sp.get("q") ?? "").trim();
  if (term || sp.get("tt") || sp.get("types") || sp.get("regions") || sp.get("city")) {
    return hash.split("?")[0] + (term ? ":" + term : ":filters");
  }
  return null;
}

function listingCodeFromPath(pathname: string): string | null {
  const m = /^\/property\/([^/]+)/.exec(pathname) ?? /^\/l\/([^/]+)/.exec(pathname);
  return m ? decodeURIComponent(m[1]).slice(0, 40) : null;
}

// ───────────────────── 2) Landing attribution ─────────────────────

/** Landing attribution — consumes ntf_click=1 once, then cleans the URL. */
function handleAttribution(): void {
  try {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("ntf_click") !== "1") return;
    const campaignId = (sp.get("ntf_campaign") ?? sp.get("utm_campaign")) || undefined;
    const channel = ((sp.get("ntf_channel") ?? sp.get("utm_source")) || "SITE").toUpperCase();
    const listingId = sp.get("listing_id") || undefined;
    trackEvent("notification_clicked", { campaign_id: campaignId, notification_channel: channel, listing_id: listingId });
    trackEvent("campaign_return_visit", { campaign_id: campaignId, notification_channel: channel, listing_id: listingId });
    void fetch("/api/retargeting/notification-click", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ campaignId, channel, url: window.location.pathname }),
      keepalive: true,
    }).catch(() => {});
    // Clean the attribution params so refreshes don't double count.
    sp.delete("ntf_click"); sp.delete("ntf_channel"); sp.delete("ntf_campaign");
    sp.delete("utm_source"); sp.delete("utm_medium"); sp.delete("utm_campaign");
    const rest = sp.toString();
    const clean = window.location.pathname + (rest ? "?" + rest : "") + window.location.hash;
    window.history.replaceState(window.history.state, "", clean);
  } catch {
    /* never break the page */
  }
}

// ───────────────────── 3) Interaction events (fetch interceptor) ─────────────────────

type RouteWindow = Window & { __rtFetchPatched?: boolean };

async function readJson(res: Response): Promise<{ favorited?: boolean } | null> {
  try { return (await res.clone().json()) as { favorited?: boolean } | null; } catch { return null; }
}

function installFetchInterceptor(): void {
  const w = window as RouteWindow;
  if (w.__rtFetchPatched) return;
  w.__rtFetchPatched = true;
  const originalFetch = window.fetch.bind(window);

  window.fetch = async (...args: Parameters<typeof fetch>): Promise<Response> => {
    const req = args[0];
    const url = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
    const method = (typeof req === "object" && req !== null && "method" in req
      ? (req as Request).method
      : (args[1]?.method ?? "GET")).toUpperCase();
    const body = typeof req === "object" && req !== null && "method" in req
      ? null
      : (args[1]?.body as string | undefined);

    const res = await originalFetch(...args);

    try {
      // Favorites: /api/favorites POST {propertyId} → {favorited}
      if (method === "POST" && /\/api\/favorites\/?$/.test(url)) {
        const data = await readJson(res);
        if (res.ok && data && typeof data.favorited === "boolean") {
          const propertyId = safeBodyField(body, "propertyId");
          trackEvent(data.favorited ? "favorite_added" : "favorite_removed", { listing_id: propertyId });
        }
        return res;
      }
      // Contact clicks: /api/track {kind: "CONTACT"}
      if (method === "POST" && /\/api\/track\/?$/.test(url)) {
        if (safeBodyField(body, "kind") === "CONTACT") {
          trackEvent("contact_clicked", { listing_id: safeBodyField(body, "propertyId") });
        }
        return res;
      }
      // Lead: /api/properties/{id}/visit POST (visit/lead form)
      if (method === "POST" && /\/api\/properties\/[^/]+\/visit\/?$/.test(url)) {
        const propertyId = /\/api\/properties\/([^/]+)\/visit/.exec(url)?.[1];
        if (res.ok) trackEvent("lead_submitted", { listing_id: propertyId ? decodeURIComponent(propertyId).slice(0, 40) : undefined });
        return res;
      }
      // Bookings: /api/bookings POST
      if (method === "POST" && /\/api\/bookings\/?$/.test(url)) {
        if (res.ok) {
          trackEvent("booking_started", { listing_id: safeBodyField(body, "propertyId") });
          trackEvent("booking_completed", { listing_id: safeBodyField(body, "propertyId") });
        }
        return res;
      }
      // Listing submission: /api/properties POST (new listing submit/publish)
      if (method === "POST" && /\/api\/properties\/?$/.test(url)) {
        if (res.ok) trackEvent("listing_submission_completed");
        return res;
      }
    } catch {
      /* analytics must never break the request flow */
    }
    return res;
  };
}

function safeBodyField(body: unknown, field: string): string | undefined {
  if (typeof body !== "string") return undefined;
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const value = parsed[field];
    return typeof value === "string" ? value.slice(0, 40) : undefined;
  } catch {
    return undefined;
  }
}

export function RetargetingEventTracker() {
  const pathname = usePathname();

  // Landing attribution + fetch interceptor (once per mount).
  useEffect(() => {
    handleAttribution();
    installFetchInterceptor();
  }, []);

  // Route-level events.
  useEffect(() => {
    if (!pathname) return;
    // view_listing (deduped per session)
    const code = listingCodeFromPath(pathname);
    if (code && !sessionSeen(VIEW_SESSION_KEY, code)) {
      trackEvent("view_listing", { listing_id: code });
    }
    // listing_submission_started (wizard opened, once per session)
    if (pathname === "/new-listing" && !sessionSeen(ROUTE_EVENT_KEY, "listing_started")) {
      trackEvent("listing_submission_started");
    }
  }, [pathname]);

  // search_performed on hash-router search navigations.
  useEffect(() => {
    const handler = () => {
      const search = searchFromHash(window.location.hash || "");
      if (!search) return;
      if (sessionSeen(SEARCH_SESSION_KEY, search)) return;
      // The Growth engine already forwards the standard GA4 `search` event
      // with the term; this adds the retargeting-specific event name only.
      trackEvent("search_performed");
    };
    handler();
    window.addEventListener("hashchange", handler);
    return () => window.removeEventListener("hashchange", handler);
  }, []);

  return null;
}
