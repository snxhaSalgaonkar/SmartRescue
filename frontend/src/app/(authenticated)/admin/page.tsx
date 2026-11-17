'use client';

import Link from 'next/link';
import useSWR from 'swr';
import type { AdminAmbulance, AdminHospital, AdminUser, IncidentType, Zone } from '@/types';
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
        <h2 className="text-xl font-semibold text-ink">Administration overview</h2>
        <p className="mt-1 text-sm text-muted">Master data, system usage and operational audit at a glance.</p>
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

      <section className="rounded-card border border-slate-200 bg-surface p-5 shadow-sm">
        <h3 className="text-base font-semibold text-ink">Manage SmartRescue</h3>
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
