'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import useSWR from 'swr';
import { getMapCenter } from '@/lib/map';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import type { MapSnapshot } from '@/types';

const LocationCanvas = dynamic(
  () => import('@/components/map/LeafletCanvas').then((module) => module.LocationCanvas),
  { ssr: false, loading: () => <Skeleton className="h-full w-full rounded-none" /> },
);

export interface Coordinates {
  lat: number | null;
  lon: number | null;
}

export function LocationPicker({
  value,
  onChange,
  height = 360,
}: {
  value: Coordinates;
  onChange: (value: Coordinates) => void;
  height?: number;
}) {
  const center = getMapCenter();
  const mapQuery = useSWR<MapSnapshot>('/api/map/snapshot', { refreshInterval: 5000 });
  const [latText, setLatText] = useState(value.lat === null ? '' : String(value.lat));
  const [lonText, setLonText] = useState(value.lon === null ? '' : String(value.lon));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLatText(value.lat === null ? '' : String(value.lat));
  }, [value.lat]);

  useEffect(() => {
    setLonText(value.lon === null ? '' : String(value.lon));
  }, [value.lon]);

  function updateManual(latRaw: string, lonRaw: string) {
    setLatText(latRaw);
    setLonText(lonRaw);
    if (latRaw.trim() === '' && lonRaw.trim() === '') {
      setError(null);
      onChange({ lat: null, lon: null });
      return;
    }
    const lat = Number(latRaw);
    const lon = Number(lonRaw);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      setError('Enter a valid latitude (-90 to 90) and longitude (-180 to 180).');
      return;
    }
    setError(null);
    onChange({ lat, lon });
  }

  const position = value.lat !== null && value.lon !== null ? ([value.lat, value.lon] as [number, number]) : null;

  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Latitude"
          type="number"
          step="any"
          min={-90}
          max={90}
          placeholder="15.4"
          value={latText}
          onChange={(event) => updateManual(event.target.value, lonText)}
          error={error ?? undefined}
        />
        <Input
          label="Longitude"
          type="number"
          step="any"
          min={-180}
          max={180}
          placeholder="74.0"
          value={lonText}
          onChange={(event) => updateManual(latText, event.target.value)}
        />
      </div>
      <p className="mb-2 mt-2 text-xs text-muted">
        Click the map to place the incident pin, or type Goa coordinates above. Existing hospitals and ambulances are shown on the map.
      </p>
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Map marker legend">
        <span><strong className="text-green-700">A</strong> BLS ambulance</span>
        <span><strong className="text-blue-700">A</strong> ALS ambulance</span>
        <span><strong className="text-red-700">A</strong> ICU ambulance</span>
        <span><strong className="text-cyan-700">H</strong> Hospital</span>
      </div>
      {mapQuery.error && !mapQuery.data && (
        <p role="status" className="mb-2 text-xs text-amber-700">
          Live vehicles and hospitals could not be loaded. The Goa map is still available for placing the incident.
        </p>
      )}
      <div style={{ height }} className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
        <LocationCanvas
          position={position}
          center={center}
          ambulances={mapQuery.data?.ambulances ?? []}
          hospitals={mapQuery.data?.hospitals ?? []}
          onPick={(next) => onChange({ lat: next[0], lon: next[1] })}
        />
      </div>
    </div>
  );
}
