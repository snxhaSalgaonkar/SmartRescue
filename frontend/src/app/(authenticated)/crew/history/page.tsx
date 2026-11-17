'use client';

import useSWR from 'swr';
import type { CrewHistoryRow } from '@/types';
import { formatDateTime } from '@/lib/format';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { SeverityBadge, StatusBadge } from '@/components/ui/StatusBadge';
import { Table, type Column } from '@/components/ui/Table';

const COLUMNS: Column<CrewHistoryRow>[] = [
  { key: 'id', header: 'Assignment', render: (row) => <span className="font-semibold">#{row.assignment_id}</span> },
  { key: 'incident', header: 'Incident', render: (row) => `#${row.incident_id}` },
  { key: 'type', header: 'Type', render: (row) => row.incident_type },
  { key: 'severity', header: 'Severity', render: (row) => <SeverityBadge severity={row.severity} showLabel={false} /> },
  { key: 'zone', header: 'Zone', render: (row) => row.zone },
  { key: 'hospital', header: 'Hospital', render: (row) => row.hospital_name },
  { key: 'dispatched', header: 'Dispatched', render: (row) => formatDateTime(row.dispatched_at) },
  { key: 'arrived', header: 'Arrived', render: (row) => formatDateTime(row.arrived_at) },
  { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} kind="assignment" /> },
];

export default function CrewHistoryPage() {
  const { data, error, isLoading, mutate } = useSWR<CrewHistoryRow[]>('/api/crew/history', {
    refreshInterval: 30000,
  });

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-ink">Assignment history</h2>
        <p className="mt-1 text-sm text-muted">Your ambulance&apos;s most recent responses.</p>
      </div>
      <Card title="Past assignments" description="Up to 100 most recent records">
        <DataBoundary
          isLoading={isLoading}
          error={error}
          empty={data?.length === 0}
          emptyTitle="No assignments yet"
          emptyDescription="Completed and cancelled jobs for your ambulance will be listed here."
          onRetry={() => void mutate()}
        >
          <Table rows={data ?? []} columns={COLUMNS} rowKey={(row) => row.assignment_id} caption="Assignment history" />
        </DataBoundary>
      </Card>
    </div>
  );
}
