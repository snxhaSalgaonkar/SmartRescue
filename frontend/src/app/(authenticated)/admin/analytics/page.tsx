'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { formatCoordinate, formatDuration, formatNumber } from '@/lib/format';
import type { HospitalLoadRow, HotspotRow, ResponseTimeRow, UtilisationRow } from '@/types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { Input } from '@/components/ui/Input';
import { Table, type Column } from '@/components/ui/Table';

const RESPONSE_COLUMNS: Column<ResponseTimeRow>[] = [
  { key: 'zone', header: 'Zone', render: (row) => <span className="font-semibold">{row.zone}</span> },
  { key: 'hour', header: 'Hour', render: (row) => `${String(row.hour_of_day).padStart(2, '0')}:00` },
  { key: 'incidents', header: 'Incidents', render: (row) => formatNumber(row.incidents) },
  { key: 'p50', header: 'P50', render: (row) => formatDuration(row.p50_s) },
  { key: 'p90', header: 'P90', render: (row) => formatDuration(row.p90_s) },
  { key: 'p95', header: 'P95', render: (row) => formatDuration(row.p95_s) },
];

const LOAD_COLUMNS: Column<HospitalLoadRow>[] = [
  { key: 'rank', header: 'Rank', render: (row) => row.load_rank },
  { key: 'name', header: 'Hospital', render: (row) => <span className="font-semibold">{row.name}</span> },
  { key: 'beds', header: 'Beds', render: (row) => `${row.available_beds} / ${row.total_beds} free` },
  {
    key: 'occupancy',
    header: 'Occupancy',
    render: (row) => (
      <div className="min-w-[120px]">
        <div className="mb-1 text-xs font-semibold tabular-nums">{row.occupancy_pct ?? 0}%</div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
          <div
            className="h-full rounded-full bg-brand"
            style={{ width: `${Math.min(100, Math.max(0, row.occupancy_pct ?? 0))}%` }}
          />
        </div>
      </div>
    ),
  },
];

const UTILISATION_COLUMNS: Column<UtilisationRow>[] = [
  { key: 'reg', header: 'Ambulance', render: (row) => <span className="font-semibold">{row.reg_no}</span> },
  { key: 'type', header: 'Type', render: (row) => row.type_name },
  { key: 'assignments', header: 'Assignments', render: (row) => formatNumber(row.assignments) },
  { key: 'busy', header: 'Busy time', render: (row) => formatDuration(row.busy_seconds) },
  { key: 'pct', header: 'Utilisation', render: (row) => `${row.utilisation_pct}%` },
];

function centroidText(centroid: HotspotRow['centroid']): string {
  const coordinates = centroid?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2) return '—';
  const [lon, lat] = coordinates;
  if (typeof lon !== 'number' || typeof lat !== 'number') return '—';
  return `${formatCoordinate(lat)}, ${formatCoordinate(lon)}`;
}

export default function AdminAnalyticsPage() {
  const [days, setDays] = useState('30');
  const [eps, setEps] = useState('1000');
  const [minPoints, setMinPoints] = useState('3');
  const [utmSrid, setUtmSrid] = useState('32643');
  const [applied, setApplied] = useState({ days: '30', eps: '1000', minPoints: '3', utmSrid: '32643' });

  const hotspotsKey = `/api/admin/analytics/hotspots?days=${encodeURIComponent(applied.days)}&eps_m=${encodeURIComponent(applied.eps)}&min_points=${encodeURIComponent(applied.minPoints)}&utm_srid=${encodeURIComponent(applied.utmSrid)}`;

  const responseQuery = useSWR<ResponseTimeRow[]>('/api/admin/analytics/response-times');
  const loadQuery = useSWR<HospitalLoadRow[]>('/api/admin/analytics/hospital-load');
  const hotspotsQuery = useSWR<HotspotRow[]>(hotspotsKey);
  const utilisationQuery = useSWR<UtilisationRow[]>('/api/admin/analytics/utilisation');

  const hotspotColumns: Column<HotspotRow>[] = [
    { key: 'cluster', header: 'Cluster', render: (row) => `#${row.cluster_id}` },
    { key: 'incidents', header: 'Incidents', render: (row) => formatNumber(row.incidents) },
    { key: 'centroid', header: 'Centroid (lat, lon)', render: (row) => centroidText(row.centroid) },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-ink">Analytics</h2>
        <p className="mt-1 text-sm text-muted">Response times, hospital load, hotspots and fleet utilisation.</p>
      </div>

      <Card title="Response time percentiles" description="On-scene time by zone and hour of day.">
        <DataBoundary
          isLoading={responseQuery.isLoading}
          error={responseQuery.error}
          empty={responseQuery.data?.length === 0}
          emptyTitle="No response times"
          emptyDescription="Percentiles appear once crews have marked arrivals on scene."
          onRetry={() => void responseQuery.mutate()}
        >
          <Table rows={responseQuery.data ?? []} columns={RESPONSE_COLUMNS} rowKey={(row) => `${row.zone}-${row.hour_of_day}`} />
        </DataBoundary>
      </Card>

      <Card title="Hospital load" description="Ranked by department bed occupancy.">
        <DataBoundary
          isLoading={loadQuery.isLoading}
          error={loadQuery.error}
          empty={loadQuery.data?.length === 0}
          emptyTitle="No hospital load data"
          emptyDescription="Add hospital departments to see occupancy rankings."
          onRetry={() => void loadQuery.mutate()}
        >
          <Table rows={loadQuery.data ?? []} columns={LOAD_COLUMNS} rowKey={(row) => row.hospital_id} />
        </DataBoundary>
      </Card>

      <Card title="Incident hotspots" description="DBSCAN clusters computed in PostGIS.">
        <div className="mb-4 grid gap-3 sm:grid-cols-4">
          <Input label="Days" type="number" min={1} value={days} onChange={(event) => setDays(event.target.value)} />
          <Input label="Eps (metres)" type="number" min={1} value={eps} onChange={(event) => setEps(event.target.value)} />
          <Input label="Min points" type="number" min={2} value={minPoints} onChange={(event) => setMinPoints(event.target.value)} />
          <Input label="UTM SRID" type="number" min={1} value={utmSrid} onChange={(event) => setUtmSrid(event.target.value)} />
        </div>
        <div className="mb-4 flex justify-end">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setApplied({ days, eps, minPoints, utmSrid })}
          >
            Apply filters
          </Button>
        </div>
        <DataBoundary
          isLoading={hotspotsQuery.isLoading}
          error={hotspotsQuery.error}
          empty={hotspotsQuery.data?.length === 0}
          emptyTitle="No hotspots found"
          emptyDescription="Try a longer period, a larger radius or fewer minimum points."
          onRetry={() => void hotspotsQuery.mutate()}
        >
          <Table rows={hotspotsQuery.data ?? []} columns={hotspotColumns} rowKey={(row) => row.cluster_id} />
        </DataBoundary>
      </Card>

      <Card title="Ambulance utilisation" description="Busy time across recorded assignments.">
        <DataBoundary
          isLoading={utilisationQuery.isLoading}
          error={utilisationQuery.error}
          empty={utilisationQuery.data?.length === 0}
          emptyTitle="No utilisation data"
          emptyDescription="Utilisation appears after ambulances complete assignments."
          onRetry={() => void utilisationQuery.mutate()}
        >
          <Table rows={utilisationQuery.data ?? []} columns={UTILISATION_COLUMNS} rowKey={(row) => row.ambulance_id} />
        </DataBoundary>
      </Card>
    </div>
  );
}
