'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { apiPatch, apiPost, apiPut } from '@/lib/api';
import { formatCoordinate, formatDateTime } from '@/lib/format';
import { getErrorMessage } from '@/lib/errorMessages';
import { statusMeta } from '@/lib/statusLabels';
import type { AssignmentStatus, CrewAssignment } from '@/types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { Input } from '@/components/ui/Input';
import { SeverityBadge, StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';

const NEXT_STATUS: Partial<Record<AssignmentStatus, { status: AssignmentStatus; label: string }>> = {
  dispatched: { status: 'on_scene', label: 'Mark on scene' },
  on_scene: { status: 'transporting', label: 'Start transport' },
  transporting: { status: 'arrived', label: 'Mark arrived' },
};

export default function CrewPage() {
  const toast = useToast();
  const { data: assignment, error, isLoading, mutate } = useSWR<CrewAssignment | null>('/api/crew/assignment', {
    refreshInterval: 10000,
  });
  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  useEffect(() => {
    if (!assignment) return;
    if (assignment.ambulance_lat !== null && assignment.ambulance_lon !== null) {
      setLat(String(assignment.ambulance_lat));
      setLon(String(assignment.ambulance_lon));
    } else {
      setLat(String(assignment.incident_lat));
      setLon(String(assignment.incident_lon));
    }
  }, [assignment?.assignment_id, assignment?.ambulance_lat, assignment?.ambulance_lon]);

  async function runAction(
    key: string,
    action: () => Promise<unknown>,
    successTitle: string,
    successDescription?: string,
  ) {
    setBusy(key);
    setActionError(null);
    try {
      await action();
      toast.success(successTitle, successDescription);
      await mutate();
    } catch (cause) {
      setActionError(cause);
    } finally {
      setBusy(null);
    }
  }

  function handleStatus(next: AssignmentStatus) {
    if (!assignment) return;
    void runAction(
      `status-${next}`,
      () => apiPost(`/api/assignments/${assignment.assignment_id}/status`, { status: next }),
      'Status updated',
      `Assignment is now ${statusMeta(next, 'assignment').label.toLowerCase()}.`,
    );
  }

  function handleLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const latitude = Number(lat);
    const longitude = Number(lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      setActionError(new Error('Enter valid coordinates.'));
      return;
    }
    void runAction(
      'location',
      () => apiPatch('/api/crew/ambulance/location', { lat: latitude, lon: longitude }),
      'Location updated',
      'Your ambulance position was recorded.',
    );
  }

  function handleAvailability(status: 'available' | 'out_of_service') {
    void runAction(
      `availability-${status}`,
      () => apiPut('/api/crew/ambulance/availability', { status }),
      'Availability updated',
      `Ambulance is now ${statusMeta(status, 'ambulance').label.toLowerCase()}.`,
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-ink">Current assignment</h2>
          <p className="mt-1 text-sm text-muted">Update your status and position as the response progresses.</p>
        </div>
        <Link href="/crew/history" className="inline-flex min-h-[44px] items-center font-semibold text-brand hover:underline">
          View history →
        </Link>
      </div>

      {actionError !== null && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-danger">
          {getErrorMessage(actionError)}
        </div>
      )}

      <Card title="Active job" description="Refreshes every 10 seconds">
        <DataBoundary
          isLoading={isLoading}
          error={error}
          empty={!assignment}
          emptyTitle="No active assignment"
          emptyDescription="You will see an assignment here when dispatch sends your ambulance an incident."
          onRetry={() => void mutate()}
        >
          {assignment && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={assignment.status} kind="assignment" />
                <SeverityBadge severity={assignment.severity} />
                <span className="text-sm text-muted">Incident #{assignment.incident_id}</span>
              </div>
              <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="text-xs font-semibold uppercase text-muted">Type</dt>
                  <dd className="mt-1 text-sm">{assignment.incident_type}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase text-muted">Zone</dt>
                  <dd className="mt-1 text-sm">{assignment.zone}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase text-muted">Hospital</dt>
                  <dd className="mt-1 text-sm">{assignment.hospital_name}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase text-muted">Dispatched</dt>
                  <dd className="mt-1 text-sm">{formatDateTime(assignment.dispatched_at)}</dd>
                </div>
              </dl>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg bg-canvas p-3 text-sm">
                  <p className="text-xs font-semibold uppercase text-muted">Incident location</p>
                  <p className="mt-1 tabular-nums">
                    {formatCoordinate(assignment.incident_lat)}, {formatCoordinate(assignment.incident_lon)}
                  </p>
                </div>
                <div className="rounded-lg bg-canvas p-3 text-sm">
                  <p className="text-xs font-semibold uppercase text-muted">Hospital location</p>
                  <p className="mt-1 tabular-nums">
                    {formatCoordinate(assignment.hospital_lat)}, {formatCoordinate(assignment.hospital_lon)}
                  </p>
                </div>
              </div>
              {NEXT_STATUS[assignment.status] && (
                <div className="border-t border-slate-100 pt-4">
                  <Button
                    onClick={() => handleStatus(NEXT_STATUS[assignment.status]!.status)}
                    loading={busy === `status-${NEXT_STATUS[assignment.status]!.status}`}
                    className="w-full sm:w-auto"
                  >
                    {NEXT_STATUS[assignment.status]!.label}
                  </Button>
                </div>
              )}
            </div>
          )}
        </DataBoundary>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Update location" description="Manual position update (no GPS hardware in v1).">
          <form onSubmit={handleLocation} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Latitude"
                type="number"
                step="any"
                min={-90}
                max={90}
                value={lat}
                onChange={(event) => setLat(event.target.value)}
                required
              />
              <Input
                label="Longitude"
                type="number"
                step="any"
                min={-180}
                max={180}
                value={lon}
                onChange={(event) => setLon(event.target.value)}
                required
              />
            </div>
            <Button type="submit" loading={busy === 'location'}>Send location</Button>
          </form>
        </Card>

        <Card title="Availability" description="Available or out of service when you have no active job.">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => handleAvailability('available')}
              loading={busy === 'availability-available'}
              disabled={Boolean(assignment)}
            >
              Mark available
            </Button>
            <Button
              variant="secondary"
              onClick={() => handleAvailability('out_of_service')}
              loading={busy === 'availability-out_of_service'}
              disabled={Boolean(assignment)}
            >
              Out of service
            </Button>
          </div>
          {assignment && (
            <p className="mt-3 text-xs text-muted">
              Availability can only change after the current assignment is completed or cancelled.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}
