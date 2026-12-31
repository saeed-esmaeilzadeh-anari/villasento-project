import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const [
  favoritesRoute,
  favoritesHook,
  accountView,
  propertyCard,
  stayCard,
  propertyView,
  stayDetailView,
  listingForm,
  propertiesCreateRoute,
  propertiesUpdateRoute,
  propertyService,
  hostStaysView,
  hostStaysService,
  stayDetailMap,
] = await Promise.all([
  read("../src/app/api/favorites/route.ts"),
  read("../src/lib/favorites.ts"),
  read("../src/views/AccountView.tsx"),
  read("../src/components/site/PropertyCard.tsx"),
  read("../src/components/site/StayCard.tsx"),
  read("../src/views/PropertyView.tsx"),
  read("../src/views/StayDetailView.tsx"),
  read("../src/views/ListingForm.tsx"),
  read("../src/app/api/properties/route.ts"),
  read("../src/app/api/properties/[id]/route.ts"),
  read("../src/server/services/properties.ts"),
  read("../src/views/HostStaysView.tsx"),
  read("../src/server/services/hostStays.ts"),
  read("../src/components/site/StayMap.tsx"),
]);

// Favorites GET has a stable object contract, while the shared hook remains
// compatible with a legacy array response during staggered deployments.
assert.match(favoritesRoute, /return ok\(\{ items: await Social\.listFavorites\(user\) \}\);/);
assert.match(favoritesHook, /Array\.isArray\(response\)/);
assert.match(favoritesHook, /Array\.isArray\(response\?\.items\)/);
const favoritesViewStart = accountView.indexOf("export function FavoritesView()");
const favoritesViewEnd = accountView.indexOf("function FavoritesTab", favoritesViewStart);
assert.ok(favoritesViewStart >= 0 && favoritesViewEnd > favoritesViewStart, "FavoritesView section is present");
const favoritesView = accountView.slice(favoritesViewStart, favoritesViewEnd);
assert.match(favoritesView, /useFavoriteItems\(\)/);
assert.doesNotMatch(favoritesView, /data\?\.items\.length|data!\.items/);
assert.match(favoritesView, /isError \?/);
assert.match(favoritesView, /refetch\(\)/);
assert.match(favoritesView, /favoriteItems\.map\(\(p\) => <PropertyCard key=\{p\.id\} p=\{p\} \/>\)/);

for (const [name, source] of [["PropertyCard", propertyCard], ["StayCard", stayCard]]) {
  assert.match(source, /useFavoriteItems\(\)/, name + " reads persisted favorite state");
  assert.match(source, /invalidateQueries\(\{ queryKey: \["favorites"\] \}\)/, name + " refreshes shared favorite state");
}
assert.match(propertyView, /queryKey: \["favorites"\]/);
assert.match(stayDetailView, /queryKey: \["favorites"\]/);

// Property coordinates pass through the form, API schemas and database service
// as one validated pair, including explicit nulls for clearing the coordinates.
assert.match(listingForm, /onPick=\{\(pos\) => setForm\(\(f\) => \(\{ \.\.\.f, lat: pos\.lat, lng: pos\.lng \}\)\)\}/);
assert.match(listingForm, /lat: form\.lat,\s*lng: form\.lng,/);
assert.match(listingForm, /center=\{form\.lat != null && form\.lng != null \?/);
assert.match(listingForm, /focus=\{form\.lat == null \|\| form\.lng == null\s*\?/);
for (const [name, source] of [["create", propertiesCreateRoute], ["update", propertiesUpdateRoute]]) {
  assert.match(source, /lat: z\.number\(\)\.finite\(\)\.min\(-90\)\.max\(90\)\.nullable\(\)\.optional\(\)/, name + " latitude schema");
  assert.match(source, /lng: z\.number\(\)\.finite\(\)\.min\(-180\)\.max\(180\)\.nullable\(\)\.optional\(\)/, name + " longitude schema");
}
assert.match(propertyService, /function validateCoordinatePair\(/);
assert.match(propertyService, /validateCoordinatePair\(input\.lat, input\.lng\)/);
assert.match(propertyService, /validateCoordinatePair\(nextLat, nextLng\)/);
assert.match(propertyService, /data\.lat = nextLat;\s*data\.lng = nextLng;/);
assert.match(propertyService, /lat: input\.lat \?\? null, lng: input\.lng \?\? null/);

// Property details must use the stored pin when present, but a saved land
// boundary must also provide a usable center when the separate pin is absent.
assert.match(propertyView, /const propertyCoordinates: \[number, number\] \| null/);
assert.match(propertyView, /p\?\.lat != null && p\?\.lng != null && Number\.isFinite\(p\.lat\) && Number\.isFinite\(p\.lng\)/);
assert.match(propertyView, /const boundaryCenter: \[number, number\] \| null/);
assert.match(propertyView, /center=\{mapCenter\}/);
assert.match(propertyView, /const mapCenter = propertyCoordinates \?\? boundaryCenter/);
assert.match(stayDetailView, /d\.lat != null && d\.lng != null/);
assert.match(stayDetailMap, /center=\{\[lat, lng\]\}/);
assert.match(stayDetailMap, /setLngLat\(\[lng, lat\]\)/);

// Host stay registration also has an interactive map picker; its service
// persists and returns both coordinate fields.
assert.match(hostStaysView, /<MapView\s+picker/);
assert.match(hostStaysView, /onPick=\{\(position\) =>/);
assert.match(hostStaysView, /lat: position\.lat\.toFixed\(7\)/);
assert.match(hostStaysView, /lng: position\.lng\.toFixed\(7\)/);
assert.match(hostStaysService, /lat: input\.lat \?\? null,/);
assert.match(hostStaysService, /lng: input\.lng \?\? null,/);
assert.match(hostStaysService, /lat: p\.lat,/);
assert.match(hostStaysService, /lng: p\.lng,/);

console.log("Favorites and map-location regression tests passed.");
