import type { ReactNode } from 'react';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { SkeletonTable } from '@/components/ui/Skeleton';

/** Consistent loading / error / empty / success states for a data view. */
export function DataBoundary({
  isLoading,
  error,
  empty,
  emptyTitle,
  emptyDescription,
  onRetry,
  skeleton,
  children,
}: {
  isLoading: boolean;
  error?: unknown;
  empty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  onRetry?: () => void;
  skeleton?: ReactNode;
  children: ReactNode;
}) {
  if (isLoading) return <>{skeleton ?? <SkeletonTable rows={4} />}</>;
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (empty) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }
  return <>{children}</>;
}
