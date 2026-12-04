'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { apiPut } from '@/lib/api';
import { getErrorMessage } from '@/lib/errorMessages';
import type { HospitalDepartment } from '@/types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { Input } from '@/components/ui/Input';
import { Table, type Column } from '@/components/ui/Table';
import { useToast } from '@/components/ui/Toast';

interface BedEdit {
  total_beds: string;
  available_beds: string;
}

export default function HospitalPage() {
  const toast = useToast();
  const { data, error, isLoading, mutate } = useSWR<HospitalDepartment[]>('/api/hospital/departments', {
    refreshInterval: 20000,
  });
  const [edits, setEdits] = useState<Record<number, BedEdit>>({});
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState<number | null>(null);

  useEffect(() => {
    if (!data) return;
    setEdits(
      Object.fromEntries(
        data.map((row) => [
          row.dept_id,
          { total_beds: String(row.total_beds), available_beds: String(row.available_beds) },
        ]),
      ),
    );
  }, [data]);

  function update(deptId: number, field: keyof BedEdit, value: string) {
    setEdits((current) => ({
      ...current,
      [deptId]: { ...(current[deptId] ?? { total_beds: '0', available_beds: '0' }), [field]: value },
    }));
    setRowErrors((current) => ({ ...current, [deptId]: '' }));
  }

  async function save(row: HospitalDepartment) {
    const edit = edits[row.dept_id];
    if (!edit) return;
    const total = Number(edit.total_beds);
    const available = Number(edit.available_beds);
    if (!Number.isInteger(total) || !Number.isInteger(available) || total < 0 || available < 0) {
      setRowErrors((current) => ({ ...current, [row.dept_id]: 'Enter whole numbers of zero or more.' }));
      return;
    }
    if (available > total) {
      setRowErrors((current) => ({
        ...current,
        [row.dept_id]: 'Available beds cannot exceed total beds.',
      }));
      return;
    }
    setSaving(row.dept_id);
    setRowErrors((current) => ({ ...current, [row.dept_id]: '' }));
    try {
      await apiPut(`/api/hospital/departments/${row.dept_id}/beds`, {
        total_beds: total,
        available_beds: available,
      });
      toast.success('Bed counts saved', `${row.name} now has ${available} free beds.`);
      await mutate();
    } catch (error) {
      setRowErrors((current) => ({ ...current, [row.dept_id]: getErrorMessage(error) }));
    } finally {
      setSaving(null);
    }
  }

  const columns: Column<HospitalDepartment>[] = [
    { key: 'name', header: 'Department', render: (row) => <span className="font-semibold">{row.name}</span> },
    {
      key: 'total',
      header: 'Total beds',
      render: (row) => (
        <Input
          label="Total"
          type="number"
          min={0}
          step={1}
          value={edits[row.dept_id]?.total_beds ?? ''}
          onChange={(event) => update(row.dept_id, 'total_beds', event.target.value)}
          className="w-28"
        />
      ),
    },
    {
      key: 'available',
      header: 'Available beds',
      render: (row) => (
        <Input
          label="Available"
          type="number"
          min={0}
          step={1}
          value={edits[row.dept_id]?.available_beds ?? ''}
          onChange={(event) => update(row.dept_id, 'available_beds', event.target.value)}
          className="w-32"
          error={rowErrors[row.dept_id]}
        />
      ),
    },
    {
      key: 'occupied',
      header: 'Occupied',
      render: (row) => <span className="tabular-nums">{row.occupied_beds ?? row.total_beds - row.available_beds}</span>,
    },
    {
      key: 'save',
      header: 'Action',
      render: (row) => (
        <Button size="sm" onClick={() => void save(row)} loading={saving === row.dept_id}>
          Save
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-brand">Hospital workspace</p>
          <h2 className="text-2xl font-bold tracking-tight text-ink">Bed availability</h2>
          <p className="mt-1 text-sm text-muted">Keep availability current for incoming patients.</p>
        </div>
        <Link href="/hospital/incoming" className="inline-flex min-h-[44px] items-center font-semibold text-brand hover:underline">
          Incoming ambulances →
        </Link>
      </div>
      <Card title="Bed capacity" description="Changes are audited by the API.">
        <DataBoundary
          isLoading={isLoading}
          error={error}
          empty={data?.length === 0}
          emptyTitle="No departments configured"
          emptyDescription="Ask an administrator to add your hospital's departments and bed counts."
          onRetry={() => void mutate()}
        >
          <Table rows={data ?? []} columns={columns} rowKey={(row) => row.dept_id} caption="Department bed counts" />
        </DataBoundary>
      </Card>
    </div>
  );
}
