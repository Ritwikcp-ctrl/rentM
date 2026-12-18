'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import type { ResourceOfferDto } from '@compute/shared-types';
import { StatusBadge } from '../components/StatusBadge';
import {
  ApiClientError,
  listOffers,
  submitJob,
  uploadJobArtifact,
  type OfferFilters,
} from '../lib/api-client';
import { useAuth } from '../lib/auth-context';
import { formatCents, formatRamMb, parseCommandLine } from '../lib/format';

export default function MarketplacePage(): React.JSX.Element {
  const { user, accessToken, refreshWallet } = useAuth();
  const [offers, setOffers] = useState<ResourceOfferDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [minCpu, setMinCpu] = useState('');
  const [minRamGb, setMinRamGb] = useState('');
  const [minGpu, setMinGpu] = useState('');
  const [maxHourlyDollars, setMaxHourlyDollars] = useState('');

  const [selectedOffer, setSelectedOffer] = useState<ResourceOfferDto | null>(null);
  const [imageRef, setImageRef] = useState('node:20-alpine');
  const [commandText, setCommandText] = useState('node -e "console.log(\'hello compute\')"');
  const [cpuLimit, setCpuLimit] = useState('1');
  const [ramLimitMb, setRamLimitMb] = useState('512');
  const [diskLimitGb, setDiskLimitGb] = useState('5');
  const [budgetDollars, setBudgetDollars] = useState('2.00');
  const [inputFile, setInputFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deployMessage, setDeployMessage] = useState<string | null>(null);
  const [deployError, setDeployError] = useState<string | null>(null);

  const loadOffers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const filters: OfferFilters = {};
      const parsedCpu = Number.parseInt(minCpu, 10);
      if (Number.isFinite(parsedCpu) && parsedCpu > 0) {
        filters.minCpuCores = parsedCpu;
      }
      const parsedRamGb = Number.parseInt(minRamGb, 10);
      if (Number.isFinite(parsedRamGb) && parsedRamGb > 0) {
        filters.minRamMb = parsedRamGb * 1024;
      }
      const parsedGpu = Number.parseInt(minGpu, 10);
      if (Number.isFinite(parsedGpu) && parsedGpu >= 0 && minGpu !== '') {
        filters.minGpuCount = parsedGpu;
      }
      const parsedPrice = Number.parseFloat(maxHourlyDollars);
      if (Number.isFinite(parsedPrice) && parsedPrice > 0) {
        filters.maxPricePerHourCents = Math.round(parsedPrice * 100);
      }

      const data = await listOffers(filters);
      setOffers(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not load offers from @compute/api.',
      );
    } finally {
      setLoading(false);
    }
  }, [minCpu, minRamGb, minGpu, maxHourlyDollars]);

  useEffect(() => {
    void loadOffers();
  }, [loadOffers]);

  function openDeployModal(offer: ResourceOfferDto): void {
    setSelectedOffer(offer);
    setCpuLimit(String(Math.min(2, offer.cpuCoresAllocated)));
    setRamLimitMb(String(Math.min(1024, offer.ramMbAllocated)));
    setDiskLimitGb(String(Math.min(10, offer.diskGbAllocated)));
    setDeployMessage(null);
    setDeployError(null);
    setInputFile(null);
  }

  async function fileToBase64(file: File): Promise<string> {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }
    return btoa(binary);
  }

  async function handleSubmitJob(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!selectedOffer || !accessToken) {
      return;
    }
    setSubmitting(true);
    setDeployError(null);
    setDeployMessage(null);

    try {
      const command = parseCommandLine(commandText);
      const maxBudgetCents = Math.round(Number.parseFloat(budgetDollars) * 100);

      const job = await submitJob(accessToken, {
        offerId: selectedOffer.id,
        imageRef: imageRef.trim(),
        command,
        cpuCoresLimit: Number.parseInt(cpuLimit, 10),
        ramMbLimit: Number.parseInt(ramLimitMb, 10),
        diskGbLimit: Number.parseInt(diskLimitGb, 10),
        gpuCountLimit: selectedOffer.gpuCountAllocated > 0 ? 1 : 0,
        timeoutSec: 1800,
        maxBudgetCents,
        idempotencyKey: `ui-job-${crypto.randomUUID()}`,
      });

      if (inputFile) {
        const contentBase64 = await fileToBase64(inputFile);
        await uploadJobArtifact(accessToken, job.id, {
          fileName: inputFile.name.replace(/[^a-zA-Z0-9._-]/g, '_'),
          contentType: inputFile.type || 'application/octet-stream',
          contentBase64,
        });
      }

      await refreshWallet();
      setDeployMessage(`Job ${job.id.slice(0, 8)} queued with escrow hold.`);
    } catch (err) {
      setDeployError(err instanceof ApiClientError ? err.message : 'Failed to submit job');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-slate-800 bg-gradient-to-br from-surface-900 via-surface-900 to-emerald-950/30 p-6 sm:p-8">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-center">
          <div className="space-y-2">
            <p className="font-mono text-xs uppercase tracking-widest text-emerald-400">
              Distributed Compute Marketplace
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Rent Verified Provider Nodes On Demand
            </h1>
            <p className="max-w-2xl text-sm text-slate-300">
              Browse live CPU and GPU capacity published by enrolled workers. Pay only for billed
              seconds from escrow with fenced execution guarantees.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            {!user && (
              <Link
                href="/auth"
                className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                Create Account
              </Link>
            )}
            {user?.role === 'CONSUMER' && (
              <Link
                href="/jobs"
                className="rounded-lg border border-slate-700 bg-surface-800 px-4 py-2 text-sm font-medium text-white transition hover:border-slate-600"
              >
                View Jobs & Wallet
              </Link>
            )}
            {user?.role === 'PROVIDER' && (
              <Link
                href="/provider"
                className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-sm font-medium text-emerald-300 transition hover:bg-emerald-500/20"
              >
                Manage Workers & Offers
              </Link>
            )}
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-surface-900 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="space-y-1 text-xs text-slate-400">
            <span>Min CPU Cores</span>
            <input
              type="number"
              min="1"
              value={minCpu}
              onChange={(e) => setMinCpu(e.target.value)}
              placeholder="e.g. 2"
              className="w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-1.5 text-sm text-white outline-none focus:border-emerald-500"
            />
          </label>
          <label className="space-y-1 text-xs text-slate-400">
            <span>Min RAM (GB)</span>
            <input
              type="number"
              min="1"
              value={minRamGb}
              onChange={(e) => setMinRamGb(e.target.value)}
              placeholder="e.g. 4"
              className="w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-1.5 text-sm text-white outline-none focus:border-emerald-500"
            />
          </label>
          <label className="space-y-1 text-xs text-slate-400">
            <span>Min GPUs</span>
            <input
              type="number"
              min="0"
              value={minGpu}
              onChange={(e) => setMinGpu(e.target.value)}
              placeholder="0"
              className="w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-1.5 text-sm text-white outline-none focus:border-emerald-500"
            />
          </label>
          <label className="space-y-1 text-xs text-slate-400">
            <span>Max Price ($/hr)</span>
            <input
              type="number"
              min="0.01"
              step="0.01"
              value={maxHourlyDollars}
              onChange={(e) => setMaxHourlyDollars(e.target.value)}
              placeholder="e.g. 5.00"
              className="w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-1.5 text-sm text-white outline-none focus:border-emerald-500"
            />
          </label>
          <div className="flex items-end">
            <button
              type="button"
              onClick={() => void loadOffers()}
              className="w-full rounded-md bg-slate-800 px-4 py-1.5 text-sm font-medium text-white transition hover:bg-slate-700"
            >
              Refresh Offers
            </button>
          </div>
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
          {error} — Ensure `@compute/api` is running on port 4000.
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((item) => (
            <div
              key={item}
              className="h-52 animate-pulse rounded-xl border border-slate-800 bg-surface-900"
            />
          ))}
        </div>
      ) : offers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-700 bg-surface-900/60 p-10 text-center">
          <p className="text-base font-medium text-slate-200">No active compute offers match yet</p>
          <p className="mt-1 text-sm text-slate-400">
            Register a Provider account, enroll a worker, and publish an offer in the Provider
            Console.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {offers.map((offer) => (
            <article
              key={offer.id}
              className="flex flex-col justify-between rounded-xl border border-slate-800 bg-surface-900 p-5 transition hover:border-slate-700"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-base font-semibold text-white">{offer.title}</h2>
                  <StatusBadge status={offer.status} />
                </div>
                {offer.description && (
                  <p className="text-xs leading-relaxed text-slate-400">{offer.description}</p>
                )}
                <dl className="grid grid-cols-2 gap-2 rounded-lg border border-slate-800/80 bg-surface-950 p-3 font-mono text-xs">
                  <div>
                    <dt className="text-slate-500">CPU</dt>
                    <dd className="text-slate-200">{offer.cpuCoresAllocated} vCPU</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">RAM</dt>
                    <dd className="text-slate-200">{formatRamMb(offer.ramMbAllocated)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">DISK</dt>
                    <dd className="text-slate-200">{offer.diskGbAllocated} GB</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">GPU</dt>
                    <dd className="text-slate-200">{offer.gpuCountAllocated} GPU</dd>
                  </div>
                </dl>
              </div>

              <div className="mt-5 flex items-center justify-between border-t border-slate-800 pt-4">
                <div>
                  <span className="font-mono text-lg font-bold text-emerald-300">
                    {formatCents(offer.pricePerHourCents)}
                  </span>
                  <span className="text-xs text-slate-400"> / hr</span>
                </div>
                {user?.role === 'CONSUMER' ? (
                  <button
                    type="button"
                    onClick={() => openDeployModal(offer)}
                    className="rounded-md bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
                  >
                    Deploy Job
                  </button>
                ) : (
                  <Link
                    href="/auth"
                    className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-600 hover:text-white"
                  >
                    Sign in as Consumer
                  </Link>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {selectedOffer && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-700 bg-surface-900 p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-semibold text-white">
                  Deploy Job on {selectedOffer.title}
                </h3>
                <p className="text-xs text-slate-400">
                  Rate: {formatCents(selectedOffer.pricePerHourCents)}/hr
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOffer(null)}
                className="rounded-md px-2 py-1 text-sm text-slate-400 hover:bg-surface-800 hover:text-white"
              >
                Close
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitJob(e)} className="mt-4 space-y-3">
              <label className="block space-y-1 text-xs text-slate-300">
                <span>Runtime / Image Reference</span>
                <input
                  required
                  value={imageRef}
                  onChange={(e) => setImageRef(e.target.value)}
                  className="w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-2 font-mono text-sm text-white outline-none focus:border-emerald-500"
                />
              </label>

              <label className="block space-y-1 text-xs text-slate-300">
                <span>Command (supports quotes, e.g. node -e &quot;console.log(&apos;hi&apos;)&quot;)</span>
                <input
                  required
                  value={commandText}
                  onChange={(e) => setCommandText(e.target.value)}
                  className="w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-2 font-mono text-sm text-white outline-none focus:border-emerald-500"
                />
              </label>

              <label className="block space-y-1 text-xs text-slate-300">
                <span>Optional Input File (placed in worker job folder)</span>
                <input
                  type="file"
                  onChange={(e) => setInputFile(e.target.files?.[0] ?? null)}
                  className="w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-1.5 text-xs text-slate-300"
                />
              </label>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <label className="space-y-1 text-xs text-slate-300">
                  <span>CPU</span>
                  <input
                    type="number"
                    min="1"
                    max={selectedOffer.cpuCoresAllocated}
                    value={cpuLimit}
                    onChange={(e) => setCpuLimit(e.target.value)}
                    className="w-full rounded-md border border-slate-700 bg-surface-950 px-2.5 py-1.5 font-mono text-sm text-white"
                  />
                </label>
                <label className="space-y-1 text-xs text-slate-300">
                  <span>RAM (MB)</span>
                  <input
                    type="number"
                    min="128"
                    max={selectedOffer.ramMbAllocated}
                    value={ramLimitMb}
                    onChange={(e) => setRamLimitMb(e.target.value)}
                    className="w-full rounded-md border border-slate-700 bg-surface-950 px-2.5 py-1.5 font-mono text-sm text-white"
                  />
                </label>
                <label className="space-y-1 text-xs text-slate-300">
                  <span>Disk (GB)</span>
                  <input
                    type="number"
                    min="1"
                    max={selectedOffer.diskGbAllocated}
                    value={diskLimitGb}
                    onChange={(e) => setDiskLimitGb(e.target.value)}
                    className="w-full rounded-md border border-slate-700 bg-surface-950 px-2.5 py-1.5 font-mono text-sm text-white"
                  />
                </label>
                <label className="space-y-1 text-xs text-slate-300">
                  <span>Max Budget ($)</span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={budgetDollars}
                    onChange={(e) => setBudgetDollars(e.target.value)}
                    className="w-full rounded-md border border-slate-700 bg-surface-950 px-2.5 py-1.5 font-mono text-sm text-white"
                  />
                </label>
              </div>

              {deployError && (
                <p className="rounded-md border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200">
                  {deployError}
                </p>
              )}
              {deployMessage && (
                <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs text-emerald-200">
                  {deployMessage}{' '}
                  <Link href="/jobs" className="underline">
                    View in Jobs & Wallet
                  </Link>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedOffer(null)}
                  className="rounded-md border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-surface-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                >
                  {submitting ? 'Submitting...' : 'Hold Escrow & Queue Job'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
