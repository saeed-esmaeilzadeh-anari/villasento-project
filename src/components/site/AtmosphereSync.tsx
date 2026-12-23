"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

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

/** Reads the hash route the same way the root page does: "#/path?query". */
function readHashRoute(): { path: string; params: URLSearchParams } {
  const raw = window.location.hash.replace(/^#/, "") || "/";
  const [path, ...query] = raw.split("?");
  return { path: path || "/", params: new URLSearchParams(query.join("?")) };
}

/**
 * Sets the site atmosphere on <html> from the current route. Next routes use the
 * pathname; views on "/" use the hash route, read directly so the first paint is right.
 * Renders nothing.
 */
export function AtmosphereSync() {
  const pathname = usePathname() ?? "/";

  useEffect(() => {
    const apply = () => {
      const route = readHashRoute();
      const path = pathname === "/" ? route.path : pathname;
      const root = document.documentElement;
      root.dataset.atmosphere = atmosphereFor(path);
      const tone: string | undefined =
        path === "/search" ? TONE_BY_TYPE[route.params.get("tt") ?? ""] : undefined;
      if (tone) root.dataset.tt = tone;
      else delete root.dataset.tt;
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, [pathname]);

  return null;
}
