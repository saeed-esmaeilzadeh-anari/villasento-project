import type { Map as MapLibreMap, StyleSpecification } from "maplibre-gl";

/** Preserve VillaSento-owned overlays when a user changes the basemap. */
export function mergeMapStyleWithApplicationLayers(
  previous: StyleSpecification | undefined,
  next: StyleSpecification,
): StyleSpecification {
  const sources = Object.fromEntries(
    Object.entries(previous?.sources ?? {}).filter(([id]) => id.startsWith("vs-")),
  );
  const layers = (previous?.layers ?? []).filter((layer) => layer.id.startsWith("vs-"));
  const nextLayers = next.layers ?? [];
  const existing = new Set(nextLayers.map((layer) => layer.id));
  return {
    ...next,
    sources: { ...next.sources, ...sources },
    layers: [...nextLayers, ...layers.filter((layer) => !existing.has(layer.id))],
  };
}

export function setMapBaseStylePreservingOverlays(map: MapLibreMap, styleUrl: string): void {
  if (!styleUrl.trim()) return;
  map.setStyle(styleUrl, {
    transformStyle: (previous, next) => mergeMapStyleWithApplicationLayers(previous, next),
  });
}
