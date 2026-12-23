'use client';

import React from 'react';

const STATUS_STYLES: Record<string, string> = {
  ONLINE: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  ACTIVE: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  COMPLETED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  QUEUED: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  PROVISIONING: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  ASSIGNED: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  RUNNING: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  BUSY: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  RELEASING: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  PENDING_ENROLLMENT: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  PAUSED: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  OFFLINE: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  DEGRADED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  ARCHIVED: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
  CANCELLED: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  TERMINATED: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  FAILED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  INPUT: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  OUTPUT: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  LOG: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
};

export function StatusBadge({ status }: { status: string }): React.JSX.Element {
  const style = STATUS_STYLES[status] ?? 'bg-slate-500/15 text-slate-300 border-slate-500/30';
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-xs font-medium tracking-wide ${style}`}
    >
      {status}
    </span>
  );
}
