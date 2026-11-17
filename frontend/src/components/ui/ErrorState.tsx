import { getErrorMessage } from '@/lib/errorMessages';
import { Button } from '@/components/ui/Button';

export function ErrorState({
  error,
  onRetry,
  title = 'Could not load this section',
}: {
  error?: unknown;
  onRetry?: () => void;
  title?: string;
}) {
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5">
      <h3 className="text-sm font-semibold text-danger">{title}</h3>
      <p className="mt-1 text-sm text-red-800">{getErrorMessage(error)}</p>
      {onRetry && (
        <div className="mt-4">
          <Button variant="secondary" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}
