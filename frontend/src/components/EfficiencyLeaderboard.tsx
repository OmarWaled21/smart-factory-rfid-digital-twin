'use client';

import {
  AlertTriangle,
  Award,
  Building2,
  CheckCircle2,
} from 'lucide-react';
import type {
  HallEfficiencySummary,
  WorkerEfficiencyRow,
  WorkerStatus,
} from '@/types/factory';
import { formatCycleDuration } from '@/utils/efficiency';

export interface EfficiencyLeaderboardProps {
  workers: WorkerEfficiencyRow[];
  halls: HallEfficiencySummary[];
}

function StatusPill({ status }: { status: WorkerStatus }) {
  if (status === 'slow') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-rose-300">
        <AlertTriangle className="h-3 w-3 text-rose-400" aria-hidden="true" />
        slow
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-emerald-300">
      <CheckCircle2 className="h-3 w-3 text-emerald-400" aria-hidden="true" />
      normal
    </span>
  );
}

export function EfficiencyLeaderboard({
  workers,
  halls,
}: EfficiencyLeaderboardProps) {
  const sortedWorkers = [...workers].sort(
    (a, b) => b.efficiency_pct - a.efficiency_pct,
  );

  return (
    <section
      aria-label="Worker and Hall Efficiency Leaderboard"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 shadow-lg"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
            <Award className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-wide text-slate-100 uppercase">
              Worker &amp; Hall Efficiency Leaderboard
            </h2>
            <p className="text-xs text-slate-400">
              Real-time piecewise productivity tracking (slow threshold &lt; 85%)
            </p>
          </div>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        {halls.map((hall) => (
          <div
            key={hall.hall_id}
            className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3"
          >
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300">
                <Building2 className="h-4 w-4 text-cyan-400" aria-hidden="true" />
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-100">
                  {hall.hall_name}
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  {hall.active_stations}/{hall.total_stations} stations active |{' '}
                  {hall.throughput_pieces_per_hour} pcs/hr
                </div>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1">
              <span className="font-mono text-sm font-bold text-slate-100">
                {hall.avg_efficiency_pct.toFixed(1)}%
              </span>
              <StatusPill status={hall.status} />
            </div>
          </div>
        ))}
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-800">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800 bg-slate-950/90 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              <th className="px-3 py-2.5">Rank</th>
              <th className="px-3 py-2.5">Operator</th>
              <th className="px-3 py-2.5">Hall / Stage</th>
              <th className="px-3 py-2.5">Pieces</th>
              <th className="px-3 py-2.5">Avg Cycle</th>
              <th className="px-3 py-2.5">Efficiency</th>
              <th className="px-3 py-2.5">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80 bg-slate-950/40">
            {sortedWorkers.map((worker, index) => (
              <tr key={worker.worker_id} className="hover:bg-slate-900/60">
                <td className="px-3 py-2.5 font-mono text-slate-400">
                  #{index + 1}
                </td>
                <td className="px-3 py-2.5">
                  <div className="font-medium text-slate-100">{worker.name}</div>
                  <div className="font-mono text-[11px] text-slate-500">
                    {worker.worker_id} | {worker.card_uid}
                  </div>
                </td>
                <td className="px-3 py-2.5 font-mono text-slate-300">
                  {worker.hall_id} | {worker.stage_code}
                </td>
                <td className="px-3 py-2.5 font-mono text-slate-200">
                  {worker.pieces_completed}
                </td>
                <td className="px-3 py-2.5 font-mono text-slate-300">
                  {formatCycleDuration(worker.avg_cycle_seconds)}
                </td>
                <td className="px-3 py-2.5 font-mono font-bold text-slate-100">
                  {worker.efficiency_pct.toFixed(1)}%
                </td>
                <td className="px-3 py-2.5">
                  <StatusPill status={worker.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
