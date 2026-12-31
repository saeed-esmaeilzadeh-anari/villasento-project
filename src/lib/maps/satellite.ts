import type { Map as MLMap, ExpressionSpecification } from "maplibre-gl";

const OFM = "https://tiles.openfreemap.org";
const name: ExpressionSpecification = ["coalesce", ["get", "name:fa"], ["get", "name"]];
const ICONS: [string, string, string][] = [
  ["vs-food", "#f5821f", "M7 2v20M4 2v6a3 3 0 0 0 6 0V2M18 22V2c-4 3-4 10 0 12"],
  ["vs-bed", "#f0369b", "M3 6v13M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7v6"],
  ["vs-photo", "#9b4dea", "M3 8h4l2-3h6l2 3h4v11H3zM12 10a3.5 3.5 0 1 0 .1 0"],
  ["vs-transit", "#129b63", "M7 3h10v13H7zM7 10h10M9 16l-3 5M15 16l3 5"],
  ["vs-dot", "#6b8292", "M12 9a3 3 0 1 0 .1 0"],
];

async function loadIcons(map: MLMap) {
  await Promise.all(ICONS.map(async ([id, color, path]) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="72"><path d="M32 70 20 56a28 28 0 1 1 24 0z" fill="${color}" stroke="#fff" stroke-width="4"/><g transform="translate(14 12) scale(1.5)" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></g></svg>`;
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await img.decode();
    if (!map.hasImage(id)) map.addImage(id, img, { pixelRatio: 2 });
  }));
}

/** نمای ماهواره‌ای + نام مکان‌ها، خیابان‌ها و نقاط دیدنی */
const SATELLITE_LAYER_IDS = [
  "vs-sat",
  "vs-sat-road",
  "vs-sat-road-name",
  "vs-sat-poi",
  "vs-sat-place",
] as const;
const SATELLITE_LAYER_ID_SET = new Set<string>(SATELLITE_LAYER_IDS);

/** نمای ماهواره‌ای + نام مکان‌ها، خیابان‌ها و نقاط دیدنی */
export async function setSatellite(map: MLMap, on: boolean): Promise<void> {
  if (on) {
    // Re-register these images on every activation. MapLibre can discard runtime
    // images after a style replacement even when app-owned sources/layers survive.
    await loadIcons(map);

    const glyphsUrl = `${OFM}/fonts/{fontstack}/{range}.pbf`;
    if (map.getStyle().glyphs !== glyphsUrl) map.setGlyphs(glyphsUrl);

    if (!map.getSource("vs-sat")) {
      map.addSource("vs-sat", {
        type: "raster",
        tileSize: 256,
        maxzoom: 18,
        attribution: "Imagery © Esri, Maxar",
        tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
      });
    }
    if (!map.getSource("vs-sat-omt")) {
      map.addSource("vs-sat-omt", { type: "vector", url: `${OFM}/planet` });
    }

    // Keep imagery and its labels below VillaSento markers/selection overlays.
    // Exclude our own satellite layers so partial recovery cannot change ordering.
    const before = map.getStyle().layers
      .find((layer) => layer.id.startsWith("vs-") && !SATELLITE_LAYER_ID_SET.has(layer.id))
      ?.id;
    const text = { "text-field": name, "text-font": ["Noto Sans Regular"], "text-size": 13 };
    const halo = { "text-color": "#fff", "text-halo-color": "rgba(0,0,0,.85)", "text-halo-width": 1.5 };

    if (!map.getLayer("vs-sat")) {
      map.addLayer({ id: "vs-sat", type: "raster", source: "vs-sat" }, before);
    }
    if (!map.getLayer("vs-sat-road")) {
      map.addLayer({
        id: "vs-sat-road",
        type: "line",
        source: "vs-sat-omt",
        "source-layer": "transportation",
        filter: ["match", ["get", "class"], ["motorway", "trunk", "primary", "secondary"], true, false],
        paint: {
          "line-color": "#f6d365",
          "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1, 16, 5],
        },
      }, before);
    }
    if (!map.getLayer("vs-sat-road-name")) {
      map.addLayer({
        id: "vs-sat-road-name",
        type: "symbol",
        source: "vs-sat-omt",
        "source-layer": "transportation_name",
        layout: { ...text, "symbol-placement": "line" },
        paint: halo,
      }, before);
    }
    if (!map.getLayer("vs-sat-poi")) {
      map.addLayer({
        id: "vs-sat-poi",
        type: "symbol",
        source: "vs-sat-omt",
        "source-layer": "poi",
        minzoom: 13,
        layout: {
          ...text,
          "text-anchor": "top",
          "text-offset": [0, 0.3],
          "text-optional": true,
          "icon-anchor": "bottom",
          "icon-image": [
            "match",
            ["get", "class"],
            ["restaurant", "fast_food", "cafe"], "vs-food",
            "lodging", "vs-bed",
            ["attraction", "museum"], "vs-photo",
            ["railway", "bus"], "vs-transit",
            "vs-dot",
          ],
        },
        paint: halo,
      }, before);
    }
    if (!map.getLayer("vs-sat-place")) {
      map.addLayer({
        id: "vs-sat-place",
        type: "symbol",
        source: "vs-sat-omt",
        "source-layer": "place",
        layout: { ...text, "text-size": 15 },
        paint: halo,
      }, before);
    }

    // Re-assert deterministic z-order after initial creation or partial recovery.
    for (const id of SATELLITE_LAYER_IDS) {
      if (map.getLayer(id)) map.moveLayer(id, before);
    }
  }

  for (const id of SATELLITE_LAYER_IDS) {
    if (map.getLayer(id)) {
      map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    }
  }
  map.triggerRepaint();
}
