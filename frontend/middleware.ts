import { NextResponse, type NextRequest } from 'next/server';
import { apiFetch } from '@/lib/api';
import { canAccessPath, isRole, roleHome } from '@/lib/roles';
import type { CurrentUser } from '@/types';

/**
 * Route guard. Calls the real API (cookies forwarded) rather than trusting a
 * client-side flag. The API remains the final enforcement point.
 */
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // API requests are rewritten to Flask; checking them here would recurse.
  if (pathname.startsWith('/api/') || pathname === '/api') {
    return NextResponse.next();
  }

  // Reporter tracking links are public: the token is the whole authorization.
  if (pathname === '/track' || pathname.startsWith('/track/')) {
    return NextResponse.next();
  }

  let user: CurrentUser | null = null;
  try {
    const meUrl = new URL('/api/auth/me', request.url).toString();
    user = await apiFetch<CurrentUser>(
      meUrl,
      {
        method: 'GET',
        headers: { cookie: request.headers.get('cookie') ?? '' },
      },
      { redirectOnUnauthorized: false },
    );
  } catch {
    user = null;
  }

  if (pathname === '/login') {
    if (user && isRole(user.role)) {
      return NextResponse.redirect(new URL(roleHome(user.role), request.url));
    }
    return NextResponse.next();
  }

  if (!user || !isRole(user.role)) {
    const loginUrl = new URL('/login', request.url);
    if (!user) loginUrl.searchParams.set('reason', 'unavailable');
    return NextResponse.redirect(loginUrl);
  }

  if (pathname === '/') {
    return NextResponse.redirect(new URL(roleHome(user.role), request.url));
  }

  if (!canAccessPath(user.role, pathname)) {
    return NextResponse.redirect(new URL(roleHome(user.role), request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
