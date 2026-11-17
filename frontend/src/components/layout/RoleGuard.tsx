'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { canAccessPath, roleHome } from '@/lib/roles';
import type { Role } from '@/types';
import { Button } from '@/components/ui/Button';

export function RoleGuard({
  user,
  pathname,
  children,
}: {
  user: { role: Role };
  pathname: string;
  children: ReactNode;
}) {
  if (canAccessPath(user.role, pathname)) return <>{children}</>;

  return (
    <div className="mx-auto max-w-xl p-6">
      <div className="rounded-card border border-slate-200 bg-surface p-6 text-center shadow-sm">
        <h1 className="text-xl font-semibold text-ink">Not available for your role</h1>
        <p className="mt-2 text-sm text-muted">
          This screen is restricted. Return to your home dashboard to continue.
        </p>
        <div className="mt-5 flex justify-center">
          <Link href={roleHome(user.role)}>
            <Button>Go to my dashboard</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
