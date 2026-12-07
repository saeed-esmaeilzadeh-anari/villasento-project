/**
 * Resolve the MapLibre runtime exposed by an SDK package.
 *
 * Some ESM/CJS interop shapes put MapLibre's constructors on the default
 * export while leaving only selected named exports on the module namespace.
 * Always use one complete constructor set so Map, Marker and Popup are from
 * the same runtime instance.
 */
function hasMapLibreConstructors(value: unknown): value is Record<"Map" | "Marker" | "Popup", unknown> {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.Map === "function"
    && typeof candidate.Marker === "function"
    && typeof candidate.Popup === "function";
}

export function resolveMapLibreRuntime<T>(moduleValue: unknown): T {
  const namespace = moduleValue as { default?: unknown } | null;
  const candidates = [namespace?.default, moduleValue];
  const runtime = candidates.find(hasMapLibreConstructors);

  if (!runtime) {
    throw new TypeError(
      "The loaded map SDK does not expose a compatible MapLibre runtime (Map, Marker and Popup)."
    );
  }

  return runtime as unknown as T;
}
