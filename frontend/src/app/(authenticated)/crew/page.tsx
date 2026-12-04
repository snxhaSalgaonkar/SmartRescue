'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { apiPatch, apiPost, apiPut } from '@/lib/api';
import {
  formatAge,
  formatCoordinate,
  formatDateTime,
  formatDistance,
  formatSeconds,
  isPingFresh,
} from '@/lib/format';
import { isValidLatLng } from '@/lib/map';
import { getErrorMessage } from '@/lib/errorMessages';
import { severityMeta, statusMeta } from '@/lib/statusLabels';
import type {
  AmbulanceLocation,
  AssignmentStatus,
  CrewAssignment,
  CrewRoute,
  LocationSource,
} from '@/types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { ErrorState } from '@/components/ui/ErrorState';
import { Input } from '@/components/ui/Input';
import { RankSourceBadge, DegradedBadge } from '@/components/ui/RankBadge';
import { SeverityBadge, StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { RouteMap } from '@/components/map/RouteMap';
import type { RouteMarker } from '@/components/map/LeafletCanvas';

const NEXT_STATUS: Partial<Record<AssignmentStatus, { status: AssignmentStatus; label: string }>> = {
  dispatched: { status: 'on_scene', label: 'Mark on scene' },
  on_scene: { status: 'transporting', label: 'Start transport' },
  transporting: { status: 'arrived', label: 'Mark arrived' },
};

type GpsState = 'idle' | 'requesting' | 'sharing' | 'denied' | 'error' | 'unsupported';

interface LastFix {
  lat: number;
  lon: number;
  accuracy: number | null;
  at: number;
}

function haversineMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const earthRadius = 6371000;
  const toRadians = (value: number) => (value * Math.PI) / 180;
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.min(1, Math.sqrt(h)));
}

const GEOLOCATION_MESSAGES: Record<number, string> = {
  1: 'Location permission was denied. Allow location access in your browser settings, or use manual coordinates below.',
  2: 'Your location is currently unavailable. Move to an open area and try again, or use manual coordinates below.',
  3: 'Getting your location timed out. Try again, or use manual coordinates below.',
};

export default function CrewPage() {
  const toast = useToast();
  const { data: assignment, error, isLoading, mutate } = useSWR<CrewAssignment | null>(
    '/api/crew/assignment',
    { refreshInterval: 10000 },
  );
  const routeKey = assignment ? '/api/crew/assignment/route' : null;
  const routeQuery = useSWR<CrewRoute | null>(routeKey, { refreshInterval: 10000 });
  const route = routeQuery.data ?? null;

  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [locationInfo, setLocationInfo] = useState<AmbulanceLocation | null>(null);
  const [lastFix, setLastFix] = useState<LastFix | null>(null);
  const [sharing, setSharing] = useState(false);
  const [gpsState, setGpsState] = useState<GpsState>('idle');
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const watchIdRef = useRef<number | null>(null);
  const sharingRef = useRef(false);
  const gpsSendingRef = useRef(false);
  const lastSentRef = useRef<{ lat: number; lon: number; at: number } | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 10000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const currentWatch = watchIdRef;
    return () => {
      sharingRef.current = false;
      if (
        currentWatch.current !== null &&
        typeof navigator !== 'undefined' &&
        navigator.geolocation
      ) {
        navigator.geolocation.clearWatch(currentWatch.current);
      }
    };
  }, []);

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

  function stopGps() {
    sharingRef.current = false;
    if (
      watchIdRef.current !== null &&
      typeof navigator !== 'undefined' &&
      navigator.geolocation
    ) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    watchIdRef.current = null;
    lastSentRef.current = null;
    setSharing(false);
    setGpsState((current) =>
      current === 'denied' || current === 'unsupported' ? current : 'idle',
    );
  }

  async function sendGpsPing(latitude: number, longitude: number, accuracy: number | null) {
    if (gpsSendingRef.current) return;
    gpsSendingRef.current = true;
    try {
      const result = await apiPatch<AmbulanceLocation>('/api/crew/ambulance/location', {
        lat: latitude,
        lon: longitude,
        ...(accuracy !== null ? { accuracy_m: accuracy } : {}),
        source: 'gps',
      });
      setLocationInfo(result);
      setGpsError(null);
      setGpsState('sharing');
      setNowTick(Date.now());
    } catch (cause) {
      setGpsError(getErrorMessage(cause));
      setGpsState('error');
    } finally {
      gpsSendingRef.current = false;
    }
  }

  function startGps() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsState('unsupported');
      setGpsError('Geolocation is not available in this browser. Use manual coordinates below.');
      return;
    }

    setGpsError(null);
    setGpsState('requesting');
    sharingRef.current = true;
    setSharing(true);

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        if (!sharingRef.current) return;
        const { latitude, longitude, accuracy } = position.coords;
        const at = Date.now();
        const safeAccuracy = Number.isFinite(accuracy) ? accuracy : null;
        setLastFix({ lat: latitude, lon: longitude, accuracy: safeAccuracy, at });

        const previous = lastSentRef.current;
        const moved = previous ? haversineMeters(previous, { lat: latitude, lon: longitude }) : Infinity;
        // Throttle to ~8 s, but always send a meaningful move (> 25 m).
        if (previous && at - previous.at < 8000 && moved < 25) return;

        lastSentRef.current = { lat: latitude, lon: longitude, at };
        void sendGpsPing(latitude, longitude, safeAccuracy);
      },
      (geoError) => {
        if (!sharingRef.current) return;
        setGpsError(
          GEOLOCATION_MESSAGES[geoError.code] ??
            geoError.message ??
            'Could not read your location. Use manual coordinates below.',
        );
        setGpsState(geoError.code === 1 ? 'denied' : 'error');
        if (geoError.code === 1) stopGps();
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    watchIdRef.current = watchId;
  }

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

    setBusy('location');
    setActionError(null);
    void (async () => {
      try {
        const result = await apiPatch<AmbulanceLocation>('/api/crew/ambulance/location', {
          lat: latitude,
          lon: longitude,
          source: 'manual',
        });
        setLocationInfo(result);
        setNowTick(Date.now());
        toast.success('Location updated', 'Your ambulance position was recorded.');
        await mutate();
      } catch (cause) {
        setActionError(cause);
      } finally {
        setBusy(null);
      }
    })();
  }

  async function handleAvailability(status: 'available' | 'out_of_service') {
    setBusy(`availability-${status}`);
    setActionError(null);
    try {
      await apiPut('/api/crew/ambulance/availability', { status });
      if (status === 'out_of_service') stopGps();
      toast.success(
        'Availability updated',
        `Ambulance is now ${statusMeta(status, 'ambulance').label.toLowerCase()}.`,
      );
      await mutate();
    } catch (cause) {
      setActionError(cause);
    } finally {
      setBusy(null);
    }
  }

  const pingAt =
    locationInfo?.last_ping_at ??
    assignment?.ambulance_last_ping_at ??
    assignment?.last_ping_at ??
    null;
  const pingFresh = isPingFresh(pingAt, 60, nowTick);
  const accuracy =
    locationInfo?.location_accuracy_m ??
    assignment?.ambulance_accuracy_m ??
    assignment?.location_accuracy_m ??
    assignment?.accuracy_m ??
    lastFix?.accuracy ??
    null;
  const locationSource: LocationSource | string | null =
    locationInfo?.location_source ?? assignment?.location_source ?? null;

  const gpsLabel = sharing
    ? 'Sharing location'
    : gpsState === 'requesting'
      ? 'Requesting permission'
      : gpsState === 'denied'
        ? 'Permission denied'
        : gpsState === 'unsupported'
          ? 'GPS unavailable'
          : gpsState === 'error'
            ? 'GPS error'
            : 'Location sharing off';
  const gpsTone = sharing ? 'success' : gpsState === 'denied' || gpsState === 'error' ? 'warning' : 'neutral';

  const nextStatus = assignment ? NEXT_STATUS[assignment.status] : undefined;

  const mapMarkers: RouteMarker[] = [];
  if (assignment) {
    const ambulanceLat = lastFix?.lat ?? assignment.ambulance_lat;
    const ambulanceLon = lastFix?.lon ?? assignment.ambulance_lon;
    const ambulancePosition: unknown = [ambulanceLat, ambulanceLon];
    if (isValidLatLng(ambulancePosition)) {
      mapMarkers.push({
        position: ambulancePosition,
        label: `Ambulance ${assignment.reg_no}`,
        color: '#0e7490',
        glyph: 'A',
      });
    }
    const incidentPosition: unknown = [assignment.incident_lat, assignment.incident_lon];
    if (isValidLatLng(incidentPosition)) {
      mapMarkers.push({
        position: incidentPosition,
        label: `Incident #${assignment.incident_id} · ${assignment.incident_type}`,
        color: severityMeta(assignment.severity).markerColor,
        glyph: String(assignment.severity),
      });
    }
    const hospitalPosition: unknown = [assignment.hospital_lat, assignment.hospital_lon];
    if (isValidLatLng(hospitalPosition)) {
      mapMarkers.push({
        position: hospitalPosition,
        label: assignment.hospital_name,
        color: '#0e7490',
        glyph: 'H',
        square: true,
      });
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-brand">Crew workspace</p>
          <h2 className="text-2xl font-bold tracking-tight text-ink">Your assignment</h2>
          <p className="mt-1 text-sm text-muted">Status, route, and live location.</p>
        </div>
        <Link
          href="/crew/history"
          className="inline-flex min-h-[44px] items-center font-semibold text-brand hover:underline"
        >
          View history →
        </Link>
      </div>

      {actionError !== null && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-danger">
          {getErrorMessage(actionError)}
        </div>
      )}

      <Card description="Refreshes every 10 seconds" bodyClassName="p-4 sm:p-5">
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
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">Incident #{assignment.incident_id}</p>
                  <p className="mt-1 text-2xl font-bold text-ink">{assignment.incident_type}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <StatusBadge status={assignment.status} kind="assignment" />
                    <SeverityBadge severity={assignment.severity} />
                    {assignment.hospital_prepared_at && (
                      <Badge variant="success">Hospital prepared</Badge>
                    )}
                  </div>
                </div>
                <div className="rounded-xl bg-canvas px-4 py-3 text-right">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">Ambulance</p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-ink">{assignment.reg_no}</p>
                  <p className="mt-1 text-xs text-muted">{statusMeta(assignment.ambulance_status, 'ambulance').label}</p>
                </div>
              </div>

              <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="text-xs font-semibold uppercase text-muted">Scene coordinates</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums">
                    {formatCoordinate(assignment.incident_lat)}, {formatCoordinate(assignment.incident_lon)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase text-muted">Zone</dt>
                  <dd className="mt-1 text-sm">{assignment.zone}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase text-muted">Destination hospital</dt>
                  <dd className="mt-1 text-sm font-semibold">{assignment.hospital_name}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase text-muted">Dispatched</dt>
                  <dd className="mt-1 text-sm">{formatDateTime(assignment.dispatched_at)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase text-muted">Dispatch ETA</dt>
                  <dd className="mt-1 text-sm tabular-nums">
                    {formatSeconds(assignment.dispatch_eta_seconds)} · {formatDistance(assignment.road_distance_m)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase text-muted">Hospital ETA</dt>
                  <dd className="mt-1 text-sm tabular-nums">
                    {formatSeconds(assignment.hospital_eta_seconds)} · {formatDistance(assignment.hospital_road_distance_m)}
                  </dd>
                </div>
              </dl>

              {nextStatus ? (
                <div className="border-t border-slate-100 pt-4">
                  <Button
                    onClick={() => handleStatus(nextStatus.status)}
                    loading={busy === `status-${nextStatus.status}`}
                    className="min-h-[56px] w-full text-base"
                  >
                    {nextStatus.label}
                  </Button>
                </div>
              ) : (
                <p className="border-t border-slate-100 pt-4 text-sm text-muted">
                  No further crew status action is available for this assignment.
                </p>
              )}
            </div>
          )}
        </DataBoundary>
      </Card>

      <Card title="Location sharing" description="Broadcast your live position so dispatchers can route you.">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={gpsTone}>{gpsLabel}</Badge>
            {locationSource && <Badge variant="neutral">Source: {locationSource}</Badge>}
            <span className="text-sm text-muted">
              Accuracy {accuracy !== null ? `±${Math.round(accuracy)} m` : '—'}
            </span>
            <span className={pingAt && !pingFresh ? 'text-sm font-semibold text-warning' : 'text-sm text-muted'}>
              Last position {formatAge(pingAt, nowTick)}
            </span>
          </div>

          {pingAt && !pingFresh && (
            <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-warning">
              Your position is stale. Dispatch may not be able to select this ambulance until a fresh ping arrives.
            </p>
          )}

          {gpsError && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-danger">
              {gpsError}
            </p>
          )}

          <p className="text-xs text-muted">
            Live GPS requires HTTPS and your browser&apos;s permission. Sharing starts only when you tap the button
            and stops automatically when you go out of service or leave this page.
          </p>

          {sharing || gpsState === 'requesting' ? (
            <Button variant="danger" onClick={stopGps} className="min-h-[56px] w-full text-base">
              Stop GPS sharing
            </Button>
          ) : (
            <Button onClick={startGps} className="min-h-[56px] w-full text-base">
              Start GPS sharing
            </Button>
          )}

          <details className="rounded-lg border border-slate-200 bg-canvas p-3">
            <summary className="cursor-pointer text-sm font-semibold text-ink">
              Manual position fallback
            </summary>
            <form onSubmit={handleLocation} className="mt-4 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Latitude"
                  type="number"
                  inputMode="decimal"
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
                  inputMode="decimal"
                  step="any"
                  min={-180}
                  max={180}
                  value={lon}
                  onChange={(event) => setLon(event.target.value)}
                  required
                />
              </div>
              <Button type="submit" loading={busy === 'location'} className="min-h-[48px] w-full sm:w-auto">
                Send manual location
              </Button>
            </form>
          </details>
        </div>
      </Card>

      <Card
        title="Route and map"
        description="Live route to the current leg · refreshes every 10 seconds"
        actions={
          route ? (
            <div className="flex flex-wrap items-center gap-2">
              <RankSourceBadge source={route.rank_source} degraded={route.degraded} />
              <DegradedBadge degraded={route.degraded} />
            </div>
          ) : null
        }
      >
        {assignment ? (
          <div className="space-y-4">
            <RouteMap
              route={route?.route ?? null}
              markers={mapMarkers}
              height={340}
              emptyTitle="No route line"
              emptyDescription="Markers are shown; a road polyline will appear when routing is available."
            />

            {routeQuery.error ? (
              <ErrorState
                error={routeQuery.error}
                onRetry={() => void routeQuery.mutate()}
                title="Route unavailable"
              />
            ) : route ? (
              <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg bg-canvas p-3">
                  <dt className="text-xs font-semibold uppercase text-muted">Target</dt>
                  <dd className="mt-1 text-sm font-semibold capitalize">
                    {route.target === 'hospital' ? 'Hospital' : 'Incident scene'}
                  </dd>
                </div>
                <div className="rounded-lg bg-canvas p-3">
                  <dt className="text-xs font-semibold uppercase text-muted">ETA</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums">{formatSeconds(route.eta_seconds)}</dd>
                </div>
                <div className="rounded-lg bg-canvas p-3">
                  <dt className="text-xs font-semibold uppercase text-muted">Road distance</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums">{formatDistance(route.road_distance_m)}</dd>
                </div>
                <div className="rounded-lg bg-canvas p-3">
                  <dt className="text-xs font-semibold uppercase text-muted">Route as of</dt>
                  <dd className="mt-1 text-sm">{formatDateTime(route.as_of)}</dd>
                </div>
              </dl>
            ) : (
              !routeQuery.isLoading && (
                <p className="rounded-lg bg-canvas p-3 text-sm text-muted">
                  No active route for this leg. A route appears while travelling to the scene or hospital.
                </p>
              )
            )}
          </div>
        ) : (
          <p className="text-sm text-muted">A route appears when you have an active assignment.</p>
        )}
      </Card>

      <Card title="Availability" description="Available or out of service when you have no active job.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Button
            variant="secondary"
            onClick={() => void handleAvailability('available')}
            loading={busy === 'availability-available'}
            disabled={Boolean(assignment)}
            className="min-h-[56px] w-full text-base"
          >
            Mark available
          </Button>
          <Button
            variant="secondary"
            onClick={() => void handleAvailability('out_of_service')}
            loading={busy === 'availability-out_of_service'}
            disabled={Boolean(assignment)}
            className="min-h-[56px] w-full text-base"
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
  );
}
