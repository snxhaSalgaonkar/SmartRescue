'use client';

import Link from 'next/link';
import useSWR from 'swr';
import type { AdminAmbulance, AdminHospital, AdminUser, IncidentType, RoutingHealth, Zone } from '@/types';
import { Card } from '@/components/ui/Card';
import { DataBoundary } from '@/components/ui/DataBoundary';
import { StatCard } from '@/components/ui/StatCard';
import { Button } from '@/components/ui/Button';

const LINKS = [
  ['/admin/users', 'Users'],
  ['/admin/ambulances', 'Ambulances'],
  ['/admin/hospitals', 'Hospitals'],
  ['/admin/zones', 'Zones'],
  ['/admin/incident-types', 'Incident types'],
  ['/admin/analytics', 'Analytics'],
  ['/admin/audit', 'Audit log'],
] as const;

export default function AdminPage() {
  const users = useSWR<AdminUser[]>('/api/admin/users');
  const ambulances = useSWR<AdminAmbulance[]>('/api/admin/ambulances');
  const hospitals = useSWR<AdminHospital[]>('/api/admin/hospitals');
  const zones = useSWR<Zone[]>('/api/admin/zones');
  const types = useSWR<IncidentType[]>('/api/admin/incident-types');
  const routing = useSWR<RoutingHealth>('/api/routing/health', { refreshInterval: 30000 });

  const queries = [users, ambulances, hospitals, zones, types];
  const isLoading = queries.some((query) => query.isLoading);
  const error = queries.find((query) => query.error)?.error;
  const retry = () => void Promise.all(queries.map((query) => query.mutate()));

  const availableAmbulances = ambulances.data?.filter((row) => row.status === 'available').length ?? 0;
  const outOfService = ambulances.data?.filter((row) => row.status === 'out_of_service').length ?? 0;
  const activeUsers = users.data?.filter((row) => row.is_active).length ?? 0;

  return (
    <div className="space-y-6">
      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-brand">System overview</p>
        <h2 className="text-2xl font-bold tracking-tight text-ink">Administration</h2>
        <p className="mt-1 text-sm text-muted">Manage your response network.</p>
      </div>

      <DataBoundary
        isLoading={isLoading}
        error={error}
        empty={false}
        onRetry={retry}
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Users" value={users.data?.length ?? 0} hint={`${activeUsers} active`} href="/admin/users" />
          <StatCard
            label="Ambulances"
            value={ambulances.data?.length ?? 0}
            hint={`${availableAmbulances} available · ${outOfService} out of service`}
            tone="success"
            href="/admin/ambulances"
          />
          <StatCard
            label="Hospitals"
            value={hospitals.data?.length ?? 0}
            hint="Partner facilities"
            href="/admin/hospitals"
          />
          <StatCard label="Zones" value={zones.data?.length ?? 0} hint={`${types.data?.length ?? 0} incident types`} href="/admin/zones" />
        </div>
      </DataBoundary>

      <Card title="Routing status" description="Road network availability">
        {routing.error ? <p role="alert" className="text-sm text-danger">Routing health is unavailable.</p> : routing.isLoading ? <p className="text-sm text-muted">Checking routing graph…</p> : routing.data && <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <p>Routing: <strong>{routing.data.routing_enabled ? 'Enabled' : 'Disabled'}</strong></p>
          <p>Graph: <strong className={routing.data.graph_loaded ? 'text-emerald-700' : 'text-amber-700'}>{routing.data.graph_loaded ? 'Loaded' : 'Missing'}</strong></p>
          <p>Edges / vertices: <strong>{routing.data.edge_count ?? '—'} / {routing.data.vertex_count ?? '—'}</strong></p>
          <p>Imported: <strong>{routing.data.imported_at ? new Date(routing.data.imported_at).toLocaleString() : 'Unknown'}</strong></p>
          {routing.data.degraded && <p className="font-semibold text-amber-700 sm:col-span-2 lg:col-span-4">Dispatch and ETA may use degraded straight-line fallback.</p>}
        </div>}
      </Card>

      <section className="rounded-card border border-slate-200/80 bg-surface p-5 shadow-[0_8px_28px_-20px_rgba(23,57,64,0.28)]">
        <h3 className="text-base font-semibold text-ink">Manage workspace</h3>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href}>
              <Button variant="secondary" className="w-full justify-start">
                {label}
              </Button>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
