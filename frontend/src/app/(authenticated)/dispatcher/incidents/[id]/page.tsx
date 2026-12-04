'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import useSWR from 'swr';
import { apiGet, apiPost } from '@/lib/api';
import { formatDateTime, formatDistance, formatCoordinate, formatAge, isPingFresh } from '@/lib/format';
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
  AmbulanceCandidatesResponse,
  HospitalRecommendationsResponse,
  TrackingLink,
} from '@/types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { Modal } from '@/components/ui/Modal';
import { SeverityBadge, StatusBadge } from '@/components/ui/StatusBadge';
import { Table, type Column } from '@/components/ui/Table';
import { Textarea } from '@/components/ui/Input';
import { RouteMap } from '@/components/map/RouteMap';
import { RankSourceBadge } from '@/components/ui/RankBadge';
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
  { key: 'position', header: 'Position', render: (row) => row.position_source === 'home_zone' ? 'Home zone (approx.)' : row.position_source === 'manual' ? 'Manual' : 'GPS' },
  { key: 'road', header: 'Road ETA', render: (row) => row.travel_time_s == null ? 'Fallback estimate' : `${Math.ceil(row.travel_time_s / 60)} min` },
  { key: 'freshness', header: 'GPS freshness', render: (row) => <span className={isPingFresh(row.last_ping_at) ? 'text-emerald-700' : 'text-amber-700'}>{formatAge(row.last_ping_at)}{row.accuracy_m == null ? '' : ` · ±${Math.round(row.accuracy_m)} m`}</span> },
];

const HOSPITAL_COLUMNS: Column<HospitalRecommendation>[] = [
  { key: 'rank', header: '#', render: (_row, index) => index! + 1 },
  { key: 'name', header: 'Hospital', render: (row) => <span className="font-semibold">{row.name}</span> },
  { key: 'beds', header: 'Free beds', render: (row) => `${row.available_beds} / ${row.total_beds}` },
  { key: 'distance', header: 'Distance', render: (row) => formatDistance(row.distance_m) },
  { key: 'eta', header: 'Road ETA', render: (row) => row.travel_time_s == null ? 'Fallback estimate' : `${Math.ceil(row.travel_time_s / 60)} min` },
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
  const [trackingLink, setTrackingLink] = useState<TrackingLink | null>(null);
  const [linkBusy, setLinkBusy] = useState(false);

  const incidentKey = incidentId ? `/api/incidents/${incidentId}` : null;
  const candidatesKey = incidentId ? `/api/incidents/${incidentId}/ambulance-candidates` : null;
  const hospitalsKey = incidentId ? `/api/incidents/${incidentId}/hospital-recommendations` : null;
  const timelineKey = incidentId ? `/api/incidents/${incidentId}/timeline` : null;

  const incidentQuery = useSWR<Incident>(incidentKey);
  const candidatesQuery = useSWR<AmbulanceCandidatesResponse>(candidatesKey, { refreshInterval: 10000 });
  const hospitalsQuery = useSWR<HospitalRecommendationsResponse>(hospitalsKey, { refreshInterval: 15000 });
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

  async function shareTrackingLink() {
    if (!incidentId) return;
    setLinkBusy(true);
    try {
      const result = await apiGet<TrackingLink>(`/api/incidents/${incidentId}/tracking-link`);
      setTrackingLink(result);
      try {
        await navigator.clipboard?.writeText(result.url);
        toast.success('Reporter link ready', 'The tracking URL was copied when clipboard access is available.');
      } catch {
        toast.success('Reporter link ready', 'Copy the tracking URL shown below to share it.');
      }
    } catch (error) {
      setActionError(error);
    } finally {
      setLinkBusy(false);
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
          {incident && <Button variant="secondary" onClick={() => void shareTrackingLink()} loading={linkBusy}>Reporter link</Button>}
          {canDispatch && <Button onClick={() => setDispatchOpen(true)}>Dispatch nearest</Button>}
          {canCancel && (
            <Button variant="danger" onClick={() => setCancelOpen(true)}>
              Cancel incident
            </Button>
          )}
        </div>
      </div>

      {trackingLink && <Card title="Reporter tracking link" description="Share this private link with the reporter.">
        <a className="break-all text-sm font-semibold text-brand underline" href={trackingLink.url} target="_blank" rel="noreferrer">{trackingLink.url}</a>
        <p className="mt-2 text-xs text-muted">{trackingLink.expires_at ? `Expires ${formatDateTime(trackingLink.expires_at)}` : 'Expires after incident closure and the retention period.'}</p>
      </Card>}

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
                <dd className="mt-1 text-sm">{incident.hospital_name ?? 'Not selected'}{incident.hospital_prepared_at && <span className="ml-2 text-emerald-700">Ready · {formatDateTime(incident.hospital_prepared_at)}</span>}</dd>
              </div>
            </dl>
          )}
        </DataBoundary>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title="Ranked ambulance candidates"
          description={`Ranked by ${candidatesQuery.data?.rank_source ?? 'road'} travel time. Stale or missing GPS uses the ambulance home-zone centre as an approximate position.`}
        >
          <DataBoundary
            isLoading={candidatesQuery.isLoading}
            error={candidatesQuery.error}
            empty={candidatesQuery.data?.candidates.length === 0}
            emptyTitle="No suitable ambulance"
            emptyDescription="No available ambulance meets this incident's minimum vehicle type, including home-zone fallback locations."
            onRetry={() => void candidatesQuery.mutate()}
          >
            <Table rows={candidatesQuery.data?.candidates ?? []} columns={CANDIDATE_COLUMNS} rowKey={(row) => row.ambulance_id} compact />
          </DataBoundary>
        </Card>

        <Card
          title="Hospital recommendations"
          description={`Top distance shortlist ranked by ${hospitalsQuery.data?.rank_source ?? 'road'} travel time from the incident.`}
        >
          <DataBoundary
            isLoading={hospitalsQuery.isLoading}
            error={hospitalsQuery.error}
            empty={hospitalsQuery.data?.recommendations.length === 0}
            emptyTitle="No suitable hospital"
            emptyDescription="No hospital has a free bed in the required department right now."
            onRetry={() => void hospitalsQuery.mutate()}
          >
            <Table rows={hospitalsQuery.data?.recommendations ?? []} columns={HOSPITAL_COLUMNS} rowKey={(row) => row.hospital_id} compact />
          </DataBoundary>
        </Card>
      </div>

      {candidatesQuery.data?.candidates[0]?.route && incident && <Card title="Top ambulance route" description="Road route from the highest-ranked ambulance to the incident scene." actions={<RankSourceBadge source={candidatesQuery.data.rank_source} />} bodyClassName="p-0">
        <RouteMap
          route={candidatesQuery.data.candidates[0].route ?? null}
          center={[incident.lat, incident.lon]}
          markers={[{ position: [incident.lat, incident.lon], label: 'Incident scene', glyph: '!' }]}
          height={360}
        />
      </Card>}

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
