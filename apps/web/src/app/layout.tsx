import type { Metadata } from 'next';
import React from 'react';
import { Navbar } from '../components/Navbar';
import { AuthProvider } from '../lib/auth-context';
import './globals.css';

export const metadata: Metadata = {
  title: 'Compute Network — Distributed Compute Marketplace',
  description: 'Rent verified provider compute or monetize idle CPU/GPU nodes.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <html lang="en">
      <body className="min-h-screen bg-surface-950 text-slate-100 antialiased">
        <AuthProvider>
          <Navbar />
          <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</main>
        </AuthProvider>
      </body>
    </html>
  );
}
