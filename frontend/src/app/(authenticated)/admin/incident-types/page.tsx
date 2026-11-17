'use client';

import { useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { apiPatch, apiPost } from '@/lib/api';
import { getErrorMessage } from '@/lib/errorMessages';
import type { AmbulanceType, Department, IncidentType } from '@/types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { Input, Select } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Table, type Column } from '@/components/ui/Table';
import { useToast } from '@/components/ui/Toast';

interface TypeForm {
  name: string;
  required_dept_id: string;
  min_ambulance_type_id: string;
}

const EMPTY_FORM: TypeForm = { name: '', required_dept_id: '', min_ambulance_type_id: '' };

export default function AdminIncidentTypesPage() {
  const toast = useToast();
  const typesQuery = useSWR<IncidentType[]>('/api/admin/incident-types');
  const departmentsQuery = useSWR<Department[]>('/api/reference/departments');
  const ambulanceTypesQuery = useSWR<AmbulanceType[]>('/api/reference/ambulance-types');
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<IncidentType | null>(null);
  const [form, setForm] = useState<TypeForm>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function openCreate() {
    setError(null);
    setForm(EMPTY_FORM);
    setEditing(null);
    setCreateOpen(true);
  }

  function openEdit(row: IncidentType) {
    setError(null);
    setCreateOpen(false);
    setEditing(row);
    setForm({
      name: row.name,
      required_dept_id: String(row.required_dept_id),
      min_ambulance_type_id: String(row.min_ambulance_type_id),
    });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const body = {
      name: form.name,
      required_dept_id: Number(form.required_dept_id),
      min_ambulance_type_id: Number(form.min_ambulance_type_id),
    };
    try {
      if (editing) {
        await apiPatch(`/api/admin/incident-types/${editing.incident_type_id}`, body);
        toast.success('Incident type updated', form.name);
      } else {
        await apiPost('/api/admin/incident-types', body);
        toast.success('Incident type created', form.name);
      }
      setCreateOpen(false);
      setEditing(null);
      await typesQuery.mutate();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<IncidentType>[] = [
    { key: 'name', header: 'Type', render: (row) => <span className="font-semibold">{row.name}</span> },
    { key: 'dept', header: 'Required department', render: (row) => row.required_dept_name ?? `Department #${row.required_dept_id}` },
    {
      key: 'ambulance',
      header: 'Minimum ambulance',
      render: (row) => row.min_ambulance_type ?? `Type #${row.min_ambulance_type_id}`,
    },
    { key: 'level', header: 'Min level', render: (row) => row.min_level ?? '—' },
    { key: 'action', header: 'Action', render: (row) => <Button size="sm" variant="secondary" onClick={() => openEdit(row)}>Edit</Button> },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-ink">Incident types</h2>
          <p className="mt-1 text-sm text-muted">Define required departments and minimum ambulance capability.</p>
        </div>
        <Button onClick={openCreate}>Add incident type</Button>
      </div>

      {error !== null && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-danger">
          {getErrorMessage(error)}
        </div>
      )}

      <Card title="Configured types">
        <DataBoundary
          isLoading={typesQuery.isLoading}
          error={typesQuery.error}
          empty={typesQuery.data?.length === 0}
          emptyTitle="No incident types"
          emptyDescription="Add a type before registering incidents."
          onRetry={() => void typesQuery.mutate()}
        >
          <Table rows={typesQuery.data ?? []} columns={columns} rowKey={(row) => row.incident_type_id} caption="Incident types" />
        </DataBoundary>
      </Card>

      <Modal open={createOpen || editing !== null} title={editing ? `Edit ${editing.name}` : 'Add incident type'} onClose={() => { setCreateOpen(false); setEditing(null); }}>
        <form onSubmit={(event) => void save(event)} className="space-y-4">
          <Input label="Name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
          <Select label="Required department" value={form.required_dept_id} onChange={(event) => setForm({ ...form, required_dept_id: event.target.value })} required>
            <option value="">Select department…</option>
            {(departmentsQuery.data ?? []).map((row) => <option key={row.dept_id} value={row.dept_id}>{row.name}</option>)}
          </Select>
          <Select label="Minimum ambulance type" value={form.min_ambulance_type_id} onChange={(event) => setForm({ ...form, min_ambulance_type_id: event.target.value })} required>
            <option value="">Select type…</option>
            {(ambulanceTypesQuery.data ?? []).map((row) => (
              <option key={row.ambulance_type_id} value={row.ambulance_type_id}>{row.name} (level {row.level})</option>
            ))}
          </Select>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => { setCreateOpen(false); setEditing(null); }}>Cancel</Button>
            <Button type="submit" loading={busy}>Save</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
