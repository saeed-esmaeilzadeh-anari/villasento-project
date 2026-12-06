export type NotificationRoute = {
  kind: "spa" | "page";
  href: string;
};

/**
 * Resolve notification links into safe, same-site destinations.
 * Mirrors the canonical clean-page route contract used by the SPA router.
 */
export function resolveNotificationRoute(link: string | null | undefined): NotificationRoute | null {
  const raw = link?.trim();
  if (!raw || /[\u0000-\u001f\\]/.test(raw)) return null;

  const candidate = raw.startsWith("/#/")
    ? raw.slice(2)
    : raw.startsWith("#/")
      ? raw.slice(1)
      : raw;

  if (!candidate.startsWith("/") || candidate.startsWith("//")) return null;

  let url: URL;
  try {
    url = new URL(candidate, "https://vilasento.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "https://vilasento.invalid") return null;

  url.pathname = url.pathname.replace(/\/{2,}/g, "/").replace(/\/$/, "") || "/";
  if (url.pathname === "/host") {
    url.pathname = "/host/stays";
  } else if (url.pathname === "/host/bookings" || url.pathname === "/bookings") {
    url.pathname = "/host/stays";
    url.searchParams.set("tab", "bookings");
  } else {
    const legacyAgent = url.pathname.match(/^\/agent\/([^/]+)$/);
    if (legacyAgent) url.pathname = "/agents/" + legacyAgent[1];
  }

  const path = url.pathname;
  const cleanPage =
    path === "/host/stays" ||
    path === "/articles" ||
    path === "/stay" ||
    /^\/stay\/[^/]+$/.test(path) ||
    /^\/property\/[^/]+(?:\/share)?$/.test(path) ||
    /^\/article\/[^/]+$/.test(path) ||
    /^\/page\/[^/]+$/.test(path) ||
    /^\/city\/[^/]+$/.test(path) ||
    /^\/region\/[^/]+$/.test(path) ||
    /^\/l\/[^/]+$/.test(path) ||
    /^\/agents\/[^/]+$/.test(path);

  return { kind: cleanPage ? "page" : "spa", href: path + url.search + url.hash };
}
