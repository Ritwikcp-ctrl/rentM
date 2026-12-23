'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import type { DiskSliceLeaseDto, JobDetailDto, JobDto } from '@compute/shared-types';
import { StatusBadge } from '../../components/StatusBadge';
import {
  ApiClientError,
  cancelJob,
  depositFunds,
  downloadJobArtifactBlob,
  getJobDetail,
  listDiskLeases,
  listJobs,
  listTransactions,
  terminateDiskSlice,
  type WalletTransactionDto,
} from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';
import { formatBytes, formatCents, formatTimestamp } from '../../lib/format';

export default function JobsAndWalletPage(): React.JSX.Element {
  const { user, accessToken, wallet, refreshWallet } = useAuth();
  const [jobs, setJobs] = useState<JobDto[]>([]);
  const [diskLeases, setDiskLeases] = useState<DiskSliceLeaseDto[]>([]);
  const [selectedJob, setSelectedJob] = useState<JobDetailDto | null>(null);
  const [transactions, setTransactions] = useState<WalletTransactionDto[]>([]);
  const [depositDollars, setDepositDollars] = useState('25.00');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [depositing, setDepositing] = useState(false);

  const loadDashboard = useCallback(async () => {
    if (!accessToken || user?.role !== 'CONSUMER') {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [jobRows, leaseRows, txRows] = await Promise.all([
        listJobs(accessToken),
        listDiskLeases(accessToken),
        listTransactions(accessToken),
      ]);
      setJobs(jobRows);
      setDiskLeases(leaseRows);
      setTransactions(txRows);
      await refreshWallet();
      if (selectedJob) {
        const refreshed = await getJobDetail(accessToken, selectedJob.id);
        setSelectedJob(refreshed);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load consumer dashboard');
    } finally {
      setLoading(false);
    }
  }, [accessToken, user?.role, refreshWallet, selectedJob]);

  useEffect(() => {
    void loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, user?.role]);

  async function handleInspectJob(jobId: string): Promise<void> {
    if (!accessToken) {
      return;
    }
    setError(null);
    try {
      const detail = await getJobDetail(accessToken, jobId);
      setSelectedJob(detail);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not fetch job details');
    }
  }

  async function handleCancelJob(jobId: string): Promise<void> {
    if (!accessToken) {
      return;
    }
    setError(null);
    try {
      await cancelJob(accessToken, jobId);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not cancel job');
    }
  }

  async function handleTerminateDiskLease(leaseId: string): Promise<void> {
    if (!accessToken) {
      return;
    }
    setError(null);
    try {
      await terminateDiskSlice(accessToken, leaseId);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not terminate disk lease');
    }
  }

  async function handleDownloadArtifact(
    jobId: string,
    artifactId: string,
    fileName: string,
  ): Promise<void> {
    if (!accessToken) {
      return;
    }
    try {
      const blob = await downloadJobArtifactBlob(accessToken, jobId, artifactId);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Artifact download failed');
    }
  }

  async function handleDeposit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!accessToken) {
      return;
    }
    setDepositing(true);
    setError(null);
    try {
      const amountCents = Math.round(Number.parseFloat(depositDollars) * 100);
      await depositFunds(accessToken, {
        amountCents,
        idempotencyKey: `ui-dep-${crypto.randomUUID()}`,
        description: 'Marketplace wallet top-up',
      });
      await loadDashboard();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Deposit failed');
    } finally {
      setDepositing(false);
    }
  }

  if (!user || user.role !== 'CONSUMER') {
    return (
      <div className="rounded-xl border border-slate-800 bg-surface-900 p-8 text-center">
        <p className="text-base font-medium text-white">Consumer access required</p>
        <p className="mt-1 text-sm text-slate-400">
          Sign in with a Consumer account to manage escrow funds and view submitted jobs.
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
          <h1 className="text-2xl font-bold text-white">Jobs & Wallet</h1>
          <p className="text-sm text-slate-400">
            Manage available balance, escrow holds, execution output, and artifacts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadDashboard()}
          className="rounded-md border border-slate-700 bg-surface-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-surface-800"
        >
          Refresh
        </button>
      </div>

      {error && (
        <p className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-200">
          {error}
        </p>
      )}

      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-surface-900 p-5">
          <p className="text-xs uppercase tracking-wider text-slate-400">Available Balance</p>
          <p className="mt-2 font-mono text-2xl font-bold text-emerald-300">
            {wallet ? formatCents(wallet.availableCents) : '$0.00'}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-surface-900 p-5">
          <p className="text-xs uppercase tracking-wider text-slate-400">Held in Escrow</p>
          <p className="mt-2 font-mono text-2xl font-bold text-amber-300">
            {wallet ? formatCents(wallet.heldCents) : '$0.00'}
          </p>
        </div>
        <form
          onSubmit={(e) => void handleDeposit(e)}
          className="flex flex-col justify-between rounded-xl border border-slate-800 bg-surface-900 p-5"
        >
          <label className="text-xs uppercase tracking-wider text-slate-400">
            Top Up Wallet ($)
            <input
              type="number"
              min="1"
              step="0.01"
              value={depositDollars}
              onChange={(e) => setDepositDollars(e.target.value)}
              className="mt-2 w-full rounded-md border border-slate-700 bg-surface-950 px-3 py-1.5 font-mono text-sm text-white"
            />
          </label>
          <button
            type="submit"
            disabled={depositing}
            className="mt-3 rounded-md bg-emerald-500 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            {depositing ? 'Depositing...' : 'Deposit Funds'}
          </button>
        </form>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-white">Disk Slice Leases</h2>
        {diskLeases.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-700 bg-surface-900/60 p-8 text-center text-sm text-slate-400">
            No disk slices leased yet. Browse the{' '}
            <Link href="/" className="text-emerald-400 underline">
              Marketplace
            </Link>{' '}
            to provision an ext4 SFTP slice.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-surface-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="px-4 py-3">Lease ID</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Usage / Quota</th>
                  <th className="px-4 py-3">SFTP Endpoint (WireGuard)</th>
                  <th className="px-4 py-3">Held / Charged</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono">
                {diskLeases.map((lease) => (
                  <tr key={lease.id} className="text-slate-200">
                    <td className="px-4 py-3">{lease.id.slice(0, 8)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={lease.status} />
                    </td>
                    <td className="px-4 py-3">
                      {formatBytes(lease.usedBytes)} / {formatBytes(lease.quotaBytes)}
                    </td>
                    <td className="px-4 py-3 text-emerald-300">
                      {lease.sftpHost && lease.sftpPort && lease.sftpUsername
                        ? `sftp -P ${lease.sftpPort} ${lease.sftpUsername}@${lease.sftpHost}`
                        : 'Pending provider mount'}
                    </td>
                    <td className="px-4 py-3">
                      {formatCents(lease.heldAmountCents)} / {formatCents(lease.grossAmountCents)}
                    </td>
                    <td className="px-4 py-3 text-right font-sans">
                      {(lease.status === 'PROVISIONING' || lease.status === 'ACTIVE') && (
                        <button
                          type="button"
                          onClick={() => void handleTerminateDiskLease(lease.id)}
                          className="rounded border border-rose-500/40 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-500/10"
                        >
                          Terminate
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-white">Submitted Jobs</h2>
        {loading ? (
          <div className="h-32 animate-pulse rounded-xl border border-slate-800 bg-surface-900" />
        ) : jobs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-700 bg-surface-900/60 p-8 text-center text-sm text-slate-400">
            No jobs submitted yet. Browse the{' '}
            <Link href="/" className="text-emerald-400 underline">
              Marketplace
            </Link>{' '}
            to launch your first job.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-surface-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="px-4 py-3">Job ID</th>
                  <th className="px-4 py-3">Command</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Max Budget</th>
                  <th className="px-4 py-3">Exit</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono">
                {jobs.map((job) => (
                  <tr key={job.id} className="text-slate-200">
                    <td className="px-4 py-3">{job.id.slice(0, 8)}</td>
                    <td className="max-w-xs truncate px-4 py-3">{job.command.join(' ')}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={job.status} />
                    </td>
                    <td className="px-4 py-3">{formatCents(job.maxBudgetCents)}</td>
                    <td className="px-4 py-3">{job.exitCode ?? '—'}</td>
                    <td className="px-4 py-3 text-slate-400">{formatTimestamp(job.createdAt)}</td>
                    <td className="px-4 py-3 text-right font-sans">
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => void handleInspectJob(job.id)}
                          className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-surface-800"
                        >
                          Inspect
                        </button>
                        {job.status === 'QUEUED' && (
                          <button
                            type="button"
                            onClick={() => void handleCancelJob(job.id)}
                            className="rounded border border-rose-500/40 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-500/10"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedJob && (
        <section className="space-y-4 rounded-xl border border-slate-700 bg-surface-900 p-5">
          <div className="flex items-start justify-between">
            <div>
              <h3 className="text-base font-semibold text-white">
                Job Detail — <span className="font-mono">{selectedJob.id}</span>
              </h3>
              <p className="mt-1 font-mono text-xs text-slate-400">
                {selectedJob.imageRef} · {selectedJob.command.join(' ')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedJob(null)}
              className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-surface-800 hover:text-white"
            >
              Close
            </button>
          </div>

          {selectedJob.billing && (
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-800 bg-surface-950 p-3 font-mono text-xs sm:grid-cols-5">
              <div>
                <span className="text-slate-500">Status</span>
                <p className="text-slate-200">{selectedJob.billing.status}</p>
              </div>
              <div>
                <span className="text-slate-500">Escrow Held</span>
                <p className="text-slate-200">
                  {formatCents(selectedJob.billing.heldAmountCents)}
                </p>
              </div>
              <div>
                <span className="text-slate-500">Gross Charged</span>
                <p className="text-emerald-300">
                  {formatCents(selectedJob.billing.grossAmountCents)}
                </p>
              </div>
              <div>
                <span className="text-slate-500">Platform Fee</span>
                <p className="text-slate-200">
                  {formatCents(selectedJob.billing.platformFeeCents)}
                </p>
              </div>
              <div>
                <span className="text-slate-500">Provider Net</span>
                <p className="text-slate-200">
                  {formatCents(selectedJob.billing.providerNetCents)}
                </p>
              </div>
            </div>
          )}

          <div className="space-y-1">
            <p className="text-xs font-medium text-slate-300">
              Runtime &amp; Integrity ({selectedJob.jobType})
            </p>
            <div className="rounded-lg border border-slate-800 bg-surface-950 p-3 font-mono text-xs text-slate-300">
              <p>
                Egress:{' '}
                {selectedJob.egressAllowlist.length === 0
                  ? 'DENY ALL'
                  : `ALLOWLIST (${selectedJob.egressAllowlist.join(', ')})`}
                {' · '}
                Redundancy: {selectedJob.redundancyCount}x
              </p>
              {selectedJob.verifiedOutputSha256 && (
                <p className="mt-1 text-emerald-300">
                  Verified SHA-256: {selectedJob.verifiedOutputSha256}
                </p>
              )}
              {selectedJob.assignments.map((a) => (
                <p key={a.id} className="mt-1 text-slate-400">
                  Assignment #{a.fencingToken}: {a.status} · runtime={a.runtimeUsed ?? 'pending'}
                  {a.outputSha256 ? ` · sha256=${a.outputSha256.slice(0, 12)}...` : ''}
                </p>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <p className="text-xs font-medium text-slate-300">Execution Output / Logs</p>
            <pre className="max-h-56 overflow-auto rounded-lg border border-slate-800 bg-surface-950 p-3 font-mono text-xs text-emerald-200">
              {selectedJob.outputSummary ??
                selectedJob.errorMessage ??
                'No output recorded yet.'}
            </pre>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-300">Artifacts ({selectedJob.artifacts.length})</p>
            {selectedJob.artifacts.length === 0 ? (
              <p className="text-xs text-slate-400">No artifacts attached to this job.</p>
            ) : (
              <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-surface-950">
                {selectedJob.artifacts.map((artifact) => (
                  <div
                    key={artifact.id}
                    className="flex items-center justify-between px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 font-mono">
                      <StatusBadge status={artifact.kind} />
                      <span className="text-slate-200">{artifact.fileName}</span>
                      {artifact.sizeBytes && (
                        <span className="text-slate-500">({artifact.sizeBytes} B)</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void handleDownloadArtifact(selectedJob.id, artifact.id, artifact.fileName)
                      }
                      className="rounded border border-slate-700 px-2.5 py-1 text-xs text-emerald-300 hover:bg-surface-800"
                    >
                      Download
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-white">Ledger Transactions</h2>
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-surface-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Available After</th>
                <th className="px-4 py-3">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono">
              {transactions.map((tx) => (
                <tr key={tx.id} className="text-slate-200">
                  <td className="px-4 py-3">{tx.type}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={tx.status} />
                  </td>
                  <td className="px-4 py-3">{formatCents(tx.amountCents)}</td>
                  <td className="px-4 py-3">{formatCents(tx.balanceAfterCents)}</td>
                  <td className="px-4 py-3 font-sans text-slate-400">{tx.description ?? '—'}</td>
                </tr>
              ))}
              {transactions.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                    No transactions recorded yet.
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
