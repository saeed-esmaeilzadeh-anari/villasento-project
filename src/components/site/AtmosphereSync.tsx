"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useRoute } from "@/lib/router";

type Atmosphere = "calm" | "soft" | "full";

const CALM_PREFIXES = ["/account", "/admin", "/host", "/new-listing"];
const FULL_PREFIXES = ["/property/", "/stay/"];

/** Transaction types mapped to the three search tints defined in globals.css. */
const TONE_BY_TYPE: Record<string, string> = {
  SALE: "sale",
  RAHN: "rent",
  RAHN_RENT: "rent",
  RENT: "rent",
  STAY: "stay",
};

function atmosphereFor(path: string): Atmosphere {
  if (path === "/" || FULL_PREFIXES.some((prefix) => path.startsWith(prefix))) return "full";
  if (CALM_PREFIXES.some((prefix) => path.startsWith(prefix))) return "calm";
  return "soft";
}

/**
 * Sets the site atmosphere on <html> after mount. Next routes use the pathname;
 * views shown on "/" use the hash route. Renders nothing.
 */
export function AtmosphereSync() {
  const pathname = usePathname() ?? "/";
  const route = useRoute();

  useEffect(() => {
    const path = pathname === "/" ? route.path : pathname;
    const root = document.documentElement;
    root.dataset.atmosphere = atmosphereFor(path);
    const tone: string | undefined =
      path === "/search" ? TONE_BY_TYPE[route.params.get("tt") ?? ""] : undefined;
    if (tone) root.dataset.tt = tone;
    else delete root.dataset.tt;
  }, [pathname, route]);

  return null;
}
