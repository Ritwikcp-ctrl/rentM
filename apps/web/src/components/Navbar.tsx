'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import React from 'react';
import { useAuth } from '../lib/auth-context';
import { formatCents } from '../lib/format';

export function Navbar(): React.JSX.Element {
  const pathname = usePathname();
  const { user, wallet, logout } = useAuth();

  const navLink = (href: string, label: string) => {
    const active = pathname === href;
    return (
      <Link
        href={href}
        className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
          active
            ? 'bg-emerald-500/15 text-emerald-300'
            : 'text-slate-300 hover:bg-surface-800 hover:text-white'
        }`}
      >
        {label}
      </Link>
    );
  };

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-surface-950/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 font-mono text-sm font-bold text-emerald-400 ring-1 ring-emerald-500/30">
              CN
            </span>
            <span className="text-base font-semibold tracking-tight text-white">
              Compute Network
            </span>
          </Link>

          <nav className="hidden items-center gap-1 sm:flex">
            {navLink('/', 'Marketplace')}
            {user?.role === 'CONSUMER' && navLink('/jobs', 'Jobs & Wallet')}
            {user?.role === 'PROVIDER' && navLink('/provider', 'Provider Console')}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {user ? (
            <>
              {wallet && (
                <div className="hidden items-center gap-2 rounded-md border border-slate-800 bg-surface-900 px-3 py-1.5 font-mono text-xs sm:flex">
                  <span className="text-slate-400">Avail</span>
                  <span className="font-semibold text-emerald-300">
                    {formatCents(wallet.availableCents)}
                  </span>
                  <span className="text-slate-700">|</span>
                  <span className="text-slate-400">Held</span>
                  <span className="text-amber-300">{formatCents(wallet.heldCents)}</span>
                </div>
              )}
              <span className="hidden text-xs text-slate-400 md:inline">
                {user.displayName} ({user.role})
              </span>
              <button
                type="button"
                onClick={logout}
                className="rounded-md border border-slate-700 bg-surface-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-surface-800"
              >
                Sign out
              </button>
            </>
          ) : (
            <Link
              href="/auth"
              className="rounded-md bg-emerald-500 px-3.5 py-1.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
            >
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
