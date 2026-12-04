'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import useSWR from 'swr';
import { useSWRConfig } from 'swr';
import { apiPost } from '@/lib/api';
import { getErrorMessage } from '@/lib/errorMessages';
import { severityMeta } from '@/lib/statusLabels';
import type { IncidentType, Zone } from '@/types';
import { LocationPicker, type Coordinates } from '@/components/map/LocationPicker';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { Select } from '@/components/ui/Input';
import { useToast } from '@/components/ui/Toast';
import { Skeleton } from '@/components/ui/Skeleton';

export default function NewIncidentPage() {
  const router = useRouter();
  const toast = useToast();
  const { mutate: mutateGlobal } = useSWRConfig();
  const typesQuery = useSWR<IncidentType[]>('/api/reference/incident-types');
  const zonesQuery = useSWR<Zone[]>('/api/reference/zones');

  const [typeId, setTypeId] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [severity, setSeverity] = useState('3');
  const [coordinates, setCoordinates] = useState<Coordinates>({ lat: null, lon: null });
  const [error, setError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit() {
    if (!typeId) {
      setError(new Error('Choose an incident type.'));
      return;
    }
    if (coordinates.lat === null || coordinates.lon === null) {
      setError(new Error('Place the incident on the map or enter coordinates.'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await apiPost<{ incident_id: number }>('/api/incidents', {
        lon: coordinates.lon,
        lat: coordinates.lat,
        incident_type_id: Number(typeId),
        severity: Number(severity),
        zone_id: zoneId ? Number(zoneId) : null,
      });
      toast.success('Incident registered', `Incident #${result.incident_id} is ready for dispatch.`);
      void mutateGlobal('/api/incidents?status=active');
      router.push(`/dispatcher/incidents/${result.incident_id}`);
    } catch (cause) {
      setError(cause);
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit();
  }

  const formError = error ? getErrorMessage(error) : null;

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-brand">Dispatch center</p>
          <h2 className="text-2xl font-bold tracking-tight text-ink">New incident</h2>
          <p className="mt-1 text-sm text-muted">Add a location and essential details to begin dispatch.</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        <Card title="Incident details">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Incident type</p>
              <DataBoundary
                isLoading={typesQuery.isLoading}
                error={typesQuery.error}
                empty={typesQuery.data?.length === 0}
                emptyTitle="No incident types"
                emptyDescription="Ask an administrator to add incident types first."
                onRetry={() => void typesQuery.mutate()}
                skeleton={<Skeleton className="h-11 w-full" />}
              >
                <Select
                  label="Type"
                  value={typeId}
                  onChange={(event) => setTypeId(event.target.value)}
                  error={formError && !typeId ? 'Choose an incident type.' : undefined}
                >
                  <option value="">Select a type…</option>
                  {(typesQuery.data ?? []).map((type) => (
                    <option key={type.incident_type_id} value={type.incident_type_id}>
                      {type.name}
                    </option>
                  ))}
                </Select>
              </DataBoundary>
            </div>

            <Select
              label="Severity"
              value={severity}
              onChange={(event) => setSeverity(event.target.value)}
              helper="Severity drives ambulance and hospital matching."
            >
              {[1, 2, 3, 4, 5].map((value) => (
                <option key={value} value={value}>
                  {severityMeta(value).label}
                </option>
              ))}
            </Select>

            <div className="sm:col-span-2">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Zone (optional)</p>
              <DataBoundary
                isLoading={zonesQuery.isLoading}
                error={zonesQuery.error}
                empty={false}
                onRetry={() => void zonesQuery.mutate()}
                skeleton={<Skeleton className="h-11 w-full" />}
              >
                <Select
                  label="Reporting zone"
                  value={zoneId}
                  onChange={(event) => setZoneId(event.target.value)}
                  helper="Leave blank to let the system derive the zone from the location."
                >
                  <option value="">Auto-detect from location</option>
                  {(zonesQuery.data ?? []).map((zone) => (
                    <option key={zone.zone_id} value={zone.zone_id}>
                      {zone.name}
                    </option>
                  ))}
                </Select>
              </DataBoundary>
            </div>
          </div>
        </Card>

        <Card title="Incident location" description="Click the map or enter latitude and longitude manually.">
          <LocationPicker value={coordinates} onChange={setCoordinates} />
        </Card>

        {formError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-danger">
            {formError}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => router.back()}>
            Cancel
          </Button>
          <Button type="submit" loading={submitting} disabled={!coordinates.lat || !coordinates.lon}>
            Register incident
          </Button>
        </div>
      </form>
    </div>
  );
}
