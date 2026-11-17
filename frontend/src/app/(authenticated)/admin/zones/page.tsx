'use client';

import { useEffect, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { apiDelete, apiPatch, apiPost } from '@/lib/api';
import { getErrorMessage } from '@/lib/errorMessages';
import type { GeoJsonGeometry, Zone } from '@/types';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Table, type Column } from '@/components/ui/Table';
import { useToast } from '@/components/ui/Toast';

const NEIGHBOURS_KEY = 'smartrescue.zone_neighbours';

interface ZoneForm {
  name: string;
  parent_zone_id: string;
  boundary: string;
}

const EMPTY_FORM: ZoneForm = { name: '', parent_zone_id: '', boundary: '' };

type NeighbourMap = Record<string, number[]>;

function readNeighbours(): NeighbourMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(NEIGHBOURS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as NeighbourMap;
  } catch {
    // Corrupt local cache is ignored.
  }
  return {};
}

function parseBoundary(raw: string): { geometry?: GeoJsonGeometry; error?: string } {
  if (!raw.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: 'Boundary must be valid GeoJSON geometry.' };
  }
  if (!parsed || typeof parsed !== 'object' || !('type' in parsed) || !('coordinates' in parsed)) {
    return { error: 'Boundary must be a GeoJSON geometry with type and coordinates.' };
  }
  return { geometry: parsed as GeoJsonGeometry };
}

export default function AdminZonesPage() {
  const toast = useToast();
  const zonesQuery = useSWR<Zone[]>('/api/admin/zones');
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Zone | null>(null);
  const [form, setForm] = useState<ZoneForm>(EMPTY_FORM);
  const [neighbourZone, setNeighbourZone] = useState<Zone | null>(null);
  const [selectedNeighbour, setSelectedNeighbour] = useState('');
  const [neighbours, setNeighbours] = useState<NeighbourMap>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    setNeighbours(readNeighbours());
  }, []);

  function persistNeighbours(next: NeighbourMap) {
    setNeighbours(next);
    window.localStorage.setItem(NEIGHBOURS_KEY, JSON.stringify(next));
  }

  function openCreate() {
    setError(null);
    setForm(EMPTY_FORM);
    setEditing(null);
    setCreateOpen(true);
  }

  function openEdit(row: Zone) {
    setError(null);
    setCreateOpen(false);
    setEditing(row);
    setForm({
      name: row.name,
      parent_zone_id: row.parent_zone_id ? String(row.parent_zone_id) : '',
      boundary: row.boundary ? JSON.stringify(row.boundary) : '',
    });
  }

  async function saveZone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const parsed = parseBoundary(form.boundary);
    if (parsed.error) {
      setError(new Error(parsed.error));
      return;
    }
    setBusy(true);
    try {
      const base = {
        name: form.name,
        parent_zone_id: form.parent_zone_id ? Number(form.parent_zone_id) : null,
      };
      if (editing) {
        await apiPatch(`/api/admin/zones/${editing.zone_id}`, {
          ...base,
          ...(parsed.geometry ? { boundary: parsed.geometry } : {}),
        });
        toast.success('Zone updated', form.name);
      } else {
        if (!parsed.geometry) {
          setError(new Error('A GeoJSON boundary is required for new zones.'));
          return;
        }
        await apiPost('/api/admin/zones', { ...base, boundary: parsed.geometry });
        toast.success('Zone created', form.name);
      }
      setCreateOpen(false);
      setEditing(null);
      await zonesQuery.mutate();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  async function addNeighbour() {
    if (!neighbourZone || !selectedNeighbour) return;
    const neighbourId = Number(selectedNeighbour);
    setBusy(true);
    setError(null);
    try {
      await apiPost(`/api/admin/zones/${neighbourZone.zone_id}/neighbours`, {
        zone_id: neighbourZone.zone_id,
        neighbour_id: neighbourId,
      });
      const next: NeighbourMap = { ...neighbours };
      next[String(neighbourZone.zone_id)] = Array.from(new Set([...(next[String(neighbourZone.zone_id)] ?? []), neighbourId]));
      next[String(neighbourId)] = Array.from(new Set([...(next[String(neighbourId)] ?? []), neighbourZone.zone_id]));
      persistNeighbours(next);
      toast.success('Neighbour added', 'The relation is symmetric in the database.');
      setSelectedNeighbour('');
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  async function removeNeighbour(zoneId: number, neighbourId: number) {
    setBusy(true);
    setError(null);
    try {
      await apiDelete(`/api/admin/zones/${zoneId}/neighbours/${neighbourId}`);
      const next: NeighbourMap = { ...neighbours };
      next[String(zoneId)] = (next[String(zoneId)] ?? []).filter((id) => id !== neighbourId);
      next[String(neighbourId)] = (next[String(neighbourId)] ?? []).filter((id) => id !== zoneId);
      persistNeighbours(next);
      toast.success('Neighbour removed');
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<Zone>[] = [
    { key: 'name', header: 'Zone', render: (row) => <span className="font-semibold">{row.name}</span> },
    { key: 'parent', header: 'Parent', render: (row) => row.parent_name ?? '—' },
    {
      key: 'boundary',
      header: 'Boundary',
      render: (row) => <span className="text-xs text-muted">{row.boundary?.type ?? '—'}</span>,
    },
    {
      key: 'neighbours',
      header: 'Known neighbours',
      render: (row) => {
        const list = neighbours[String(row.zone_id)] ?? [];
        return list.length === 0 ? (
          <span className="text-xs text-muted">None recorded in this browser</span>
        ) : (
          <div className="flex flex-wrap gap-1">
            {list.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => void removeNeighbour(row.zone_id, id)}
                title="Remove neighbour"
                className="rounded-full bg-slate-100 px-2 py-1 text-xs hover:bg-red-100 hover:text-danger"
              >
                #{id} ×
              </button>
            ))}
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) => (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => openEdit(row)}>Edit</Button>
          <Button size="sm" variant="ghost" onClick={() => { setError(null); setNeighbourZone(row); setSelectedNeighbour(''); }}>
            Neighbours
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-ink">Zones</h2>
          <p className="mt-1 text-sm text-muted">Service areas, boundaries and mutual-aid neighbours.</p>
        </div>
        <Button onClick={openCreate}>Add zone</Button>
      </div>

      {error !== null && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-danger">
          {getErrorMessage(error)}
        </div>
      )}

      <Card title="All zones" description="Boundaries are GeoJSON geometries in WGS84 (lon, lat).">
        <DataBoundary
          isLoading={zonesQuery.isLoading}
          error={zonesQuery.error}
          empty={zonesQuery.data?.length === 0}
          emptyTitle="No zones"
          emptyDescription="Create a zone to organise ambulances and incidents."
          onRetry={() => void zonesQuery.mutate()}
        >
          <Table rows={zonesQuery.data ?? []} columns={columns} rowKey={(row) => row.zone_id} caption="Zones" />
        </DataBoundary>
      </Card>

      <Modal open={createOpen || editing !== null} title={editing ? `Edit ${editing.name}` : 'Add zone'} onClose={() => { setCreateOpen(false); setEditing(null); }}>
        <form onSubmit={(event) => void saveZone(event)} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
            <Select label="Parent zone (optional)" value={form.parent_zone_id} onChange={(event) => setForm({ ...form, parent_zone_id: event.target.value })}>
              <option value="">No parent</option>
              {(zonesQuery.data ?? []).filter((zone) => zone.zone_id !== editing?.zone_id).map((zone) => (
                <option key={zone.zone_id} value={zone.zone_id}>{zone.name}</option>
              ))}
            </Select>
          </div>
          <Textarea
            label="Boundary (GeoJSON geometry)"
            rows={7}
            value={form.boundary}
            onChange={(event) => setForm({ ...form, boundary: event.target.value })}
            helper='Example: {"type":"Polygon","coordinates":[[[77.5,12.9],[77.6,12.9],[77.6,13.0],[77.5,12.9]]]}'
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => { setCreateOpen(false); setEditing(null); }}>Cancel</Button>
            <Button type="submit" loading={busy}>Save zone</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={neighbourZone !== null}
        title={`Neighbours of ${neighbourZone?.name ?? ''}`}
        description="Adding or removing a neighbour updates the symmetric relation in the database."
        onClose={() => setNeighbourZone(null)}
      >
        <div className="space-y-4">
          <Select label="Neighbour zone" value={selectedNeighbour} onChange={(event) => setSelectedNeighbour(event.target.value)}>
            <option value="">Select a zone…</option>
            {(zonesQuery.data ?? [])
              .filter((zone) => zone.zone_id !== neighbourZone?.zone_id)
              .map((zone) => <option key={zone.zone_id} value={zone.zone_id}>{zone.name}</option>)}
          </Select>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setNeighbourZone(null)}>Close</Button>
            <Button onClick={() => void addNeighbour()} loading={busy} disabled={!selectedNeighbour}>Add neighbour</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
