import { RETARGETING_EVENTS, toGa4Params, type Ga4EventParams, type RetargetingEventName } from "@/lib/retargeting/types";

/**
 * GA4 forwarding for the Smart Retargeting event set.
 *
 * Contract (see docs/retargeting/ga4.md):
 *  - REUSES the existing GA4 property: the gtag queue initialized in
 *    src/app/layout.tsx (env-gated by GOOGLE_ANALYTICS_ID). This module never
 *    re-initializes GA4 and never loads a second gtag script.
 *  - Only the 14 approved event names, only whitelisted parameters.
 *  - PII (phone/e-mail/national id patterns) is dropped before send —
 *    GA4 policy forbids PII in event data.
 *  - GA4 is an analytics mirror only: it is NOT a delivery provider and it
 *    cannot by itself retarget past visitors for free.
 */

type AnalyticsWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
};

function gtagQueue(): ((...args: unknown[]) => void) | null {
  if (typeof window === "undefined") return null;
  const w = window as AnalyticsWindow;
  if (typeof w.gtag !== "function") return null; // GA4 not active → silently skip
  return w.gtag;
}

/** True when the existing GA4 bootstrap (layout) is present on the page. */
export function isGa4Active(): boolean {
  return gtagQueue() !== null;
}

/**
 * Forward one retargeting event to GA4. Validates the name against the
 * approved catalog, whitelists + scrubs parameters, and never throws —
 * analytics must never break a user flow.
 */
export function trackRetargetingEvent(
  name: RetargetingEventName,
  params: Record<string, unknown> = {}
): void {
  try {
    if (!(RETARGETING_EVENTS as readonly string[]).includes(name)) return;
    const gtag = gtagQueue();
    if (!gtag) return;
    const safe: Ga4EventParams = toGa4Params(params);
    gtag("event", name, safe);
  } catch {
    /* never break the page */
  }
}

/** Forward the same event into the first-party store (fire-and-forget beacon). */
export function recordRetargetingEvent(
  name: RetargetingEventName,
  params: Record<string, unknown> = {}
): void {
  try {
    const payload = JSON.stringify({
      name,
      listingId: typeof params.listingId === "string" ? params.listingId : undefined,
      regionId: typeof params.regionId === "string" ? params.regionId : undefined,
      campaignId: typeof params.campaignId === "string" ? params.campaignId : undefined,
      channel: typeof params.channel === "string" ? params.channel : "SITE",
      props: params,
    });
    if (typeof navigator !== "undefined" && "sendBeacon" in navigator) {
      navigator.sendBeacon("/api/retargeting/events", new Blob([payload], { type: "application/json" }));
    } else {
      void fetch("/api/retargeting/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        keepalive: true,
      });
    }
  } catch {
    /* never break the page */
  }
}

/** Convenience: GA4 + first-party in one call. */
export function trackEvent(
  name: RetargetingEventName,
  params: Record<string, unknown> = {}
): void {
  trackRetargetingEvent(name, params);
  recordRetargetingEvent(name, params);
}
