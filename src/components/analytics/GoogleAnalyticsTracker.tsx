"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

type AnalyticsWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
};

/**
 * Sends one GA4 page_view for each App Router pathname change.
 * The initial page_view is disabled in the config script in RootLayout so
 * client-side navigation does not double-count the first page.
 */
export function GoogleAnalyticsTracker() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname) return;

    const analyticsWindow = window as AnalyticsWindow;
    analyticsWindow.dataLayer = analyticsWindow.dataLayer ?? [];
    analyticsWindow.gtag =
      analyticsWindow.gtag ??
      ((...args: unknown[]) => {
        analyticsWindow.dataLayer?.push(args);
      });

    const pagePath = `${pathname}${window.location.search}`;
    analyticsWindow.gtag("event", "page_view", {
      page_path: pagePath,
      page_location: `${window.location.origin}${pagePath}`,
      page_title: document.title,
    });
  }, [pathname]);

  return null;
}
