export type InternalRouteKind = "spa" | "page";
export type InternalRoute = { kind: InternalRouteKind; href: string };

const INTERNAL_ORIGIN = "https://vilasento.invalid";

export function isCleanPagePath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  return path === "/articles" ||
    /^\/articles\/(?:category|tag)\/[^/]+$/.test(path) ||
    path === "/stay" ||
    path === "/host/stays" ||
    // Dedicated admin surface (Smart Lead CRM) + public consent pages.
    path === "/dashboard/marketing" ||
    path === "/marketing/subscribe" ||
    path === "/marketing/unsubscribe" ||
    /^\/stay\/[^/]+$/.test(path) ||
    /^\/property\/[^/]+(?:\/share)?$/.test(path) ||
    /^\/article\/[^/]+$/.test(path) ||
    /^\/page\/[^/]+$/.test(path) ||
    /^\/city\/[^/]+$/.test(path) ||
    /^\/region\/[^/]+$/.test(path) ||
    /^\/l\/[^/]+$/.test(path) ||
    /^\/agents\/[^/]+$/.test(path);
}

export function resolveInternalRoute(raw: string | null | undefined): InternalRoute | null {
  const input = raw?.trim();
  if (!input || /[\u0000-\u001f\\]/.test(input)) return null;

  const candidate = input.startsWith("/#/")
    ? input.slice(2)
    : input.startsWith("#/")
      ? input.slice(1)
      : input;

  if (!candidate.startsWith("/") || candidate.startsWith("//")) return null;

  let url: URL;
  try {
    url = new URL(candidate, INTERNAL_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== INTERNAL_ORIGIN) return null;

  url.pathname = url.pathname.replace(/\/{2,}/g, "/").replace(/\/$/, "") || "/";

  if (url.pathname === "/host") {
    url.pathname = "/host/stays";
  } else if (url.pathname === "/host/bookings" || url.pathname === "/bookings") {
    url.pathname = "/host/stays";
    url.searchParams.set("tab", "bookings");
  } else {
    const legacyAgent = url.pathname.match(/^\/agent\/([^/]+)$/);
    if (legacyAgent) url.pathname = `/agents/${legacyAgent[1]}`;
  }

  return {
    kind: isCleanPagePath(url.pathname) ? "page" : "spa",
    href: `${url.pathname}${url.search}${url.hash}`,
  };
}
