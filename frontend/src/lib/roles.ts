import type { Role } from '@/types';

export const ROLE_HOME: Record<Role, string> = {
  admin: '/admin',
  dispatcher: '/dispatcher',
  crew: '/crew',
  hospital_staff: '/hospital',
};

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Administrator',
  dispatcher: 'Dispatcher',
  crew: 'Crew',
  hospital_staff: 'Hospital staff',
};

export const ALL_ROLES: Role[] = ['admin', 'dispatcher', 'crew', 'hospital_staff'];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && value in ROLE_HOME;
}

export function roleHome(role: Role): string {
  return ROLE_HOME[role];
}

/**
 * Frontend route matrix. The API remains the real enforcement point; this
 * only avoids showing screens a role cannot use.
 */
export function canAccessPath(role: Role, pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return true;
  if (path.startsWith('/admin')) return role === 'admin';
  if (path.startsWith('/crew')) return role === 'crew';
  if (path.startsWith('/hospital')) return role === 'hospital_staff';
  if (path === '/dispatcher/incidents/new') return role === 'dispatcher';
  if (path.startsWith('/dispatcher')) return role === 'dispatcher' || role === 'admin';
  return true;
}
