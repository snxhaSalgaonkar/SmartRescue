import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

type BadgeVariant = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info' | 'violet';

const VARIANTS: Record<BadgeVariant, string> = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-200',
  brand: 'bg-emerald-50 text-brand ring-emerald-200',
  success: 'bg-emerald-50 text-success ring-emerald-200',
  warning: 'bg-amber-50 text-warning ring-amber-200',
  danger: 'bg-red-50 text-danger ring-red-200',
  info: 'bg-blue-50 text-info ring-blue-200',
  violet: 'bg-violet-50 text-violet ring-violet-200',
};

export function Badge({
  children,
  variant = 'neutral',
  className,
}: {
  children: ReactNode;
  variant?: BadgeVariant;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset',
        VARIANTS[variant],
        className,
      )}
    >
      {children}
    </span>
  );
}
