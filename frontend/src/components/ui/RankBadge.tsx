import type { RankSource } from '@/types';
import { Badge } from '@/components/ui/Badge';

/**
 * Always-visible routing mode indicator. V2 never hides degraded/fallback
 * ranking from the operator.
 */
export function RankSourceBadge({
  source,
  degraded,
}: {
  source?: RankSource | null;
  degraded?: boolean;
}) {
  const fallback = degraded === true || source === 'fallback';
  return (
    <Badge variant={fallback ? 'warning' : 'success'}>
      <span aria-hidden="true">{fallback ? '≈' : '↗'}</span>
      {fallback ? 'Fallback ranking' : 'Road ranking'}
    </Badge>
  );
}

export function DegradedBadge({ degraded }: { degraded?: boolean }) {
  if (!degraded) return null;
  return <Badge variant="warning">Routing degraded</Badge>;
}
