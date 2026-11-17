'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import useSWR from 'swr';
import { apiPost } from '@/lib/api';
import { formatDateTime, formatDistance, formatCoordinate } from '@/lib/format';
import { getErrorMessage } from '@/lib/errorMessages';
import { statusMeta, type StatusKind } from '@/lib/statusLabels';
import type {
  AmbulanceCandidate,
  CancelResult,
  CurrentUser,
  DispatchResult,
  HospitalRecommendation,
  Incident,
  TimelineEntry,
} from '@/types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { Modal } from '@/components/ui/Modal';
import { SeverityBadge, StatusBadge } from '@/components/ui/StatusBadge';
import { Table, type Column } from '@/components/ui/Table';
import { Textarea } from '@/components/ui/Input';
import { useToast } from '@/components/ui/Toast';

const ENTITY_KIND: Record<string, StatusKind> = {
  incident: 'incident',
  assignment: 'assignment',
  ambulance: 'ambulance',
};

const CANDIDATE_COLUMNS: Column<AmbulanceCandidate>[] = [
  { key: 'rank', header: '#', render: (_row, index) => index! + 1 },
  { key: 'reg', header: 'Registration', render: (row) => <span className="font-semibold">{row.reg_no}</span> },
  { key: 'type', header: 'Type', render: (row) => row.type_name },
  { key: 'zone', header: 'Home zone depth', render: (row) => row.zone_depth === 0 ? 'Local' : `${row.zone_depth} hops` },
  { key: 'distance', header: 'Distance', render: (row) => formatDistance(row.distance_m) },
];

const HOSPITAL_COLUMNS: Column<HospitalRecommendation>[] = [
  { key: 'rank', header: '#', render: (_row, index) => index! + 1 },
  { key: 'name', header: 'Hospital', render: (row) => <span className="font-semibold">{row.name}</span> },
  { key: 'beds', header: 'Free beds', render: (row) => `${row.available_beds} / ${row.total_beds}` },
  { key: 'distance', header: 'Distance', render: (row) => formatDistance(row.distance_m) },
  { key: 'score', header: 'Score', render: (row) => row.score.toFixed(3) },
];

export default function IncidentDetailPage() {
  const params = useParams<{ id: string }>();
  const rawId = params?.id ?? '';
  const incidentId = /^\d+$/.test(rawId) ? rawId : null;
  const toast = useToast();
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'dispatch' | 'cancel' | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const incidentKey = incidentId ? `/api/incidents/${incidentId}` : null;
  const candidatesKey = incidentId ? `/api/incidents/${incidentId}/ambulance-candidates` : null;
  const hospitalsKey = incidentId ? `/api/incidents/${incidentId}/hospital-recommendations` : null;
  const timelineKey = incidentId ? `/api/incidents/${incidentId}/timeline` : null;

  const incidentQuery = useSWR<Incident>(incidentKey);
  const candidatesQuery = useSWR<AmbulanceCandidate[]>(candidatesKey);
  const hospitalsQuery = useSWR<HospitalRecommendation[]>(hospitalsKey);
  const timelineQuery = useSWR<TimelineEntry[]>(timelineKey);
  const { data: user } = useSWR<CurrentUser>('/api/auth/me');

  async function refreshAll() {
    await Promise.all([
      incidentQuery.mutate(),
      candidatesQuery.mutate(),
      hospitalsQuery.mutate(),
      timelineQuery.mutate(),
    ]);
  }

  async function handleDispatch() {
    if (!incidentId) return;
    setBusy('dispatch');
    setActionError(null);
    try {
      const result = await apiPost<DispatchResult>(`/api/incidents/${incidentId}/dispatch`);
      toast.success('Ambulance dispatched', `${result.reg_no} assigned · ${result.hospital_name}`);
      setDispatchOpen(false);
      await refreshAll();
    } catch (error) {
      setActionError(error);
    } finally {
      setBusy(null);
    }
  }

  async function handleCancel() {
    if (!incidentId) return;
    setBusy('cancel');
    setActionError(null);
    try {
      await apiPost<CancelResult>(`/api/incidents/${incidentId}/cancel`, { reason });
      toast.success('Incident cancelled', 'Any active assignment and bed reservation were released.');
      setCancelOpen(false);
      setReason('');
      await refreshAll();
    } catch (error) {
      setActionError(error);
    } finally {
      setBusy(null);
    }
  }

  const timelineColumns: Column<TimelineEntry>[] = [
    { key: 'time', header: 'Time', render: (row) => formatDateTime(row.changed_at) },
    { key: 'entity', header: 'Entity', render: (row) => `${row.entity_type} #${row.entity_id}` },
    {
      key: 'transition',
      header: 'Transition',
      render: (row) => (
        <span className="flex flex-wrap items-center gap-2">
          {row.old_status ? (
            <StatusBadge status={row.old_status} kind={ENTITY_KIND[row.entity_type] ?? 'incident'} />
          ) : (
            <span className="text-xs text-muted">—</span>
          )}
          <span aria-hidden="true">→</span>
          <StatusBadge status={row.new_status} kind={ENTITY_KIND[row.entity_type] ?? 'incident'} />
        </span>
      ),
    },
    { key: 'actor', header: 'Changed by', render: (row) => row.changed_by_name ?? `User #${row.changed_by ?? '—'}` },
  ];

  if (!incidentId) {
    return (
      <Card title="Incident details">
        <p className="text-sm text-danger">This incident link is not valid.</p>
        <Link href="/dispatcher" className="mt-3 inline-block text-sm font-semibold text-brand hover:underline">
          Back to live map
        </Link>
      </Card>
    );
  }

  const incident = incidentQuery.data;
  const canModify = user?.role === 'dispatcher';
  const canDispatch = canModify && incident?.status === 'reported';
  const canCancel = canModify && incident?.status !== 'closed' && incident?.status !== 'cancelled';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-ink">
            Incident #{incidentId}
            {incident && <span className="ml-2 text-base font-normal text-muted">{incident.incident_type_name}</span>}
          </h2>
          <p className="mt-1 text-sm text-muted">
            <Link href="/dispatcher" className="font-semibold text-brand hover:underline">
              ← Back to live map
            </Link>
          </p>
        </div>
        <div className="flex gap-2">
          {canDispatch && <Button onClick={() => setDispatchOpen(true)}>Dispatch nearest</Button>}
          {canCancel && (
            <Button variant="danger" onClick={() => setCancelOpen(true)}>
              Cancel incident
            </Button>
          )}
        </div>
      </div>

      {actionError !== null && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-danger">
          {getErrorMessage(actionError)}
        </div>
      )}

      <Card title="Summary">
        <DataBoundary
          isLoading={incidentQuery.isLoading}
          error={incidentQuery.error}
          empty={!incident}
          emptyTitle="Incident not found"
          onRetry={() => void incidentQuery.mutate()}
        >
          {incident && (
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">Status</dt>
                <dd className="mt-1"><StatusBadge status={incident.status} kind="incident" /></dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">Severity</dt>
                <dd className="mt-1"><SeverityBadge severity={incident.severity} /></dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">Reported</dt>
                <dd className="mt-1 text-sm">{formatDateTime(incident.reported_at)}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">Zone</dt>
                <dd className="mt-1 text-sm">{incident.zone_name ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">Coordinates</dt>
                <dd className="mt-1 text-sm tabular-nums">
                  {formatCoordinate(incident.lat)}, {formatCoordinate(incident.lon)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">Required department</dt>
                <dd className="mt-1 text-sm">{incident.required_dept_name ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">Ambulance</dt>
                <dd className="mt-1 text-sm">
                  {incident.ambulance_reg
                    ? `${incident.ambulance_reg} · ${statusMeta(incident.assignment_status, 'assignment').label}`
                    : 'Not assigned'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted">Hospital</dt>
                <dd className="mt-1 text-sm">{incident.hospital_name ?? 'Not selected'}</dd>
              </div>
            </dl>
          )}
        </DataBoundary>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title="Ranked ambulance candidates"
          description="Nearest suitable vehicles from the incident zone and its neighbours."
        >
          <DataBoundary
            isLoading={candidatesQuery.isLoading}
            error={candidatesQuery.error}
            empty={candidatesQuery.data?.length === 0}
            emptyTitle="No suitable ambulance"
            emptyDescription="No ambulance is free right now. Try again or widen the search."
            onRetry={() => void candidatesQuery.mutate()}
          >
            <Table rows={candidatesQuery.data ?? []} columns={CANDIDATE_COLUMNS} rowKey={(row) => row.ambulance_id} compact />
          </DataBoundary>
        </Card>

        <Card
          title="Hospital recommendations"
          description="Ranked by distance and available beds for the required department."
        >
          <DataBoundary
            isLoading={hospitalsQuery.isLoading}
            error={hospitalsQuery.error}
            empty={hospitalsQuery.data?.length === 0}
            emptyTitle="No suitable hospital"
            emptyDescription="No hospital has a free bed in the required department right now."
            onRetry={() => void hospitalsQuery.mutate()}
          >
            <Table rows={hospitalsQuery.data ?? []} columns={HOSPITAL_COLUMNS} rowKey={(row) => row.hospital_id} compact />
          </DataBoundary>
        </Card>
      </div>

      <Card title="Incident timeline" description="Every status change recorded for this response.">
        <DataBoundary
          isLoading={timelineQuery.isLoading}
          error={timelineQuery.error}
          empty={timelineQuery.data?.length === 0}
          emptyTitle="No timeline events"
          emptyDescription="Status changes will appear here as the response progresses."
          onRetry={() => void timelineQuery.mutate()}
        >
          <Table rows={timelineQuery.data ?? []} columns={timelineColumns} rowKey={(row) => row.log_id} compact />
        </DataBoundary>
      </Card>

      <Modal
        open={dispatchOpen}
        title="Dispatch nearest ambulance?"
        description="The API atomically selects the first available ranked ambulance and hospital, then reserves a bed."
        onClose={() => setDispatchOpen(false)}
      >
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDispatchOpen(false)}>Keep waiting</Button>
          <Button onClick={() => void handleDispatch()} loading={busy === 'dispatch'}>Confirm dispatch</Button>
        </div>
      </Modal>

      <Modal
        open={cancelOpen}
        title="Cancel this incident?"
        description="This releases any active assignment and returns the reserved bed to the hospital."
        onClose={() => setCancelOpen(false)}
      >
        <div className="space-y-4">
          <Textarea
            label="Reason (optional)"
            rows={3}
            maxLength={500}
            placeholder="e.g. duplicate report"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCancelOpen(false)}>Keep incident</Button>
            <Button variant="danger" onClick={() => void handleCancel()} loading={busy === 'cancel'}>
              Confirm cancellation
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
