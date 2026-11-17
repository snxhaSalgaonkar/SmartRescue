'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiGet } from '@/lib/api';
import { roleHome } from '@/lib/roles';
import type { CurrentUser } from '@/types';
import { Spinner } from '@/components/ui/Skeleton';

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    let active = true;
    apiGet<CurrentUser>('/api/auth/me')
      .then((user) => {
        if (active) router.replace(roleHome(user.role));
      })
      .catch(() => {
        if (active) router.replace('/login');
      });
    return () => {
      active = false;
    };
  }, [router]);

  return (
    <div className="flex min-h-screen items-center justify-center">
      <Spinner label="Finding your dashboard…" />
    </div>
  );
}
