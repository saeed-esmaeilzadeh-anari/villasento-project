import type { Map as MLMap } from "maplibre-gl";

/**
 * Local font aliases used by MapLibre's browser-side glyph renderer.
 * Keep these names in sync with src/app/map-fonts.css.
 */
export const VAZIRMATN_MAP_FONTS = {
  regular: "VazirmatnMapRegular",
  medium: "VazirmatnMapMedium",
  semiBold: "VazirmatnMapSemiBold",
  bold: "VazirmatnMapBold",
  black: "VazirmatnMapBlack",
} as const;

const MAP_FONT_FAMILIES = Object.values(VAZIRMATN_MAP_FONTS);
const pending = new WeakMap<MLMap, Promise<void>>();

export function resolveVazirmatnMapFontFamily(fontName: string): string {
  const name = fontName.toLowerCase().replace(/[\s_-]+/g, "");

  if (name.includes("black") || name.includes("heavy") || name.includes("extrabold")) {
    return VAZIRMATN_MAP_FONTS.black;
  }
  if (name.includes("semibold") || name.includes("demi")) {
    return VAZIRMATN_MAP_FONTS.semiBold;
  }
  if (name.includes("bold")) {
    return VAZIRMATN_MAP_FONTS.bold;
  }
  if (name.includes("medium")) {
    return VAZIRMATN_MAP_FONTS.medium;
  }
  return VAZIRMATN_MAP_FONTS.regular;
}

/**
 * Use the repository's self-hosted Vazirmatn faces for every text layer.
 *
 * MapLibre GL JS 5.11+ can render labels with local browser fonts when the
 * style's remote glyph endpoint is unset. This avoids PBF font stacks and
 * keeps Persian shaping in the browser's text renderer.
 */
export function applyVazirmatnMapFonts(map: MLMap): Promise<void> {
  const current = pending.get(map);
  if (current) return current;

  const task = (async () => {
    if (typeof document === "undefined" || !document.fonts) return;

    // Ensure the local WOFF2 files are available before switching style layers.
    await Promise.all(
      MAP_FONT_FAMILIES.map((family) =>
        document.fonts.load(`14px "${family}"`).catch(() => []),
      ),
    );

    try {
      const style = map.getStyle();
      if (!style?.layers?.length) return;

      // A null glyph URL tells MapLibre to use local browser fonts.
      if (map.getGlyphs() !== null) map.setGlyphs(null);

      for (const layer of style.layers) {
        if (layer.type !== "symbol") continue;

        const textField = map.getLayoutProperty(layer.id, "text-field");
        if (textField == null) continue;

        const currentStack = map.getLayoutProperty(layer.id, "text-font");
        const sourceFonts =
          Array.isArray(currentStack) && currentStack.every((font) => typeof font === "string")
            ? currentStack as string[]
            : [];

        const nextStack = [...new Set(
          (sourceFonts.length ? sourceFonts : ["Regular"]).map(resolveVazirmatnMapFontFamily),
        )];

        const alreadyApplied =
          Array.isArray(currentStack) &&
          currentStack.length === nextStack.length &&
          currentStack.every((font, index) => font === nextStack[index]);

        if (!alreadyApplied) {
          map.setLayoutProperty(layer.id, "text-font", nextStack);
        }
      }

      map.triggerRepaint();
    } catch {
      // Font styling is progressive enhancement; never break map interaction.
    }
  })();

  pending.set(map, task);
  return task.finally(() => pending.delete(map));
}
