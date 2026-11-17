'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { formatDateTime } from '@/lib/format';
import { statusMeta, type StatusKind } from '@/lib/statusLabels';
import type { AuditEntry } from '@/types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { Input } from '@/components/ui/Input';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Table, type Column } from '@/components/ui/Table';

interface Filters {
  incident_id: string;
  ambulance_id: string;
  assignment_id: string;
  user_id: string;
  from: string;
  to: string;
}

const EMPTY_FILTERS: Filters = {
  incident_id: '', ambulance_id: '', assignment_id: '', user_id: '', from: '', to: '',
};

const ENTITY_KIND: Record<string, StatusKind> = {
  incident: 'incident',
  assignment: 'assignment',
  ambulance: 'ambulance',
};

function buildQuery(filters: Filters): string {
  const params = new URLSearchParams();
  (Object.keys(filters) as Array<keyof Filters>).forEach((key) => {
    const value = filters[key].trim();
    if (value) params.set(key, value);
  });
  const query = params.toString();
  return query ? `?${query}` : '';
}

export default function AdminAuditPage() {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<Filters>(EMPTY_FILTERS);
  const query = useSWR<AuditEntry[]>(`/api/admin/audit${buildQuery(applied)}`);

  const columns: Column<AuditEntry>[] = [
    { key: 'time', header: 'Changed', render: (row) => formatDateTime(row.changed_at) },
    { key: 'entity', header: 'Entity', render: (row) => `${row.entity_type} #${row.entity_id}` },
    {
      key: 'transition',
      header: 'Transition',
      render: (row) => (
        <span className="flex flex-wrap items-center gap-2">
          {row.old_status ? (
            <span className="text-xs text-muted">{statusMeta(row.old_status, ENTITY_KIND[row.entity_type] ?? 'incident').label}</span>
          ) : (
            <span className="text-xs text-muted">—</span>
          )}
          <span aria-hidden="true">→</span>
          <StatusBadge status={row.new_status} kind={ENTITY_KIND[row.entity_type] ?? 'incident'} />
        </span>
      ),
    },
    { key: 'actor', header: 'Changed by', render: (row) => row.changed_by_name ?? `User #${row.changed_by ?? '—'}` },
    { key: 'log', header: 'Log #', render: (row) => row.log_id },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-ink">Audit log</h2>
        <p className="mt-1 text-sm text-muted">Filter status changes by entity, user or date range.</p>
      </div>

      <Card title="Filters">
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Input label="Incident ID" type="number" min={1} value={filters.incident_id} onChange={(event) => setFilters({ ...filters, incident_id: event.target.value })} />
          <Input label="Ambulance ID" type="number" min={1} value={filters.ambulance_id} onChange={(event) => setFilters({ ...filters, ambulance_id: event.target.value })} />
          <Input label="Assignment ID" type="number" min={1} value={filters.assignment_id} onChange={(event) => setFilters({ ...filters, assignment_id: event.target.value })} />
          <Input label="User ID" type="number" min={1} value={filters.user_id} onChange={(event) => setFilters({ ...filters, user_id: event.target.value })} />
          <Input label="From" type="datetime-local" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} />
          <Input label="To" type="datetime-local" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} />
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => { setFilters(EMPTY_FILTERS); setApplied(EMPTY_FILTERS); }}>
            Reset
          </Button>
          <Button onClick={() => setApplied(filters)}>Apply filters</Button>
        </div>
      </Card>

      <Card title="Status log" description="Up to 500 most recent matching events.">
        <DataBoundary
          isLoading={query.isLoading}
          error={query.error}
          empty={query.data?.length === 0}
          emptyTitle="No audit events"
          emptyDescription="No status changes match the selected filters."
          onRetry={() => void query.mutate()}
        >
          <Table rows={query.data ?? []} columns={columns} rowKey={(row) => row.log_id} caption="Audit log" />
        </DataBoundary>
      </Card>
    </div>
  );
}
