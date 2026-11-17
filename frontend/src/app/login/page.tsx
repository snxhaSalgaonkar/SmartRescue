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
    <main className="flex min-h-screen items-center justify-center bg-canvas p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div aria-hidden="true" className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-2xl font-bold text-white shadow-lg">
            S
          </div>
          <h1 className="mt-4 text-2xl font-bold text-ink">SmartRescue</h1>
          <p className="mt-1 text-sm text-muted">Sign in to the emergency response console</p>
        </div>

        <Card title="Sign in" description="Use your assigned dispatch, crew, hospital or admin account.">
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
    </main>
  );
}
