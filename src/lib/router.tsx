"use client";

import { useSyncExternalStore, type ReactNode, type MouseEvent } from "react";
import { resolveInternalRoute } from "@/lib/internalRoutes";

/**
 * Hash-based SPA router. Server-rendered pages are resolved by
 * resolveInternalRoute() and opened as real Next.js URLs instead of hash URLs.
 *
 * Hydration contract: the server and first client render use the same home
 * snapshot; the current hash is applied immediately after hydration.
 */
export type Route = {
  path: string;
  params: URLSearchParams;
};

const HOME_ROUTE: Route = { path: "/", params: new URLSearchParams() };

function parseHash(): Route {
  const raw = window.location.hash.replace(/^#/, "") || "/";
  const [path, ...queryParts] = raw.split("?");
  return { path: path || "/", params: new URLSearchParams(queryParts.join("?")) };
}

let snapshotCache: { raw: string; route: Route } | null = null;

function getSnapshot(): Route {
  const raw = window.location.hash;
  if (!snapshotCache || snapshotCache.raw !== raw) {
    snapshotCache = { raw, route: parseHash() };
  }
  return snapshotCache.route;
}

function getServerSnapshot(): Route {
  return HOME_ROUTE;
}

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

function toHashTarget(to: string): string {
  const clean = to.startsWith("/#/") ? to.slice(2) : to.startsWith("#/") ? to.slice(1) : to;
  return "#" + (clean.startsWith("/") ? clean : "/" + clean);
}

function toRootHashHref(to: string): string {
  const resolved = resolveInternalRoute(to);
  return resolved?.kind === "page" ? resolved.href : "/" + toHashTarget(to);
}

/** NavigationProgress را از بارگذاری کامل صفحه (بدون کلیک روی لینک) باخبر می‌کند. */
function announceNavigation(href: string) {
  window.dispatchEvent(new CustomEvent("vs:navigation-start", { detail: href }));
}

export function navigate(to: string, opts?: { replace?: boolean; keepScroll?: boolean }) {
  const resolved = resolveInternalRoute(to);

  // Real Next.js page: never create a URL such as /stay#/property/123.
  if (resolved?.kind === "page") {
    const current = window.location.pathname + window.location.search;
    if (current === resolved.href && !window.location.hash) return;
    const destination = window.location.origin + resolved.href;
    announceNavigation(destination);
    if (opts?.replace) window.location.replace(destination);
    else window.location.assign(destination);
    return;
  }

  const target = toHashTarget(to);
  const rootHref = "/" + target;

  if (window.location.pathname !== "/") {
    const destination = window.location.origin + rootHref;
    announceNavigation(destination);
    if (opts?.replace) window.location.replace(destination);
    else window.location.assign(destination);
    return;
  }

  if (opts?.replace) {
    const url = window.location.pathname + window.location.search + target;
    window.history.replaceState(null, "", url);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else if (window.location.hash !== target) {
    window.location.hash = target;
  }

  if (!opts?.keepScroll) window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
}

export function Link({
  to,
  children,
  className,
  onClick,
  ...rest
}: {
  to: string;
  children: ReactNode;
  className?: string;
  onClick?: () => void;
} & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "onClick">) {
  const resolved = resolveInternalRoute(to);
  const nativePage = resolved?.kind === "page";
  const href = toRootHashHref(to);

  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.();

    // Preserve native browser behavior for real Next pages, modified clicks,
    // downloads and explicit targets (new tabs or external handlers).
    if (
      nativePage ||
      e.defaultPrevented ||
      e.button !== 0 ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey ||
      (rest.target && rest.target !== "_self") ||
      rest.download
    ) return;

    e.preventDefault();
    navigate(to);
  };

  return <a href={href} className={className} onClick={handle} {...rest}>{children}</a>;
}

/** Build a query string while skipping empty values. */
export function qs(obj: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, String(v));
  }
  const value = sp.toString();
  return value ? `?${value}` : "";
}
