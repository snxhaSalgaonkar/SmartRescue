'use client';

import Link from 'next/link';
import useSWR from 'swr';
import type { Incident } from '@/types';
import { formatDateTime } from '@/lib/format';
import { LiveMap } from '@/components/map/LiveMap';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { SeverityBadge, StatusBadge } from '@/components/ui/StatusBadge';
import { Table, type Column } from '@/components/ui/Table';

const COLUMNS: Column<Incident>[] = [
  { key: 'id', header: 'Incident', render: (row) => <span className="font-semibold text-ink">#{row.incident_id}</span> },
  { key: 'type', header: 'Type', render: (row) => row.incident_type_name ?? '—' },
  { key: 'severity', header: 'Severity', render: (row) => <SeverityBadge severity={row.severity} showLabel={false} /> },
  { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} kind="incident" /> },
  { key: 'zone', header: 'Zone', render: (row) => row.zone_name ?? '—' },
  { key: 'reported', header: 'Reported', render: (row) => formatDateTime(row.reported_at) },
  {
    key: 'action',
    header: 'Action',
    render: (row) => (
      <Link
        href={`/dispatcher/incidents/${row.incident_id}`}
        className="inline-flex min-h-[44px] items-center font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        View details
      </Link>
    ),
  },
];

export default function DispatcherPage() {
  const { data, error, isLoading, mutate } = useSWR<Incident[]>('/api/incidents?status=active', {
    refreshInterval: 10000,
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-ink">Active incidents</h2>
          <p className="mt-1 text-sm text-muted">Monitor the live map and respond to new reports.</p>
        </div>
        <Link href="/dispatcher/incidents/new">
          <Button>Register incident</Button>
        </Link>
      </div>

      <LiveMap />

      <Card
        title="Incident queue"
        description="Active and recently dispatched incidents · refreshes every 10 seconds"
      >
        <DataBoundary
          isLoading={isLoading}
          error={error}
          empty={data?.length === 0}
          emptyTitle="No active incidents"
          emptyDescription="New reports will appear here as soon as they are registered."
          onRetry={() => void mutate()}
        >
          <Table
            rows={data ?? []}
            columns={COLUMNS}
            rowKey={(row) => row.incident_id}
            caption="Active incidents"
          />
        </DataBoundary>
      </Card>
    </div>
  );
}
