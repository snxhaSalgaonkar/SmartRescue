'use client';

import { usePathname } from 'next/navigation';
import useSWR from 'swr';
import type { ReactNode } from 'react';
import type { CurrentUser } from '@/types';
import { RoleGuard } from '@/components/layout/RoleGuard';
import { Sidebar } from '@/components/layout/Sidebar';
import { Topbar } from '@/components/layout/Topbar';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { data: user, error, isLoading, mutate } = useSWR<CurrentUser>('/api/auth/me');

  if (isLoading && !user) {
    return (
      <div className="flex min-h-screen bg-canvas">
        <div className="hidden w-64 bg-surface p-5 md:block">
          <Skeleton className="h-9 w-full" />
          <div className="mt-8 space-y-3">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </div>
        </div>
        <div className="flex-1 p-6">
          <Skeleton className="h-10 w-1/3" />
          <div className="mt-6 space-y-4">
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !user) {
    return (
      <div className="mx-auto max-w-xl p-6">
        <ErrorState error={error} onRetry={() => void mutate()} title="Could not load your session" />
      </div>
    );
  }

  return (
    <RoleGuard user={user} pathname={pathname}>
      <div className="flex min-h-screen bg-canvas text-ink">
        <Sidebar role={user.role} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar user={user} />
          <main id="main-content" className="page-enter mx-auto w-full max-w-[1600px] flex-1 p-4 pb-24 sm:p-6 lg:px-8 lg:py-7 lg:pb-7">
            {children}
          </main>
        </div>
      </div>
    </RoleGuard>
  );
}
