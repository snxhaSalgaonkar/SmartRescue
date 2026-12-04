'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/cn';
import { ROLE_HOME, ROLE_LABEL } from '@/lib/roles';
import type { Role } from '@/types';

interface NavItem {
  href: string;
  label: string;
  short: string;
  roles: Role[];
}

const NAV_MARK: Record<string, string> = {
  'Live map': '⌖', 'New incident': '+', 'Current assignment': '↗', 'Assignment history': '◷',
  'Department beds': '＋', 'Incoming & reservations': '⇢', Overview: '⌂', Users: '♙',
  Ambulances: '▰', Hospitals: '✚', Zones: '◇', 'Incident types': '⊞', Analytics: '▥', 'Audit log': '≡',
};

const NAV: NavItem[] = [
  { href: '/dispatcher', label: 'Live map', short: 'Map', roles: ['dispatcher', 'admin'] },
  { href: '/dispatcher/incidents/new', label: 'New incident', short: 'New', roles: ['dispatcher'] },
  { href: '/crew', label: 'Current assignment', short: 'Job', roles: ['crew'] },
  { href: '/crew/history', label: 'Assignment history', short: 'History', roles: ['crew'] },
  { href: '/hospital', label: 'Department beds', short: 'Beds', roles: ['hospital_staff'] },
  { href: '/hospital/incoming', label: 'Incoming & reservations', short: 'Incoming', roles: ['hospital_staff'] },
  { href: '/admin', label: 'Overview', short: 'Home', roles: ['admin'] },
  { href: '/admin/users', label: 'Users', short: 'Users', roles: ['admin'] },
  { href: '/admin/ambulances', label: 'Ambulances', short: 'Ambs', roles: ['admin'] },
  { href: '/admin/hospitals', label: 'Hospitals', short: 'Hosp', roles: ['admin'] },
  { href: '/admin/zones', label: 'Zones', short: 'Zones', roles: ['admin'] },
  { href: '/admin/incident-types', label: 'Incident types', short: 'Types', roles: ['admin'] },
  { href: '/admin/analytics', label: 'Analytics', short: 'Stats', roles: ['admin'] },
  { href: '/admin/audit', label: 'Audit log', short: 'Audit', roles: ['admin'] },
];

function isActive(pathname: string, href: string): boolean {
  if (href === pathname) return true;
  // Detail pages highlight their section, but "/new" must not highlight the map.
  if (href === '/dispatcher' && pathname.startsWith('/dispatcher/incidents/')) return true;
  return false;
}

export function Sidebar({ role }: { role: Role }) {
  const pathname = usePathname();
  const items = NAV.filter((item) => item.roles.includes(role));
  const mobileItems = items;

  return (
    <>
      <aside className="sticky top-0 hidden h-screen shrink-0 flex-col border-r border-[#17454a] bg-[#12383d] text-white md:flex md:w-[76px] lg:w-[252px]">
        <div className="flex h-[76px] items-center gap-3 border-b border-white/10 px-4 lg:px-5">
          <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] bg-[#d8f3ec] text-lg font-black text-[#087e78] shadow-sm">
            +
          </span>
          <div className="hidden min-w-0 lg:block">
            <p className="truncate text-sm font-bold tracking-wide text-white">SmartRescue</p>
            <p className="truncate text-[11px] text-teal-100/70">{ROLE_LABEL[role]} workspace</p>
          </div>
        </div>
        <nav aria-label="Primary navigation" className="flex-1 space-y-1.5 overflow-y-auto p-2.5 lg:p-3">
          {items.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                title={item.label}
                className={cn(
                  'flex min-h-[46px] items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors duration-150',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand',
                  active ? 'bg-white text-[#087e78] shadow-sm' : 'text-teal-50/75 hover:bg-white/10 hover:text-white',
                )}
              >
                <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-lg leading-none">{NAV_MARK[item.label] ?? item.short.charAt(0)}</span>
                <span className="hidden truncate lg:inline">{item.label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="hidden border-t border-white/10 p-4 text-xs text-teal-50/60 lg:block">
          <Link href={ROLE_HOME[role]} className="hover:text-white">
            SmartRescue · Response operations
          </Link>
        </div>
      </aside>

      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-[900] flex overflow-x-auto border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-22px_rgba(18,56,61,.45)] backdrop-blur md:hidden"
      >
        {mobileItems.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex min-h-[58px] min-w-[72px] flex-1 flex-none flex-col items-center justify-center gap-0.5 px-2 text-[10px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand',
                active ? 'text-brand' : 'text-muted',
              )}
            >
              <span aria-hidden="true" className="text-base">{NAV_MARK[item.label] ?? item.short.charAt(0)}</span>
              <span className="max-w-full truncate px-1">{item.short}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
