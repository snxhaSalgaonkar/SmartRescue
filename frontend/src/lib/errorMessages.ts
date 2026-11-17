import type { ApiErrorDetails, ApiErrorDetail } from '@/types';

/** Friendly, non-technical messages for known API error codes. */
const MESSAGES: Record<string, string> = {
  UNAUTHORIZED: 'Your session has expired. Please sign in again.',
  FORBIDDEN: 'You do not have permission to perform this action.',
  NOT_FOUND: 'The requested record could not be found.',
  VALIDATION_ERROR: 'Please check the highlighted fields and try again.',
  DUPLICATE: 'A record with these details already exists.',
  INVALID_REFERENCE: 'One of the selected records no longer exists. Refresh and try again.',
  NO_AMBULANCE_AVAILABLE: 'No ambulance is free right now. Try again or widen the search.',
  NO_SUITABLE_HOSPITAL:
    'No hospital with the required department and a free bed was found. Update bed counts and retry.',
  INVALID_STATE_TRANSITION: 'That status change is not allowed from the current state.',
  INCIDENT_NOT_DISPATCHABLE: 'This incident cannot be dispatched in its current state.',
  RESOURCE_BUSY: 'Another request is using this resource. Please try again.',
  TRY_AGAIN: 'The request conflicted with another dispatch. Please try again.',
  INTERNAL_ERROR: 'Something went wrong on the server. Please try again.',
  NETWORK_ERROR: 'The server could not be reached. Check your connection and try again.',
  INVALID_RESPONSE: 'The server returned an invalid response. Please try again.',
};

function detailMessages(details: ApiErrorDetails): string[] {
  if (Array.isArray(details)) {
    return details
      .map((item: ApiErrorDetail) => (item.message ? `${item.field ? `${item.field}: ` : ''}${item.message}` : ''))
      .filter(Boolean);
  }
  if (details && typeof details === 'object') {
    return Object.values(details)
      .filter((value): value is string => typeof value === 'string')
      .slice(0, 3);
  }
  return [];
}

interface ErrorLike {
  code?: unknown;
  details?: unknown;
}

function asErrorLike(error: unknown): ErrorLike | null {
  if (typeof error !== 'object' || error === null) return null;
  const candidate = error as Record<string, unknown>;
  return { code: candidate.code, details: candidate.details };
}

/** Maps any thrown value to a short, user-safe message. */
export function getErrorMessage(error: unknown): string {
  const info = asErrorLike(error);
  const code = typeof info?.code === 'string' ? info.code : 'UNKNOWN_ERROR';
  const mapped = MESSAGES[code];
  if (mapped) {
    const specific = detailMessages((info?.details ?? null) as ApiErrorDetails);
    return specific.length > 0 ? `${mapped} ${specific.slice(0, 3).join(' • ')}` : mapped;
  }
  return 'Something went wrong. Please try again.';
}

export function isUnauthorized(error: unknown): boolean {
  return asErrorLike(error)?.code === 'UNAUTHORIZED';
}
