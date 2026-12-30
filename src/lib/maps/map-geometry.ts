export type MapCircleBounds = { minLat: number; maxLat: number; minLng: number; maxLng: number };

export function circleToBounds(lat: number, lng: number, radiusMeters: number): MapCircleBounds | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(radiusMeters) ||
      lat < -89.9 || lat > 89.9 || lng < -180 || lng > 180 ||
      radiusMeters < 50 || radiusMeters > 100_000) return null;
  const latDelta = radiusMeters / 110_540;
  const lngDelta = radiusMeters / (111_320 * Math.max(0.01, Math.cos(lat * Math.PI / 180)));
  return {
    minLat: Math.max(-90, lat - latDelta),
    maxLat: Math.min(90, lat + latDelta),
    minLng: Math.max(-180, lng - lngDelta),
    maxLng: Math.min(180, lng + lngDelta),
  };
}

export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (v: number) => v * Math.PI / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
