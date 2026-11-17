import { severityMeta, statusMeta, type StatusKind } from '@/lib/statusLabels';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/cn';

export function StatusBadge({
  status,
  kind = 'incident',
  showDot = true,
}: {
  status: string | null | undefined;
  kind?: StatusKind;
  showDot?: boolean;
}) {
  const meta = statusMeta(status, kind);
  return (
    <Badge className={meta.badgeClass}>
      {showDot && <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', meta.dotClass)} />}
      {meta.label}
    </Badge>
  );
}

export function SeverityBadge({
  severity,
  showLabel = true,
}: {
  severity: number;
  showLabel?: boolean;
}) {
  const meta = severityMeta(severity);
  return (
    <Badge className={meta.badgeClass}>
      {showLabel ? meta.label : `S${severity}`}
    </Badge>
  );
}
