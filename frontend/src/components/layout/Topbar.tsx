'use client';

import { usePathname, useRouter } from 'next/navigation';
import { clearCsrfToken, apiPost } from '@/lib/api';
import { getErrorMessage } from '@/lib/errorMessages';
import { ROLE_LABEL } from '@/lib/roles';
import type { CurrentUser } from '@/types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';

const TITLES: Array<[string, string]> = [
  ['/dispatcher/incidents/new', 'Register incident'],
  ['/dispatcher/incidents', 'Incident details'],
  ['/dispatcher', 'Live dispatch map'],
  ['/crew/history', 'Assignment history'],
  ['/crew', 'Current assignment'],
  ['/hospital/incoming', 'Incoming ambulances'],
  ['/hospital', 'Department beds'],
  ['/admin/users', 'Users'],
  ['/admin/ambulances', 'Ambulances'],
  ['/admin/hospitals', 'Hospitals'],
  ['/admin/zones', 'Zones'],
  ['/admin/incident-types', 'Incident types'],
  ['/admin/analytics', 'Analytics'],
  ['/admin/audit', 'Audit log'],
  ['/admin', 'Admin overview'],
];

function titleFor(pathname: string): string {
  return TITLES.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`))?.[1] ?? 'SmartRescue';
}

export function Topbar({ user }: { user: CurrentUser }) {
  const pathname = usePathname();
  const router = useRouter();
  const toast = useToast();

  async function handleLogout() {
    try {
      await apiPost('/api/auth/logout', {}, { redirectOnUnauthorized: false });
    } catch (error) {
      toast.error('Could not sign out cleanly', getErrorMessage(error));
    } finally {
      clearCsrfToken();
      router.replace('/login');
      router.refresh();
    }
  }

  return (
    <header className="sticky top-0 z-[800] flex min-h-16 items-center justify-between gap-3 border-b border-slate-200 bg-surface/95 px-4 py-3 backdrop-blur lg:px-6">
      <div className="min-w-0">
        <h1 className="truncate text-lg font-semibold text-ink lg:text-xl">{titleFor(pathname)}</h1>
        <p className="hidden text-xs text-muted sm:block">Emergency response coordination</p>
      </div>
      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        <div className="hidden text-right sm:block">
          <p className="truncate text-sm font-semibold text-ink">{user.name}</p>
          <p className="truncate text-xs text-muted">{user.email}</p>
        </div>
        <Badge variant="brand">{ROLE_LABEL[user.role]}</Badge>
        <Button variant="secondary" size="sm" onClick={() => void handleLogout()} aria-label="Sign out">
          Sign out
        </Button>
      </div>
    </header>
  );
}
