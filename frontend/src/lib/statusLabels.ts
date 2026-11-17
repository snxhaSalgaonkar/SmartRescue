/** Single source of truth for status colours, labels and map marker colours. */

export type StatusKind = 'incident' | 'ambulance' | 'assignment' | 'reservation' | 'user';

export interface StatusMeta {
  label: string;
  badgeClass: string;
  dotClass: string;
  markerColor: string;
}

const slate: StatusMeta = {
  label: 'Unknown',
  badgeClass: 'bg-slate-100 text-slate-700 ring-slate-200',
  dotClass: 'bg-slate-500',
  markerColor: '#64748b',
};

const STATUSES: Record<StatusKind, Record<string, StatusMeta>> = {
  incident: {
    reported: {
      label: 'Reported',
      badgeClass: 'bg-amber-50 text-warning ring-amber-200',
      dotClass: 'bg-warning',
      markerColor: '#d97706',
    },
    dispatched: {
      label: 'Dispatched',
      badgeClass: 'bg-blue-50 text-info ring-blue-200',
      dotClass: 'bg-info',
      markerColor: '#2563eb',
    },
    in_progress: {
      label: 'In progress',
      badgeClass: 'bg-blue-50 text-info ring-blue-200',
      dotClass: 'bg-info',
      markerColor: '#2563eb',
    },
    closed: {
      label: 'Closed',
      badgeClass: 'bg-emerald-50 text-success ring-emerald-200',
      dotClass: 'bg-success',
      markerColor: '#059669',
    },
    cancelled: {
      label: 'Cancelled',
      badgeClass: 'bg-slate-100 text-slate-600 ring-slate-200',
      dotClass: 'bg-slate-500',
      markerColor: '#64748b',
    },
  },
  ambulance: {
    available: {
      label: 'Available',
      badgeClass: 'bg-emerald-50 text-success ring-emerald-200',
      dotClass: 'bg-success',
      markerColor: '#059669',
    },
    dispatched: {
      label: 'Dispatched',
      badgeClass: 'bg-blue-50 text-info ring-blue-200',
      dotClass: 'bg-info',
      markerColor: '#2563eb',
    },
    on_scene: {
      label: 'On scene',
      badgeClass: 'bg-blue-50 text-info ring-blue-200',
      dotClass: 'bg-info',
      markerColor: '#2563eb',
    },
    transporting: {
      label: 'Transporting',
      badgeClass: 'bg-blue-50 text-info ring-blue-200',
      dotClass: 'bg-info',
      markerColor: '#2563eb',
    },
    out_of_service: {
      label: 'Out of service',
      badgeClass: 'bg-slate-100 text-slate-700 ring-slate-200',
      dotClass: 'bg-slate-500',
      markerColor: '#dc2626',
    },
  },
  assignment: {
    dispatched: {
      label: 'Dispatched',
      badgeClass: 'bg-blue-50 text-info ring-blue-200',
      dotClass: 'bg-info',
      markerColor: '#2563eb',
    },
    on_scene: {
      label: 'On scene',
      badgeClass: 'bg-violet-50 text-violet ring-violet-200',
      dotClass: 'bg-violet',
      markerColor: '#7c3aed',
    },
    transporting: {
      label: 'Transporting',
      badgeClass: 'bg-amber-50 text-warning ring-amber-200',
      dotClass: 'bg-warning',
      markerColor: '#d97706',
    },
    arrived: {
      label: 'Arrived',
      badgeClass: 'bg-emerald-50 text-success ring-emerald-200',
      dotClass: 'bg-success',
      markerColor: '#059669',
    },
    completed: {
      label: 'Completed',
      badgeClass: 'bg-slate-100 text-slate-600 ring-slate-200',
      dotClass: 'bg-slate-500',
      markerColor: '#64748b',
    },
    cancelled: {
      label: 'Cancelled',
      badgeClass: 'bg-red-50 text-danger ring-red-200',
      dotClass: 'bg-danger',
      markerColor: '#dc2626',
    },
  },
  reservation: {
    reserved: {
      label: 'Reserved',
      badgeClass: 'bg-blue-50 text-info ring-blue-200',
      dotClass: 'bg-info',
      markerColor: '#2563eb',
    },
    released: {
      label: 'Released',
      badgeClass: 'bg-emerald-50 text-success ring-emerald-200',
      dotClass: 'bg-success',
      markerColor: '#059669',
    },
    cancelled: {
      label: 'Cancelled',
      badgeClass: 'bg-red-50 text-danger ring-red-200',
      dotClass: 'bg-danger',
      markerColor: '#dc2626',
    },
  },
  user: {
    active: {
      label: 'Active',
      badgeClass: 'bg-emerald-50 text-success ring-emerald-200',
      dotClass: 'bg-success',
      markerColor: '#059669',
    },
    inactive: {
      label: 'Inactive',
      badgeClass: 'bg-slate-100 text-slate-600 ring-slate-200',
      dotClass: 'bg-slate-500',
      markerColor: '#64748b',
    },
  },
};

export function statusMeta(status: string | null | undefined, kind: StatusKind = 'incident'): StatusMeta {
  if (!status) return slate;
  return STATUSES[kind][status] ?? { ...slate, label: status.replaceAll('_', ' ') };
}

export interface SeverityMeta {
  label: string;
  badgeClass: string;
  markerColor: string;
}

const SEVERITIES: Record<number, SeverityMeta> = {
  1: {
    label: 'Severity 1 — Minor',
    badgeClass: 'bg-emerald-50 text-success ring-emerald-200',
    markerColor: '#059669',
  },
  2: {
    label: 'Severity 2 — Low',
    badgeClass: 'bg-emerald-50 text-success ring-emerald-200',
    markerColor: '#059669',
  },
  3: {
    label: 'Severity 3 — Moderate',
    badgeClass: 'bg-amber-50 text-warning ring-amber-200',
    markerColor: '#d97706',
  },
  4: {
    label: 'Severity 4 — High',
    badgeClass: 'bg-orange-50 text-orange ring-orange-200',
    markerColor: '#ea580c',
  },
  5: {
    label: 'Severity 5 — Critical',
    badgeClass: 'bg-red-50 text-danger ring-red-200',
    markerColor: '#dc2626',
  },
};

export function severityMeta(severity: number): SeverityMeta {
  return SEVERITIES[severity] ?? {
    label: `Severity ${severity}`,
    badgeClass: 'bg-slate-100 text-slate-700 ring-slate-200',
    markerColor: '#64748b',
  };
}
