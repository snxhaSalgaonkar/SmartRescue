'use client';

import { useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { apiPatch, apiPost } from '@/lib/api';
import { formatCoordinate, formatDateTime } from '@/lib/format';
import { getErrorMessage } from '@/lib/errorMessages';
import type { AdminAmbulance, AmbulanceType, Zone } from '@/types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { Input, Select } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Table, type Column } from '@/components/ui/Table';
import { useToast } from '@/components/ui/Toast';

interface AmbulanceForm {
  reg_no: string;
  ambulance_type_id: string;
  home_zone_id: string;
  status: 'available' | 'out_of_service';
  lon: string;
  lat: string;
}

const EMPTY_FORM: AmbulanceForm = {
  reg_no: '', ambulance_type_id: '', home_zone_id: '', status: 'out_of_service', lon: '', lat: '',
};

export default function AdminAmbulancesPage() {
  const toast = useToast();
  const ambulancesQuery = useSWR<AdminAmbulance[]>('/api/admin/ambulances');
  const typesQuery = useSWR<AmbulanceType[]>('/api/reference/ambulance-types');
  const zonesQuery = useSWR<Zone[]>('/api/reference/zones');
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<AdminAmbulance | null>(null);
  const [form, setForm] = useState<AmbulanceForm>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function openCreate() {
    setError(null);
    setForm(EMPTY_FORM);
    setEditing(null);
    setCreateOpen(true);
  }

  function openEdit(row: AdminAmbulance) {
    setError(null);
    setEditing(row);
    setCreateOpen(false);
    setForm({
      reg_no: row.reg_no,
      ambulance_type_id: '',
      home_zone_id: String(row.home_zone_id),
      status: row.status === 'available' ? 'available' : 'out_of_service',
      lon: row.lon === null ? '' : String(row.lon),
      lat: row.lat === null ? '' : String(row.lat),
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        const body: Record<string, unknown> = {
          reg_no: form.reg_no,
          home_zone_id: Number(form.home_zone_id),
          status: form.status,
        };
        if (form.ambulance_type_id) body.ambulance_type_id = Number(form.ambulance_type_id);
        await apiPatch(`/api/admin/ambulances/${editing.ambulance_id}`, body);
        toast.success('Ambulance updated', `${form.reg_no} was saved.`);
      } else {
        const hasPosition = form.lon.trim() !== '' && form.lat.trim() !== '';
        await apiPost('/api/admin/ambulances', {
          reg_no: form.reg_no,
          ambulance_type_id: Number(form.ambulance_type_id),
          home_zone_id: Number(form.home_zone_id),
          status: form.status,
          lon: hasPosition ? Number(form.lon) : null,
          lat: hasPosition ? Number(form.lat) : null,
        });
        toast.success('Ambulance created', `${form.reg_no} was added to the fleet.`);
      }
      setCreateOpen(false);
      setEditing(null);
      await ambulancesQuery.mutate();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<AdminAmbulance>[] = [
    { key: 'reg', header: 'Registration', render: (row) => <span className="font-semibold">{row.reg_no}</span> },
    { key: 'type', header: 'Type', render: (row) => `${row.ambulance_type} (L${row.level})` },
    { key: 'zone', header: 'Home zone', render: (row) => row.home_zone },
    { key: 'crew', header: 'Crew', render: (row) => row.crew_name ?? 'Unassigned' },
    { key: 'position', header: 'Position', render: (row) => `${formatCoordinate(row.lat)}, ${formatCoordinate(row.lon)}` },
    { key: 'ping', header: 'Last ping', render: (row) => formatDateTime(row.last_ping_at) },
    { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} kind="ambulance" /> },
    { key: 'action', header: 'Action', render: (row) => <Button size="sm" variant="secondary" onClick={() => openEdit(row)}>Edit</Button> },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-ink">Ambulances</h2>
          <p className="mt-1 text-sm text-muted">Manage fleet registrations, types, home zones and status.</p>
        </div>
        <Button onClick={openCreate}>Add ambulance</Button>
      </div>

      {error !== null && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-danger">
          {getErrorMessage(error)}
        </div>
      )}

      <Card title="Fleet">
        <DataBoundary
          isLoading={ambulancesQuery.isLoading}
          error={ambulancesQuery.error}
          empty={ambulancesQuery.data?.length === 0}
          emptyTitle="No ambulances"
          emptyDescription="Add an ambulance to make it available for dispatch."
          onRetry={() => void ambulancesQuery.mutate()}
        >
          <Table rows={ambulancesQuery.data ?? []} columns={columns} rowKey={(row) => row.ambulance_id} caption="Ambulances" />
        </DataBoundary>
      </Card>

      <Modal open={createOpen || editing !== null} title={editing ? `Edit ${editing.reg_no}` : 'Add ambulance'} onClose={() => { setCreateOpen(false); setEditing(null); }}>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Registration" value={form.reg_no} onChange={(event) => setForm({ ...form, reg_no: event.target.value })} required />
            <Select
              label="Ambulance type"
              value={form.ambulance_type_id}
              onChange={(event) => setForm({ ...form, ambulance_type_id: event.target.value })}
              required={!editing}
              disabled={Boolean(editing)}
              helper={editing ? `Current: ${editing?.ambulance_type}` : undefined}
            >
              <option value="">Select type…</option>
              {(typesQuery.data ?? []).map((type) => (
                <option key={type.ambulance_type_id} value={type.ambulance_type_id}>{type.name}</option>
              ))}
            </Select>
            <Select label="Home zone" value={form.home_zone_id} onChange={(event) => setForm({ ...form, home_zone_id: event.target.value })} required>
              <option value="">Select zone…</option>
              {(zonesQuery.data ?? []).map((zone) => <option key={zone.zone_id} value={zone.zone_id}>{zone.name}</option>)}
            </Select>
            <Select label="Status" value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as AmbulanceForm['status'] })}>
              <option value="out_of_service">Out of service</option>
              <option value="available">Available</option>
            </Select>
            {!editing && (
              <>
                <Input label="Longitude (optional)" type="number" step="any" value={form.lon} onChange={(event) => setForm({ ...form, lon: event.target.value })} />
                <Input label="Latitude (optional)" type="number" step="any" value={form.lat} onChange={(event) => setForm({ ...form, lat: event.target.value })} helper="Required when status is Available." />
              </>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => { setCreateOpen(false); setEditing(null); }}>Cancel</Button>
            <Button type="submit" loading={busy}>Save</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
