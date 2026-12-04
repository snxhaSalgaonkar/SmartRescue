'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { apiPost, setCsrfToken } from '@/lib/api';
import { getErrorMessage } from '@/lib/errorMessages';
import { roleHome } from '@/lib/roles';
import type { LoginData } from '@/types';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit() {
    setSubmitting(true);
    setError(null);
    try {
      const user = await apiPost<LoginData>(
        '/api/auth/login',
        { email, password },
        { redirectOnUnauthorized: false },
      );
      setCsrfToken(user.csrf_token);
      router.replace(roleHome(user.role));
      router.refresh();
    } catch (cause) {
      setError(cause);
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit();
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f3f7f7] p-4 sm:p-8">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-[28px] border border-slate-200/80 bg-white shadow-[0_30px_90px_-48px_rgba(18,56,61,.42)] md:min-h-[590px] md:grid-cols-[1.05fr_.95fr]">
        <section className="relative flex flex-col justify-between overflow-hidden bg-[#12383d] p-7 text-white sm:p-10 lg:p-12">
          <div className="absolute -right-24 -top-24 h-80 w-80 rounded-full border border-white/10" />
          <div className="absolute -right-12 -top-12 h-56 w-56 rounded-full border border-white/10" />
          <div className="relative flex items-center gap-3">
            <span aria-hidden="true" className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-[#d8f3ec] text-xl font-black text-brand">+</span>
            <span className="text-sm font-bold tracking-wide">SmartRescue</span>
          </div>
          <div className="relative my-12 max-w-md">
            <p className="text-xs font-bold uppercase tracking-[.2em] text-teal-200">Emergency response</p>
            <h1 className="mt-4 text-4xl font-bold leading-[1.12] tracking-tight sm:text-5xl">Every response, connected.</h1>
            <p className="mt-5 max-w-sm text-sm leading-6 text-teal-50/75">A clear view for dispatch teams, ambulance crews, and hospital staff.</p>
          </div>
          <div className="relative flex flex-wrap gap-2 text-xs font-medium text-teal-50/85">
            {['Dispatch', 'Ambulance crew', 'Hospital'].map((label) => <span key={label} className="rounded-full border border-white/15 bg-white/5 px-3 py-2">{label}</span>)}
          </div>
        </section>
        <section className="flex items-center justify-center p-6 sm:p-10 lg:p-14">
          <div className="w-full max-w-sm">
            <div className="mb-7">
              <h2 className="text-2xl font-bold tracking-tight text-ink">Welcome back</h2>
              <p className="mt-1 text-sm text-muted">Sign in with your SmartRescue account.</p>
            </div>

        <Card>
          {error !== null && (
            <div className="mb-4">
              <ErrorState error={error} title="Sign in failed" onRetry={() => void submit()} />
            </div>
          )}
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <Input
              label="Email address"
              type="email"
              name="email"
              autoComplete="username"
              placeholder="name@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
            <Input
              label="Password"
              type="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            <Button type="submit" loading={submitting} className="w-full">
              {submitting ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>
        </Card>

        <p className="mt-5 text-center text-xs text-muted">
          Access is restricted to authorised SmartRescue staff.
        </p>
          </div>
        </section>
      </div>
    </main>
  );
}
