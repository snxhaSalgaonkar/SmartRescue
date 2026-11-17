import type { SWRConfiguration } from 'swr';
import { apiGet } from '@/lib/api';

export const fetcher = (key: string): Promise<unknown> => apiGet<unknown>(key);

export const defaultSwrConfig: SWRConfiguration = {
  fetcher,
  revalidateOnFocus: true,
  revalidateOnReconnect: true,
  keepPreviousData: true,
  errorRetryCount: 2,
};
