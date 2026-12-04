'use client';

import dynamic from 'next/dynamic';
import { getMapCenter, isValidLatLng, type LatLngTuple } from '@/lib/map';
import type { GeoJsonGeometry } from '@/types';
import type { RouteMarker } from '@/components/map/LeafletCanvas';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';

const RouteCanvas = dynamic(
  () => import('@/components/map/LeafletCanvas').then((module) => module.RouteCanvas),
  { ssr: false, loading: () => <Skeleton className="h-full w-full rounded-none" /> },
);

export interface RouteMapProps {
  route: GeoJsonGeometry | null;
  markers?: RouteMarker[];
  height?: number;
  center?: LatLngTuple;
  emptyTitle?: string;
  emptyDescription?: string;
}

/** Reusable client-only map for crew/dispatcher route previews. */
export function RouteMap({
  route,
  markers = [],
  height = 320,
  center,
  emptyTitle = 'No route to show',
  emptyDescription = 'A route will appear here once one is available.',
}: RouteMapProps) {
  const mapCenter = center ?? getMapCenter();
  const validMarkers = markers.filter((marker) => isValidLatLng(marker.position));
  const hasContent = Boolean(route) || validMarkers.length > 0;

  return (
    <div
      style={{ height }}
      className="relative w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100"
    >
      {hasContent ? (
        <RouteCanvas route={route} markers={validMarkers} center={mapCenter} />
      ) : (
        <div className="flex h-full items-center justify-center p-4">
          <EmptyState title={emptyTitle} description={emptyDescription} />
        </div>
      )}
    </div>
  );
}
