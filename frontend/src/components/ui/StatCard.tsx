import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function StatCard({
  label,
  value,
  hint,
  tone = 'brand',
  href,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: 'brand' | 'success' | 'warning' | 'danger';
  href?: string;
}) {
  const tones = {
    brand: 'text-brand',
    success: 'text-success',
    warning: 'text-warning',
    danger: 'text-danger',
  } as const;

  const content = (
    <>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className={cn('mt-2 text-3xl font-bold tabular-nums', tones[tone])}>{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </>
  );

  if (href) {
    return (
      <Link
        href={href}
        className="block rounded-card border border-slate-200 bg-surface p-5 shadow-sm transition-colors duration-150 hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        {content}
      </Link>
    );
  }

  return <div className="rounded-card border border-slate-200 bg-surface p-5 shadow-sm">{content}</div>;
}
