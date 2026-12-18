'use client';

import { useRouter } from 'next/navigation';
import React, { useState } from 'react';
import { loginSchema, registerSchema } from '@compute/validation';
import { ApiClientError, loginAccount, registerAccount } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

export default function AuthPage(): React.JSX.Element {
  const router = useRouter();
  const { setSession } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<'CONSUMER' | 'PROVIDER'>('CONSUMER');
  const [organizationName, setOrganizationName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (mode === 'login') {
        const parsed = loginSchema.safeParse({ email, password });
        if (!parsed.success) {
          setError('Please enter a valid email and password.');
          return;
        }
        const auth = await loginAccount(parsed.data);
        setSession(auth);
        router.push(auth.user.role === 'PROVIDER' ? '/provider' : '/');
        return;
      }

      const parsed = registerSchema.safeParse({
        email,
        password,
        displayName,
        role,
        ...(organizationName.trim() ? { organizationName: organizationName.trim() } : {}),
      });
      if (!parsed.success) {
        setError('Check your inputs (password must be at least 8 characters).');
        return;
      }
      const auth = await registerAccount(parsed.data);
      setSession(auth);
      router.push(auth.user.role === 'PROVIDER' ? '/provider' : '/');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Authentication request failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-slate-800 bg-surface-900 p-6 shadow-xl">
      <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface-950 p-1">
        <button
          type="button"
          onClick={() => {
            setMode('login');
            setError(null);
          }}
          className={`rounded-md py-2 text-sm font-medium transition ${
            mode === 'login' ? 'bg-surface-800 text-white' : 'text-slate-400 hover:text-white'
          }`}
        >
          Sign In
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('register');
            setError(null);
          }}
          className={`rounded-md py-2 text-sm font-medium transition ${
            mode === 'register' ? 'bg-surface-800 text-white' : 'text-slate-400 hover:text-white'
          }`}
        >
          Create Account
        </button>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
        {mode === 'register' && (
          <>
            <label className="block space-y-1 text-xs text-slate-300">
              <span>Display Name</span>
              <input
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Alex Mercer"
                className="w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
              />
            </label>

            <div className="space-y-1 text-xs text-slate-300">
              <span>Account Role</span>
              <div className="grid grid-cols-2 gap-2">
                {(['CONSUMER', 'PROVIDER'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setRole(option)}
                    className={`rounded-md border px-3 py-2 text-xs font-semibold transition ${
                      role === option
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                        : 'border-slate-700 bg-surface-950 text-slate-400 hover:text-white'
                    }`}
                  >
                    {option === 'CONSUMER' ? 'Consumer (Run Jobs)' : 'Provider (Sell Compute)'}
                  </button>
                ))}
              </div>
            </div>

            <label className="block space-y-1 text-xs text-slate-300">
              <span>Organization (Optional)</span>
              <input
                value={organizationName}
                onChange={(e) => setOrganizationName(e.target.value)}
                placeholder="Compute Labs"
                className="w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
              />
            </label>
          </>
        )}

        <label className="block space-y-1 text-xs text-slate-300">
          <span>Email</span>
          <input
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
          />
        </label>

        <label className="block space-y-1 text-xs text-slate-300">
          <span>Password</span>
          <input
            required
            type="password"
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Min 8 characters"
            className="w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
          />
        </label>

        {error && (
          <p className="rounded-md border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-md bg-emerald-500 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
        >
          {submitting ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
        </button>
      </form>
    </div>
  );
}
