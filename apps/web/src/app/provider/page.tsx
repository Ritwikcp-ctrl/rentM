'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import type { DiskOfferDto, ResourceOfferDto, WorkerSummaryDto } from '@compute/shared-types';
import { StatusBadge } from '../../components/StatusBadge';
import {
  ApiClientError,
  createDiskOffer,
  createOffer,
  listMyDiskOffers,
  listMyOffers,
  listWorkers,
  registerWorker,
  updateDiskOffer,
  updateOffer,
} from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';
import { formatCents, formatRamMb, formatTimestamp } from '../../lib/format';

export default function ProviderConsolePage(): React.JSX.Element {
  const { user, accessToken, wallet, refreshWallet } = useAuth();
  const [workers, setWorkers] = useState<WorkerSummaryDto[]>([]);
  const [offers, setOffers] = useState<ResourceOfferDto[]>([]);
  const [diskOffers, setDiskOffers] = useState<DiskOfferDto[]>([]);
  const [workerName, setWorkerName] = useState('');
  const [enrollmentToken, setEnrollmentToken] = useState<string | null>(null);

  const [selectedWorkerId, setSelectedWorkerId] = useState('');
  const [offerTitle, setOfferTitle] = useState('CPU/RAM Compute Node');
  const [cpuCores, setCpuCores] = useState('4');
  const [ramMb, setRamMb] = useState('8192');
  const [diskGb, setDiskGb] = useState('50');
  const [priceDollars, setPriceDollars] = useState('2.50');

  const [diskOfferTitle, setDiskOfferTitle] = useState('10 GB ext4 SFTP Slice');
  const [diskSliceGb, setDiskSliceGb] = useState('10');
  const [diskPriceDollars, setDiskPriceDollars] = useState('0.25');

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadConsole = useCallback(async () => {
    if (!accessToken || user?.role !== 'PROVIDER') {
      return;
    }
    try {
      const [workerRows, offerRows, diskOfferRows] = await Promise.all([
        listWorkers(accessToken),
        listMyOffers(accessToken),
        listMyDiskOffers(accessToken),
      ]);
      setWorkers(workerRows);
      setOffers(offerRows);
      setDiskOffers(diskOfferRows);
      if (workerRows[0] && !selectedWorkerId) {
        setSelectedWorkerId(workerRows[0].id);
      }
      await refreshWallet();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not fetch provider data');
    }
  }, [accessToken, user?.role, selectedWorkerId, refreshWallet]);

  useEffect(() => {
    void loadConsole();
  }, [loadConsole]);

  async function handleCreateWorker(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!accessToken) {
      return;
    }
    setError(null);
    setMessage(null);
    try {
      const created = await registerWorker(accessToken, { name: workerName.trim() });
      setEnrollmentToken(created.enrollmentToken);
      setWorkerName('');
      setSelectedWorkerId(created.worker.id);
      await loadConsole();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to register worker');
    }
  }

  async function handleCreateOffer(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!accessToken || !selectedWorkerId) {
      return;
    }
    setError(null);
    setMessage(null);
    try {
      const offer = await createOffer(accessToken, {
        workerId: selectedWorkerId,
        title: offerTitle.trim(),
        cpuCoresAllocated: Number.parseInt(cpuCores, 10),
        ramMbAllocated: Number.parseInt(ramMb, 10),
        diskGbAllocated: Number.parseInt(diskGb, 10),
        gpuCountAllocated: 0,
        pricePerHourCents: Math.round(Number.parseFloat(priceDollars) * 100),
        minDurationSec: 60,
        maxDurationSec: 86400,
      });
      setMessage(`Published compute offer "${offer.title}" (${formatCents(offer.pricePerHourCents)}/hr).`);
      await loadConsole();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to publish offer');
    }
  }

  async function handleCreateDiskOffer(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!accessToken || !selectedWorkerId) {
      return;
    }
    setError(null);
    setMessage(null);
    try {
      const offer = await createDiskOffer(accessToken, {
        workerId: selectedWorkerId,
        title: diskOfferTitle.trim(),
        diskGbAllocated: Number.parseInt(diskSliceGb, 10),
        pricePerHourCents: Math.round(Number.parseFloat(diskPriceDollars) * 100),
        minDurationSec: 3600,
        maxDurationSec: 2592000,
      });
      setMessage(
        `Published disk-slice offer "${offer.title}" (${offer.diskGbAllocated} GB at ${formatCents(offer.pricePerHourCents)}/hr).`,
      );
      await loadConsole();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to publish disk offer');
    }
  }

  async function handleToggleOfferStatus(
    offerId: string,
    nextStatus: 'ACTIVE' | 'PAUSED' | 'ARCHIVED',
  ): Promise<void> {
    if (!accessToken) {
      return;
    }
    setError(null);
    try {
      await updateOffer(accessToken, offerId, { status: nextStatus });
      await loadConsole();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update offer');
    }
  }

  async function handleToggleDiskOfferStatus(
    offerId: string,
    nextStatus: 'ACTIVE' | 'PAUSED' | 'ARCHIVED',
  ): Promise<void> {
    if (!accessToken) {
      return;
    }
    setError(null);
    try {
      await updateDiskOffer(accessToken, offerId, { status: nextStatus });
      await loadConsole();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update disk offer');
    }
  }

  if (!user || user.role !== 'PROVIDER') {
    return (
      <div className="rounded-xl border border-slate-800 bg-surface-900 p-8 text-center">
        <p className="text-base font-medium text-white">Provider access required</p>
        <p className="mt-1 text-sm text-slate-400">
          Sign in with a Provider account to enroll workers and publish disk or compute offers.
        </p>
        <Link
          href="/auth"
          className="mt-4 inline-block rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950"
        >
          Go to Sign In
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold text-white">Provider Console</h1>
          <p className="text-sm text-slate-400">
            Enroll worker nodes, monitor WireGuard heartbeats, and publish disk-slice or CPU/RAM
            offers.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void loadConsole()}
            className="rounded-md border border-slate-700 bg-surface-900 px-3 py-2 text-xs font-medium text-white hover:bg-surface-800"
          >
            Refresh
          </button>
          <div className="rounded-lg border border-slate-800 bg-surface-900 px-4 py-2 font-mono text-xs">
            <span className="text-slate-400">Earnings Balance: </span>
            <span className="font-bold text-emerald-300">
              {wallet ? formatCents(wallet.availableCents) : '$0.00'}
            </span>
          </div>
        </div>
      </div>

      {error && (
        <p className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-200">
          {error}
        </p>
      )}
      {message && (
        <p className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-200">
          {message}
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-800 bg-surface-900 p-5">
          <h2 className="text-base font-semibold text-white">1. Register Worker Node</h2>
          <form onSubmit={(e) => void handleCreateWorker(e)} className="mt-4 flex gap-2">
            <input
              required
              minLength={2}
              value={workerName}
              onChange={(e) => setWorkerName(e.target.value)}
              placeholder="e.g. storage-node-01"
              className="flex-1 rounded-md border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              className="rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Generate Token
            </button>
          </form>

          {enrollmentToken && (
            <div className="mt-4 space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
              <p className="text-xs font-semibold text-amber-200">
                Start your local agent with this one-time command:
              </p>
              <code className="block break-all rounded bg-surface-950 p-2 font-mono text-xs text-white">
                npm --workspace=@compute/agent run start -- --token {enrollmentToken}
              </code>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-800 bg-surface-900 p-5">
          <h2 className="text-base font-semibold text-white">2. Publish Disk Slice Offer</h2>
          <form onSubmit={(e) => void handleCreateDiskOffer(e)} className="mt-4 space-y-3">
            <label className="block space-y-1 text-xs text-slate-300">
              <span>Target Worker</span>
              <select
                required
                value={selectedWorkerId}
                onChange={(e) => setSelectedWorkerId(e.target.value)}
                className="w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-white"
              >
                <option value="">Select worker...</option>
                {workers.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.status})
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs text-slate-300">
              <span>Disk Offer Title</span>
              <input
                required
                value={diskOfferTitle}
                onChange={(e) => setDiskOfferTitle(e.target.value)}
                className="w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-white"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 text-xs text-slate-300">
                <span>Capacity (GB)</span>
                <input
                  type="number"
                  min="1"
                  value={diskSliceGb}
                  onChange={(e) => setDiskSliceGb(e.target.value)}
                  className="w-full rounded-md border border-slate-700 bg-surface-950 px-2.5 py-1.5 font-mono text-sm text-white"
                />
              </label>
              <label className="space-y-1 text-xs text-slate-300">
                <span>$/hr</span>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={diskPriceDollars}
                  onChange={(e) => setDiskPriceDollars(e.target.value)}
                  className="w-full rounded-md border border-slate-700 bg-surface-950 px-2.5 py-1.5 font-mono text-sm text-white"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={!selectedWorkerId}
              className="rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              Publish Disk Offer
            </button>
          </form>
        </section>

        <section className="rounded-xl border border-slate-800 bg-surface-900 p-5">
          <h2 className="text-base font-semibold text-white">3. Publish CPU/RAM Offer</h2>
          <form onSubmit={(e) => void handleCreateOffer(e)} className="mt-4 space-y-3">
            <label className="block space-y-1 text-xs text-slate-300">
              <span>Offer Title</span>
              <input
                required
                value={offerTitle}
                onChange={(e) => setOfferTitle(e.target.value)}
                className="w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-white"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 text-xs text-slate-300">
                <span>CPU</span>
                <input
                  type="number"
                  min="1"
                  value={cpuCores}
                  onChange={(e) => setCpuCores(e.target.value)}
                  className="w-full rounded-md border border-slate-700 bg-surface-950 px-2.5 py-1.5 font-mono text-sm text-white"
                />
              </label>
              <label className="space-y-1 text-xs text-slate-300">
                <span>RAM MB</span>
                <input
                  type="number"
                  min="256"
                  value={ramMb}
                  onChange={(e) => setRamMb(e.target.value)}
                  className="w-full rounded-md border border-slate-700 bg-surface-950 px-2.5 py-1.5 font-mono text-sm text-white"
                />
              </label>
              <label className="space-y-1 text-xs text-slate-300">
                <span>Disk GB</span>
                <input
                  type="number"
                  min="1"
                  value={diskGb}
                  onChange={(e) => setDiskGb(e.target.value)}
                  className="w-full rounded-md border border-slate-700 bg-surface-950 px-2.5 py-1.5 font-mono text-sm text-white"
                />
              </label>
              <label className="space-y-1 text-xs text-slate-300">
                <span>$/hr</span>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={priceDollars}
                  onChange={(e) => setPriceDollars(e.target.value)}
                  className="w-full rounded-md border border-slate-700 bg-surface-950 px-2.5 py-1.5 font-mono text-sm text-white"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={!selectedWorkerId}
              className="rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              Publish Compute Offer
            </button>
          </form>
        </section>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-white">Your Workers</h2>
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-surface-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">WireGuard Tunnel</th>
                <th className="px-4 py-3">Reported Hardware</th>
                <th className="px-4 py-3">Last Heartbeat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono">
              {workers.map((worker) => (
                <tr key={worker.id} className="text-slate-200">
                  <td className="px-4 py-3 font-sans font-medium">{worker.name}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={worker.status} />
                    {worker.missedHeartbeats > 0 && (
                      <span className="ml-2 text-rose-300">({worker.missedHeartbeats} missed)</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-300">
                    {worker.wgTunnelIp ?? 'Not reported'}
                  </td>
                  <td className="px-4 py-3">
                    {worker.hardwareSpec
                      ? `${worker.hardwareSpec.cpuCores}c · ${formatRamMb(worker.hardwareSpec.ramTotalMb)} · ${worker.hardwareSpec.diskAvailableGb}GB free · ${worker.hardwareSpec.supportsGvisor ? 'gVisor' : 'no-runsc'}`
                      : 'Awaiting heartbeat'}
                  </td>
                  <td className="px-4 py-3 text-slate-400">
                    {formatTimestamp(worker.lastHeartbeatAt)}
                  </td>
                </tr>
              ))}
              {workers.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                    No workers registered yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-white">Your Disk Slice Offers</h2>
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-surface-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="px-4 py-3">Title</th>
                <th className="px-4 py-3">Capacity</th>
                <th className="px-4 py-3">Price</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono">
              {diskOffers.map((offer) => (
                <tr key={offer.id} className="text-slate-200">
                  <td className="px-4 py-3 font-sans font-medium">{offer.title}</td>
                  <td className="px-4 py-3">{offer.diskGbAllocated} GB ext4</td>
                  <td className="px-4 py-3 text-emerald-300">
                    {formatCents(offer.pricePerHourCents)}/hr
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={offer.status} />
                  </td>
                  <td className="px-4 py-3 text-right font-sans">
                    <div className="flex justify-end gap-2">
                      {offer.status === 'ACTIVE' && (
                        <button
                          type="button"
                          onClick={() => void handleToggleDiskOfferStatus(offer.id, 'PAUSED')}
                          className="rounded border border-amber-500/40 px-2.5 py-1 text-xs text-amber-300 hover:bg-amber-500/10"
                        >
                          Pause
                        </button>
                      )}
                      {offer.status === 'PAUSED' && (
                        <button
                          type="button"
                          onClick={() => void handleToggleDiskOfferStatus(offer.id, 'ACTIVE')}
                          className="rounded border border-emerald-500/40 px-2.5 py-1 text-xs text-emerald-300 hover:bg-emerald-500/10"
                        >
                          Activate
                        </button>
                      )}
                      {offer.status !== 'ARCHIVED' && (
                        <button
                          type="button"
                          onClick={() => void handleToggleDiskOfferStatus(offer.id, 'ARCHIVED')}
                          className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-400 hover:bg-surface-800"
                        >
                          Archive
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {diskOffers.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                    No disk slice offers published yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-white">Your Compute Offers</h2>
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-surface-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="px-4 py-3">Title</th>
                <th className="px-4 py-3">Capacity</th>
                <th className="px-4 py-3">Price</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono">
              {offers.map((offer) => (
                <tr key={offer.id} className="text-slate-200">
                  <td className="px-4 py-3 font-sans font-medium">{offer.title}</td>
                  <td className="px-4 py-3">
                    {offer.cpuCoresAllocated}c · {formatRamMb(offer.ramMbAllocated)} ·{' '}
                    {offer.diskGbAllocated}GB
                  </td>
                  <td className="px-4 py-3 text-emerald-300">
                    {formatCents(offer.pricePerHourCents)}/hr
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={offer.status} />
                  </td>
                  <td className="px-4 py-3 text-right font-sans">
                    <div className="flex justify-end gap-2">
                      {offer.status === 'ACTIVE' && (
                        <button
                          type="button"
                          onClick={() => void handleToggleOfferStatus(offer.id, 'PAUSED')}
                          className="rounded border border-amber-500/40 px-2.5 py-1 text-xs text-amber-300 hover:bg-amber-500/10"
                        >
                          Pause
                        </button>
                      )}
                      {offer.status === 'PAUSED' && (
                        <button
                          type="button"
                          onClick={() => void handleToggleOfferStatus(offer.id, 'ACTIVE')}
                          className="rounded border border-emerald-500/40 px-2.5 py-1 text-xs text-emerald-300 hover:bg-emerald-500/10"
                        >
                          Activate
                        </button>
                      )}
                      {offer.status !== 'ARCHIVED' && (
                        <button
                          type="button"
                          onClick={() => void handleToggleOfferStatus(offer.id, 'ARCHIVED')}
                          className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-400 hover:bg-surface-800"
                        >
                          Archive
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {offers.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                    No compute offers published yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
