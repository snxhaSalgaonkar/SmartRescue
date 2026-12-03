import type { GeoJsonGeometry } from '@/types';

export type LatLngTuple = [number, number];

/** Default centre is Bengaluru; override with NEXT_PUBLIC_MAP_CENTER=lat,lon. */
export function getMapCenter(): LatLngTuple {
  const raw = process.env.NEXT_PUBLIC_MAP_CENTER;
  if (raw) {
    const parts = raw.split(',').map((part) => Number(part.trim()));
    if (parts.length === 2 && parts.every((value) => Number.isFinite(value))) {
      return [parts[0], parts[1]];
    }
  }
  return [12.9716, 77.5946];
}

/**
 * Convert a GeoJSON LineString (or the first line of a MultiLineString) into
 * Leaflet [lat, lon] pairs. GeoJSON coordinates are [lon, lat].
 */
export function geoJsonLineToLatLngs(geometry: GeoJsonGeometry | null | undefined): LatLngTuple[] {
  if (!geometry) return [];
  let raw: unknown = geometry.coordinates;
  if (geometry.type === 'MultiLineString' && Array.isArray(raw) && Array.isArray(raw[0])) {
    raw = raw[0];
  }
  if (geometry.type !== 'LineString' && geometry.type !== 'MultiLineString') return [];
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((pair): pair is unknown[] => Array.isArray(pair) && pair.length >= 2)
    .map((pair) => [Number(pair[1]), Number(pair[0])] as LatLngTuple)
    .filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon));
}
