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

  if (raw.startsWith("#/")) {
    return { kind: "spa", href: raw.slice(1) };
  }
  if (raw.startsWith("/#/")) {
    return { kind: "spa", href: raw.slice(2) };
  }

  // Notification destinations are always relative to the current site. Reject
  // external, protocol-relative and script-like URLs instead of navigating them.
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;

  let url: URL;
  try {
    url = new URL(raw, "https://vilasento.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "https://vilasento.invalid") return null;

  const href = `${url.pathname}${url.search}${url.hash}`;
  const cleanPage =
    url.pathname === "/host/stays" ||
    url.pathname === "/articles" ||
    url.pathname === "/stay" ||
    url.pathname.startsWith("/stay/") ||
    url.pathname.startsWith("/property/") ||
    url.pathname.startsWith("/article/") ||
    url.pathname.startsWith("/page/");

  return { kind: cleanPage ? "page" : "spa", href };
}
