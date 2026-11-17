'use client';

import { useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { apiPatch, apiPost } from '@/lib/api';
import { getErrorMessage } from '@/lib/errorMessages';
import { ALL_ROLES, ROLE_LABEL } from '@/lib/roles';
import type { AdminAmbulance, AdminHospital, AdminUser, Role } from '@/types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { Input, Select } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Table, type Column } from '@/components/ui/Table';
import { useToast } from '@/components/ui/Toast';

interface CreateForm {
  name: string;
  email: string;
  phone: string;
  password: string;
  role: Role | '';
  hospital_id: string;
  ambulance_id: string;
}

interface EditForm {
  name: string;
  phone: string;
  is_active: boolean;
  password: string;
  hospital_id: string;
  ambulance_id: string;
}

const EMPTY_CREATE: CreateForm = {
  name: '', email: '', phone: '', password: '', role: '', hospital_id: '', ambulance_id: '',
};

export default function AdminUsersPage() {
  const toast = useToast();
  const usersQuery = useSWR<AdminUser[]>('/api/admin/users');
  const hospitalsQuery = useSWR<AdminHospital[]>('/api/admin/hospitals');
  const ambulancesQuery = useSWR<AdminAmbulance[]>('/api/admin/ambulances');
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [createForm, setCreateForm] = useState<CreateForm>(EMPTY_CREATE);
  const [editForm, setEditForm] = useState<EditForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function openEdit(user: AdminUser) {
    setError(null);
    setEditing(user);
    setEditForm({
      name: user.name,
      phone: user.phone ?? '',
      is_active: user.is_active,
      password: '',
      hospital_id: user.hospital_id ? String(user.hospital_id) : '',
      ambulance_id: user.ambulance_id ? String(user.ambulance_id) : '',
    });
  }

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiPost('/api/admin/users', {
        name: createForm.name,
        email: createForm.email,
        phone: createForm.phone || null,
        password: createForm.password,
        role: createForm.role,
        hospital_id: createForm.role === 'hospital_staff' && createForm.hospital_id ? Number(createForm.hospital_id) : null,
        ambulance_id: createForm.role === 'crew' && createForm.ambulance_id ? Number(createForm.ambulance_id) : null,
      });
      toast.success('User created', `${createForm.name} can now sign in.`);
      setCreateOpen(false);
      setCreateForm(EMPTY_CREATE);
      await usersQuery.mutate();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || !editForm) return;
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = {
      name: editForm.name,
      phone: editForm.phone || null,
      is_active: editForm.is_active,
    };
    if (editForm.password) body.password = editForm.password;
    if (editing.role === 'hospital_staff') body.hospital_id = editForm.hospital_id ? Number(editForm.hospital_id) : null;
    if (editing.role === 'crew') body.ambulance_id = editForm.ambulance_id ? Number(editForm.ambulance_id) : null;
    try {
      await apiPatch(`/api/admin/users/${editing.user_id}`, body);
      toast.success('User updated', editForm.is_active ? 'The account is active.' : 'The account was deactivated.');
      setEditing(null);
      setEditForm(null);
      await usersQuery.mutate();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<AdminUser>[] = [
    { key: 'name', header: 'Name', render: (row) => <span className="font-semibold">{row.name}</span> },
    { key: 'email', header: 'Email', render: (row) => row.email },
    { key: 'role', header: 'Role', render: (row) => ROLE_LABEL[row.role] },
    {
      key: 'link',
      header: 'Linked to',
      render: (row) => row.hospital_name ?? row.ambulance_reg ?? '—',
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <StatusBadge status={row.is_active ? 'active' : 'inactive'} kind="user" />,
    },
    {
      key: 'action',
      header: 'Action',
      render: (row) => (
        <Button size="sm" variant="secondary" onClick={() => openEdit(row)}>Edit</Button>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-ink">Users</h2>
          <p className="mt-1 text-sm text-muted">Create accounts and edit or deactivate existing users.</p>
        </div>
        <Button onClick={() => { setError(null); setCreateOpen(true); }}>Create user</Button>
      </div>

      {error !== null && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-danger">
          {getErrorMessage(error)}
        </div>
      )}

      <Card title="All users">
        <DataBoundary
          isLoading={usersQuery.isLoading}
          error={usersQuery.error}
          empty={usersQuery.data?.length === 0}
          emptyTitle="No users"
          emptyDescription="Create the first account for your team."
          onRetry={() => void usersQuery.mutate()}
        >
          <Table rows={usersQuery.data ?? []} columns={columns} rowKey={(row) => row.user_id} caption="Users" />
        </DataBoundary>
      </Card>

      <Modal open={createOpen} title="Create user" onClose={() => setCreateOpen(false)}>
        <form onSubmit={(event) => void createUser(event)} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Name" value={createForm.name} onChange={(event) => setCreateForm({ ...createForm, name: event.target.value })} required />
            <Input label="Email" type="email" value={createForm.email} onChange={(event) => setCreateForm({ ...createForm, email: event.target.value })} required />
            <Input label="Phone" value={createForm.phone} onChange={(event) => setCreateForm({ ...createForm, phone: event.target.value })} />
            <Input label="Password" type="password" minLength={8} value={createForm.password} onChange={(event) => setCreateForm({ ...createForm, password: event.target.value })} required />
            <Select label="Role" value={createForm.role} onChange={(event) => setCreateForm({ ...createForm, role: event.target.value as Role | '' })} required>
              <option value="">Select role…</option>
              {ALL_ROLES.map((role) => <option key={role} value={role}>{ROLE_LABEL[role]}</option>)}
            </Select>
            {createForm.role === 'hospital_staff' && (
              <Select label="Hospital" value={createForm.hospital_id} onChange={(event) => setCreateForm({ ...createForm, hospital_id: event.target.value })} required>
                <option value="">Select hospital…</option>
                {(hospitalsQuery.data ?? []).map((row) => <option key={row.hospital_id} value={row.hospital_id}>{row.name}</option>)}
              </Select>
            )}
            {createForm.role === 'crew' && (
              <Select label="Ambulance" value={createForm.ambulance_id} onChange={(event) => setCreateForm({ ...createForm, ambulance_id: event.target.value })} required>
                <option value="">Select ambulance…</option>
                {(ambulancesQuery.data ?? []).map((row) => <option key={row.ambulance_id} value={row.ambulance_id}>{row.reg_no}</option>)}
              </Select>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" loading={busy}>Create</Button>
          </div>
        </form>
      </Modal>

      <Modal open={editing !== null} title={`Edit ${editing?.name ?? 'user'}`} onClose={() => setEditing(null)}>
        {editForm && (
          <form onSubmit={(event) => void saveEdit(event)} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Name" value={editForm.name} onChange={(event) => setEditForm({ ...editForm, name: event.target.value })} required />
              <Input label="Phone" value={editForm.phone} onChange={(event) => setEditForm({ ...editForm, phone: event.target.value })} />
              <Input label="New password (optional)" type="password" minLength={8} value={editForm.password} onChange={(event) => setEditForm({ ...editForm, password: event.target.value })} />
              {editing?.role === 'hospital_staff' && (
                <Select label="Hospital" value={editForm.hospital_id} onChange={(event) => setEditForm({ ...editForm, hospital_id: event.target.value })}>
                  <option value="">Select hospital…</option>
                  {(hospitalsQuery.data ?? []).map((row) => <option key={row.hospital_id} value={row.hospital_id}>{row.name}</option>)}
                </Select>
              )}
              {editing?.role === 'crew' && (
                <Select label="Ambulance" value={editForm.ambulance_id} onChange={(event) => setEditForm({ ...editForm, ambulance_id: event.target.value })}>
                  <option value="">Select ambulance…</option>
                  {(ambulancesQuery.data ?? []).map((row) => <option key={row.ambulance_id} value={row.ambulance_id}>{row.reg_no}</option>)}
                </Select>
              )}
            </div>
            <label className="flex min-h-[44px] items-center gap-3 rounded-lg bg-canvas px-3 text-sm">
              <input
                type="checkbox"
                checked={editForm.is_active}
                onChange={(event) => setEditForm({ ...editForm, is_active: event.target.checked })}
                className="h-5 w-5 accent-brand"
              />
              Account active (uncheck to deactivate)
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" loading={busy}>Save changes</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
