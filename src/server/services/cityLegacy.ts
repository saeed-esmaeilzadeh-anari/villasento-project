import { db } from "@/lib/db";
import { cityNameToSlug, legacyCitySlug } from "@/lib/placeSlug";

/**
 * Legacy /city/{ref} recovery — resolves URLs emitted by older releases and
 * returns the canonical Latin slug to redirect to. Two ref formats are
 * recognised, both verified against the City table (never guessed):
 *   1. `city-{hash}` — the old cityNameToSlug() b64 fallback, e.g.
 *      /city/city-2qnyp9i02k → /city/kashan (کاشان)
 *   2. a raw City.id — id-based links from early integrations,
 *      e.g. /city/cmwoqpl9t002ho8j2h41qp8xf → /city/kashan
 * Returns null when the ref matches no real city (caller keeps the correct
 * 404 in that case — no homepage redirects, no invented targets).
 */
export async function resolveLegacyCityRef(ref: string): Promise<string | null> {
  const looksLegacy = ref.startsWith("city-");
  if (!looksLegacy && !/^c[a-z0-9]{20,}$/.test(ref)) return null;
  const cities = await db.city.findMany({ select: { id: true, name: true }, take: 2000 });
  const byId = cities.find((c) => c.id === ref);
  if (byId) return cityNameToSlug(byId.name);
  if (!looksLegacy) return null;
  const byLegacySlug = cities.find((c) => legacyCitySlug(c.name) === ref);
  return byLegacySlug ? cityNameToSlug(byLegacySlug.name) : null;
}
