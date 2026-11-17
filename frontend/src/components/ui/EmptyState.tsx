import type { ReactNode } from 'react';

export function EmptyState({
  title = 'Nothing here yet',
  description = 'Records will appear here once they are available.',
  action,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 px-6 py-12 text-center">
      <div aria-hidden="true" className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-xl text-muted">
        ○
      </div>
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
