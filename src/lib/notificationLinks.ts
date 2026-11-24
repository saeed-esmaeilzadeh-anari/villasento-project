export type NotificationRoute = {
  kind: "spa" | "page";
  href: string;
};

/**
 * Resolve notification links into safe, same-site destinations.
 * Hash routes belong to the SPA; server-rendered pages must be opened as real URLs.
 */
export function resolveNotificationRoute(link: string | null | undefined): NotificationRoute | null {
  const raw = link?.trim();
  if (!raw || /[\u0000-\u001f\\]/.test(raw)) return null;

  const isHashRoute = raw.startsWith("#/") || raw.startsWith("/#/");
  const candidate = raw.startsWith("#/")
    ? raw.slice(1)
    : raw.startsWith("/#/")
      ? raw.slice(2)
      : raw;

  // Notification destinations are always relative to the current site. Reject
  // external, protocol-relative and script-like URLs instead of navigating them.
  if (!candidate.startsWith("/") || candidate.startsWith("//")) return null;

  let url: URL;
  try {
    url = new URL(candidate, "https://vilasento.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "https://vilasento.invalid") return null;

  // Backward compatibility for notifications created before the dedicated
  // host bookings page was consolidated into Host Stays.
  if (url.pathname === "/host/bookings") {
    return { kind: "page", href: "/host/stays?tab=bookings" };
  }

  const href = `${url.pathname}${url.search}${url.hash}`;
  const cleanPage =
    url.pathname === "/host/stays" ||
    url.pathname === "/articles" ||
    url.pathname === "/stay" ||
    url.pathname.startsWith("/stay/") ||
    url.pathname.startsWith("/property/") ||
    url.pathname.startsWith("/article/") ||
    url.pathname.startsWith("/page/");

  return { kind: cleanPage ? "page" : isHashRoute ? "spa" : "spa", href };
}
