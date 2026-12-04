'use client';

import dynamic from 'next/dynamic';
import useSWR from 'swr';
import { getMapCenter } from '@/lib/map';
import { formatTime } from '@/lib/format';
import { statusMeta } from '@/lib/statusLabels';
import type { MapSnapshot } from '@/types';
import { Card } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';

const LeafletCanvas = dynamic(
  () => import('@/components/map/LeafletCanvas').then((module) => module.LeafletCanvas),
  { ssr: false, loading: () => <Skeleton className="h-full w-full rounded-none" /> },
);

export function LiveMap({ height = 480 }: { height?: number }) {
  const center = getMapCenter();
  const { data, error, isLoading, mutate } = useSWR<MapSnapshot>('/api/map/snapshot', {
    refreshInterval: 5000,
  });

  return (
    <Card
      title="Live map"
      description="Incidents, ambulances and hospitals"
      actions={
        data ? (
          <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />Live · {formatTime(data.server_time)}</span>
        ) : null
      }
      bodyClassName="p-0"
    >
      <div className="border-b border-slate-100 px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted">
          {data ? (
            <>
              <span><strong className="text-ink">{data.incidents.length}</strong> active incidents</span>
              <span><strong className="text-ink">{data.ambulances.length}</strong> ambulances</span>
              <span><strong className="text-ink">{data.hospitals.length}</strong> hospitals</span>
              <span className="ml-auto hidden items-center gap-2 sm:inline-flex">
                <StatusBadge status="reported" kind="incident" />
                <StatusBadge status="dispatched" kind="incident" />
                <StatusBadge status="available" kind="ambulance" />
              </span>
            </>
          ) : (
            <span>Waiting for snapshot…</span>
          )}
        </div>
      </div>

      <div style={{ height }} className="relative w-full overflow-hidden bg-slate-100">
        {error && !data ? (
          <div className="p-5">
            <ErrorState error={error} onRetry={() => void mutate()} title="Map snapshot unavailable" />
          </div>
        ) : isLoading && !data ? (
          <Skeleton className="h-full w-full rounded-none" />
        ) : data ? (
          <LeafletCanvas snapshot={data} center={center} />
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 px-5 py-2 text-xs text-muted">
        {(['reported', 'dispatched', 'in_progress', 'closed', 'cancelled'] as const).map((status) => (
          <span key={status} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: statusMeta(status, 'incident').markerColor }}
            />
            {statusMeta(status, 'incident').label}
          </span>
        ))}
      </div>
    </Card>
  );
}
