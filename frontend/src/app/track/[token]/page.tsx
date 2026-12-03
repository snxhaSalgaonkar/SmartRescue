'use client';

import { useParams } from 'next/navigation';
import useSWR from 'swr';
import { formatDateTime } from '@/lib/format';
import type { PublicTracking } from '@/types';

const STATUS_COPY: Record<string, string> = {
  reported: 'Report received. An ambulance is being arranged.',
  dispatched: 'An ambulance has been assigned and is on its way.',
  in_progress: 'Help has arrived at the scene.',
  closed: 'This incident is closed.',
  cancelled: 'This incident was cancelled.',
};

export default function TrackingPage() {
  const params = useParams<{ token: string }>();
  const token = typeof params?.token === 'string' ? params.token : '';
  const { data, error, isLoading, mutate } = useSWR<PublicTracking>(
    token ? `/api/public/track/${encodeURIComponent(token)}` : null,
    { refreshInterval: 15000, shouldRetryOnError: false },
  );

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <section className="w-full max-w-lg rounded-2xl border border-slate-200 bg-surface p-6 shadow-sm sm:p-8" aria-live="polite">
        <p className="text-xs font-bold uppercase tracking-widest text-brand">SmartRescue</p>
        <h1 className="mt-2 text-2xl font-semibold text-ink">Emergency response update</h1>
        {isLoading && <p className="mt-6 text-sm text-muted">Loading the latest update…</p>}
        {error && <div className="mt-6 rounded-xl bg-slate-50 p-4 text-sm text-muted"><p className="font-semibold text-ink">Tracking link not found</p><p className="mt-1">This link may be invalid or expired.</p></div>}
        {data && <>
          <p className="mt-6 text-lg font-medium text-ink">{data.ambulance_status === 'transporting' ? 'The patient is on the way to the hospital.' : data.ambulance_status === 'on_scene' ? 'Help has arrived at the scene.' : STATUS_COPY[data.incident_status] ?? 'Response status updated.'}</p>
          {data.eta_text && <p className="mt-5 rounded-xl bg-cyan-50 p-4 text-lg font-semibold text-brand">Estimated arrival: {data.eta_text}</p>}
          {data.degraded && <p className="mt-3 text-sm text-amber-700">The arrival time is a rough estimate because road routing is temporarily unavailable.</p>}
          <p className="mt-4 text-sm text-muted">Status: {data.ambulance_status?.replaceAll('_', ' ') ?? data.incident_status.replaceAll('_', ' ')}</p>
          <p className="mt-1 text-xs text-muted">Updated {formatDateTime(data.last_update)} · Arrival times are estimates.</p>
          <button type="button" onClick={() => void mutate()} className="mt-5 min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-ink hover:bg-slate-50">Refresh update</button>
        </>}
        <p className="mt-8 border-t border-slate-100 pt-4 text-xs text-muted">This page shows operational status only. It does not display personal or precise location information.</p>
      </section>
    </main>
  );
}
