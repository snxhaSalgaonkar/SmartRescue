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
