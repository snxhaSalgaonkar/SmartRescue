'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { apiPost } from '@/lib/api';
import { formatDateTime, formatDistance } from '@/lib/format';
import { getErrorMessage } from '@/lib/errorMessages';
import type { BedReservation, IncomingAssignment } from '@/types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { Modal } from '@/components/ui/Modal';
import { SeverityBadge, StatusBadge } from '@/components/ui/StatusBadge';
import { Table, type Column } from '@/components/ui/Table';
import { useToast } from '@/components/ui/Toast';

const INCOMING_COLUMNS = (onConfirm: (row: IncomingAssignment) => void, onReady: (row: IncomingAssignment) => void, busyId: number | null): Column<IncomingAssignment>[] => [
  { key: 'id', header: 'Assignment', render: (row) => <span className="font-semibold">#{row.assignment_id}</span> },
  { key: 'incident', header: 'Incident', render: (row) => `#${row.incident_id} · ${row.incident_type}` },
  { key: 'severity', header: 'Severity', render: (row) => <SeverityBadge severity={row.severity} showLabel={false} /> },
  { key: 'ambulance', header: 'Ambulance', render: (row) => `${row.ambulance_reg} (${row.ambulance_type})` },
  { key: 'crew', header: 'Crew', render: (row) => row.crew_name ?? '—' },
  { key: 'dispatched', header: 'Dispatched', render: (row) => formatDateTime(row.dispatched_at) },
  { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} kind="assignment" /> },
  { key: 'eta', header: 'ETA', render: (row) => <span>{row.eta_seconds == null ? 'Unavailable' : `~${Math.max(1, Math.ceil(row.eta_seconds / 60))} min`}<small className="block text-muted">{formatDistance(row.road_distance_m)}</small></span> },
  { key: 'routing', header: 'Routing', render: (row) => row.degraded ? <span className="font-semibold text-amber-700">Degraded</span> : 'Road' },
  { key: 'readiness', header: 'Readiness', render: (row) => row.hospital_prepared_at ? <span className="text-emerald-700">Ready · {formatDateTime(row.hospital_prepared_at)}</span> : <Button size="sm" disabled={busyId === row.assignment_id} onClick={() => onReady(row)}>Prepare</Button> },
  {
    key: 'action',
    header: 'Action',
    render: (row) => (
      <Button
        size="sm"
        disabled={row.status !== 'arrived'}
        onClick={() => onConfirm(row)}
        title={row.status !== 'arrived' ? 'Available when the crew marks arrived' : undefined}
      >
        Confirm arrival
      </Button>
    ),
  },
];

const RESERVATION_COLUMNS: Column<BedReservation>[] = [
  { key: 'id', header: 'Reservation', render: (row) => `#${row.reservation_id}` },
  { key: 'dept', header: 'Department', render: (row) => row.department },
  { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} kind="reservation" /> },
  { key: 'incident', header: 'Incident', render: (row) => `#${row.incident_id} · ${row.incident_type}` },
  { key: 'reserved', header: 'Reserved', render: (row) => formatDateTime(row.reserved_at) },
  { key: 'released', header: 'Released', render: (row) => formatDateTime(row.released_at) },
];

export default function HospitalIncomingPage() {
  const toast = useToast();
  const incomingQuery = useSWR<IncomingAssignment[]>('/api/hospital/incoming', { refreshInterval: 10000 });
  const reservationsQuery = useSWR<BedReservation[]>('/api/hospital/reservations', { refreshInterval: 15000 });
  const [target, setTarget] = useState<IncomingAssignment | null>(null);
  const [busy, setBusy] = useState(false);
  const [readyBusy, setReadyBusy] = useState<number | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  async function confirmArrival() {
    if (!target) return;
    setBusy(true);
    setActionError(null);
    try {
      await apiPost(`/api/assignments/${target.assignment_id}/confirm-arrival`);
      toast.success('Arrival confirmed', 'The bed is consumed, the ambulance is free and the incident is closed.');
      setTarget(null);
      await Promise.all([incomingQuery.mutate(), reservationsQuery.mutate()]);
    } catch (error) {
      setActionError(error);
    } finally {
      setBusy(false);
    }
  }

  async function markReady(row: IncomingAssignment) {
    setReadyBusy(row.assignment_id);
    try {
      await apiPost(`/api/hospital/incoming/${row.assignment_id}/ready`);
      toast.success('Hospital readiness recorded', `Assignment #${row.assignment_id} is marked ready to receive.`);
      await incomingQuery.mutate();
    } catch (error) {
      setActionError(error);
    } finally {
      setReadyBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-brand">Hospital workspace</p>
        <h2 className="text-2xl font-bold tracking-tight text-ink">Incoming patients</h2>
        <p className="mt-1 text-sm text-muted">Prepare to receive and confirm arrival.</p>
      </div>

      {actionError !== null && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-danger">
          {getErrorMessage(actionError)}
        </div>
      )}

      <Card title="Active inbound assignments" description="Refreshes every 10 seconds">
        <DataBoundary
          isLoading={incomingQuery.isLoading}
          error={incomingQuery.error}
          empty={incomingQuery.data?.length === 0}
          emptyTitle="No inbound ambulances"
          emptyDescription="Assignments routed to your hospital will appear here."
          onRetry={() => void incomingQuery.mutate()}
        >
          <Table
            rows={incomingQuery.data ?? []}
            columns={INCOMING_COLUMNS((row) => setTarget(row), (row) => void markReady(row), readyBusy)}
            rowKey={(row) => row.assignment_id}
            caption="Incoming assignments"
          />
        </DataBoundary>
      </Card>

      <Card title="Bed reservations" description="Reserved, released and cancelled reservations for your hospital.">
        <DataBoundary
          isLoading={reservationsQuery.isLoading}
          error={reservationsQuery.error}
          empty={reservationsQuery.data?.length === 0}
          emptyTitle="No reservations"
          emptyDescription="Bed reservations appear here when an ambulance is dispatched to your hospital."
          onRetry={() => void reservationsQuery.mutate()}
        >
          <Table
            rows={reservationsQuery.data ?? []}
            columns={RESERVATION_COLUMNS}
            rowKey={(row) => row.reservation_id}
            caption="Bed reservations"
          />
        </DataBoundary>
      </Card>

      <Modal
        open={target !== null}
        title="Confirm patient arrival?"
        description={`Assignment #${target?.assignment_id ?? ''} · ${target?.ambulance_reg ?? ''}`}
        onClose={() => setTarget(null)}
      >
        <p className="text-sm text-muted">
          This completes the assignment, closes the incident, frees the ambulance and consumes the reserved bed.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setTarget(null)}>Not yet</Button>
          <Button onClick={() => void confirmArrival()} loading={busy}>Confirm arrival</Button>
        </div>
      </Modal>
    </div>
  );
}
