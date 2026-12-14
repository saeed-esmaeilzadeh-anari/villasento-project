/**
 * Returns whether a selected local region belongs to the selected city.
 *
 * The current national hierarchy uses real ancestry (city → local area).
 * Some older curated corridors (for example, Mashhad's Santoo Road) are
 * siblings of the legacy City node under a county, and are linked through
 * Region.legacyCityId instead. Accept that explicit legacy relation without
 * treating two missing legacy IDs as a match.
 */
export type RegionCityLink = {
  id: string;
  legacyCityId: string | null;
};

export type RegionPathLink = RegionCityLink;

export function isRegionWithinSelectedCity(
  path: readonly RegionPathLink[],
  city: RegionCityLink,
): boolean {
  if (path.some((region) => region.id === city.id)) return true;

  const legacyCityId = city.legacyCityId;
  return legacyCityId !== null &&
    path.some((region) => region.legacyCityId === legacyCityId);
}
