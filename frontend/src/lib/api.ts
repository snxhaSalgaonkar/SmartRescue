/**
 * The single HTTP client for the application.
 *
 * Every request uses same-origin `/api/*` (rewritten to Flask by Next.js),
 * includes cookies, and attaches the CSRF token to mutating requests.
 * Middleware also calls `apiFetch` with an absolute URL and forwarded cookies;
 * this keeps all `fetch` calls in one module.
 */
import type { ApiErrorDetails } from '@/types';

const CSRF_STORAGE_KEY = 'smartrescue.csrf_token';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: ApiErrorDetails;

  constructor(message: string, code: string, status: number, details: ApiErrorDetails = null) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface ApiRequestOptions {
  /** Defaults to true in the browser; middleware passes false. */
  redirectOnUnauthorized?: boolean;
  /** Extra headers, e.g. forwarded cookies from middleware. */
  headers?: HeadersInit;
  signal?: AbortSignal;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Store the non-secret CSRF token returned by POST /api/auth/login. */
export function setCsrfToken(token: string): void {
  browserStorage()?.setItem(CSRF_STORAGE_KEY, token);
}

export function clearCsrfToken(): void {
  browserStorage()?.removeItem(CSRF_STORAGE_KEY);
}

export function getCsrfToken(): string | null {
  const stored = browserStorage()?.getItem(CSRF_STORAGE_KEY);
  if (stored) return stored;

  // Fallback for a session created in another tab: the CSRF cookie is readable
  // by JavaScript (the JWT itself remains HttpOnly).
  if (typeof document === 'undefined') return null;
  const match = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('csrf_access_token='));
  if (!match) return null;
  try {
    return decodeURIComponent(match.slice('csrf_access_token='.length));
  } catch {
    return match.slice('csrf_access_token='.length);
  }
}

function errorFromResponse(status: number, payload: unknown): ApiError {
  const envelope = isRecord(payload) ? payload.error : undefined;
  const info = isRecord(envelope) ? envelope : {};
  const code = typeof info.code === 'string' ? info.code : 'UNKNOWN_ERROR';
  const message = typeof info.message === 'string' ? info.message : 'The request could not be completed.';
  const details = (info.details ?? null) as ApiErrorDetails;
  return new ApiError(message, code, status, details);
}

function redirectToLogin(): void {
  if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
    window.location.assign('/login');
  }
}

/**
 * Low-level request. `path` may be a same-origin `/api/...` path or an
 * absolute URL (used only by middleware).
 */
export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  options: ApiRequestOptions = {},
): Promise<T> {
  const method = (init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (options.headers) {
    new Headers(options.headers).forEach((value, key) => headers.set(key, value));
  }
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    headers.set('X-CSRF-TOKEN', getCsrfToken() || '');
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      method,
      headers,
      credentials: 'include',
      signal: options.signal,
    });
  } catch {
    throw new ApiError(
      'The server could not be reached. Check your connection and try again.',
      'NETWORK_ERROR',
      0,
    );
  }

  if (!response.ok) {
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      // Non-JSON error responses still become a typed ApiError.
    }
    const error = errorFromResponse(response.status, payload);
    if (response.status === 401 && options.redirectOnUnauthorized !== false) {
      redirectToLogin();
    }
    throw error;
  }

  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new ApiError('The server returned an invalid response.', 'INVALID_RESPONSE', response.status);
  }

  if (isRecord(payload) && 'data' in payload) {
    return payload.data as T;
  }
  return payload as T;
}

export function apiGet<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  return apiFetch<T>(path, { method: 'GET' }, options);
}

export function apiPost<T>(
  path: string,
  body: unknown = {},
  options: ApiRequestOptions = {},
): Promise<T> {
  return apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) }, options);
}

export function apiPatch<T>(
  path: string,
  body: unknown,
  options: ApiRequestOptions = {},
): Promise<T> {
  return apiFetch<T>(path, { method: 'PATCH', body: JSON.stringify(body) }, options);
}

export function apiPut<T>(
  path: string,
  body: unknown,
  options: ApiRequestOptions = {},
): Promise<T> {
  return apiFetch<T>(path, { method: 'PUT', body: JSON.stringify(body) }, options);
}

export function apiDelete<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  return apiFetch<T>(path, { method: 'DELETE', body: JSON.stringify({}) }, options);
}
