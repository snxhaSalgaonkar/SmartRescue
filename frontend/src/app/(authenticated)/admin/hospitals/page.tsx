'use client';

import { useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { apiPatch, apiPost, apiPut } from '@/lib/api';
import { formatCoordinate } from '@/lib/format';
import { getErrorMessage } from '@/lib/errorMessages';
import type { AdminHospital, AdminHospitalDepartment, Department } from '@/types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Table, type Column } from '@/components/ui/Table';
import { useToast } from '@/components/ui/Toast';

interface HospitalForm {
  name: string;
  lon: string;
  lat: string;
  is_active: boolean;
}

const EMPTY_FORM: HospitalForm = { name: '', lon: '', lat: '', is_active: true };

export default function AdminHospitalsPage() {
  const toast = useToast();
  const hospitalsQuery = useSWR<AdminHospital[]>('/api/admin/hospitals');
  const departmentsQuery = useSWR<Department[]>('/api/reference/departments');
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<AdminHospital | null>(null);
  const [form, setForm] = useState<HospitalForm>(EMPTY_FORM);
  const [deptRows, setDeptRows] = useState<Record<number, { total: string; available: string }>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const hospitalDeptsKey = editing ? `/api/admin/hospitals/${editing.hospital_id}/departments` : null;
  const hospitalDeptsQuery = useSWR<AdminHospitalDepartment[]>(hospitalDeptsKey);

  function openCreate() {
    setError(null);
    setForm(EMPTY_FORM);
    setEditing(null);
    setCreateOpen(true);
  }

  function openEdit(row: AdminHospital) {
    setError(null);
    setCreateOpen(false);
    setEditing(row);
    setForm({ name: row.name, lon: String(row.lon), lat: String(row.lat), is_active: row.is_active });
  }

  async function saveHospital(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        await apiPatch(`/api/admin/hospitals/${editing.hospital_id}`, {
          name: form.name,
          is_active: form.is_active,
        });
        toast.success('Hospital updated', form.is_active ? 'Hospital is active.' : 'Hospital was deactivated.');
      } else {
        await apiPost('/api/admin/hospitals', {
          name: form.name,
          lon: Number(form.lon),
          lat: Number(form.lat),
          is_active: form.is_active,
        });
        toast.success('Hospital created', `${form.name} was added.`);
      }
      setCreateOpen(false);
      setEditing(null);
      await hospitalsQuery.mutate();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  function deptValue(deptId: number, field: 'total' | 'available', fallback: number): string {
    return deptRows[deptId]?.[field] ?? String(fallback);
  }

  async function saveDept(dept: Department) {
    if (!editing) return;
    setError(null);
    const total = Number(deptValue(dept.dept_id, 'total', 0));
    const available = Number(deptValue(dept.dept_id, 'available', 0));
    if (!Number.isInteger(total) || !Number.isInteger(available) || available < 0 || available > total) {
      setError(new Error('Enter valid bed counts: available beds cannot exceed total beds.'));
      return;
    }
    setBusy(true);
    try {
      await apiPut(`/api/admin/hospitals/${editing.hospital_id}/departments`, {
        dept_id: dept.dept_id,
        total_beds: total,
        available_beds: available,
      });
      toast.success('Department capacity saved', dept.name);
      await hospitalDeptsQuery.mutate();
      await hospitalsQuery.mutate();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<AdminHospital>[] = [
    { key: 'name', header: 'Hospital', render: (row) => <span className="font-semibold">{row.name}</span> },
    { key: 'coords', header: 'Location', render: (row) => `${formatCoordinate(row.lat)}, ${formatCoordinate(row.lon)}` },
    { key: 'beds', header: 'Beds', render: (row) => `${row.available_beds} / ${row.total_beds} free` },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <StatusBadge status={row.is_active ? 'active' : 'inactive'} kind="user" />,
    },
    { key: 'action', header: 'Action', render: (row) => <Button size="sm" variant="secondary" onClick={() => openEdit(row)}>Edit</Button> },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-ink">Hospitals</h2>
          <p className="mt-1 text-sm text-muted">Manage facilities and their department bed capacity.</p>
        </div>
        <Button onClick={openCreate}>Add hospital</Button>
      </div>

      {error !== null && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-danger">
          {getErrorMessage(error)}
        </div>
      )}

      <Card title="Partner hospitals">
        <DataBoundary
          isLoading={hospitalsQuery.isLoading}
          error={hospitalsQuery.error}
          empty={hospitalsQuery.data?.length === 0}
          emptyTitle="No hospitals"
          emptyDescription="Add a hospital so dispatch can recommend it."
          onRetry={() => void hospitalsQuery.mutate()}
        >
          <Table rows={hospitalsQuery.data ?? []} columns={columns} rowKey={(row) => row.hospital_id} caption="Hospitals" />
        </DataBoundary>
      </Card>

      <Modal open={createOpen || editing !== null} title={editing ? `Edit ${editing.name}` : 'Add hospital'} onClose={() => { setCreateOpen(false); setEditing(null); }}>
        <form onSubmit={(event) => void saveHospital(event)} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
            {!editing && (
              <>
                <Input label="Longitude" type="number" step="any" value={form.lon} onChange={(event) => setForm({ ...form, lon: event.target.value })} required />
                <Input label="Latitude" type="number" step="any" value={form.lat} onChange={(event) => setForm({ ...form, lat: event.target.value })} required />
              </>
            )}
          </div>
          <label className="flex min-h-[44px] items-center gap-3 rounded-lg bg-canvas px-3 text-sm">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(event) => setForm({ ...form, is_active: event.target.checked })}
              className="h-5 w-5 accent-brand"
            />
            Hospital active (uncheck to deactivate)
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => { setCreateOpen(false); setEditing(null); }}>Cancel</Button>
            <Button type="submit" loading={busy}>Save hospital</Button>
          </div>
        </form>

        {editing && (
          <div className="mt-6 border-t border-slate-100 pt-4">
            <h3 className="text-sm font-semibold text-ink">Department capacity</h3>
            <p className="mt-1 text-xs text-muted">Save a bed count for each department you want to offer dispatch.</p>
            <DataBoundary
              isLoading={hospitalDeptsQuery.isLoading || departmentsQuery.isLoading}
              error={hospitalDeptsQuery.error ?? departmentsQuery.error}
              empty={departmentsQuery.data?.length === 0}
              emptyTitle="No departments"
              emptyDescription="Ask an administrator to create reference departments."
              onRetry={() => void Promise.all([hospitalDeptsQuery.mutate(), departmentsQuery.mutate()])}
            >
              <div className="mt-3 max-h-72 space-y-3 overflow-y-auto pr-1">
                {(departmentsQuery.data ?? []).map((dept) => {
                  const current = hospitalDeptsQuery.data?.find((row) => row.dept_id === dept.dept_id);
                  return (
                    <div key={dept.dept_id} className="grid grid-cols-[1fr_5rem_5rem_auto] items-end gap-2">
                      <p className="pb-2 text-sm font-medium">{dept.name}</p>
                      <Input
                        label="Total"
                        type="number"
                        min={0}
                        value={deptValue(dept.dept_id, 'total', current?.total_beds ?? 0)}
                        onChange={(event) => setDeptRows({ ...deptRows, [dept.dept_id]: { total: event.target.value, available: deptValue(dept.dept_id, 'available', current?.available_beds ?? 0) } })}
                      />
                      <Input
                        label="Free"
                        type="number"
                        min={0}
                        value={deptValue(dept.dept_id, 'available', current?.available_beds ?? 0)}
                        onChange={(event) => setDeptRows({ ...deptRows, [dept.dept_id]: { total: deptValue(dept.dept_id, 'total', current?.total_beds ?? 0), available: event.target.value } })}
                      />
                      <Button size="sm" variant="secondary" loading={busy} onClick={() => void saveDept(dept)}>Save</Button>
                    </div>
                  );
                })}
              </div>
            </DataBoundary>
          </div>
        )}
      </Modal>
    </div>
  );
}
