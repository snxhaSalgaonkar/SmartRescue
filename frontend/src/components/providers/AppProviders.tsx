'use client';

import type { ReactNode } from 'react';
import { SWRConfig } from 'swr';
import { defaultSwrConfig } from '@/lib/swr';
import { ToastProvider } from '@/components/ui/Toast';

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <SWRConfig value={defaultSwrConfig}>
      <ToastProvider>{children}</ToastProvider>
    </SWRConfig>
  );
}
