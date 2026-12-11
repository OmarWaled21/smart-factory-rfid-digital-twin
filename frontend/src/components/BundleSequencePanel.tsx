'use client';

import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileBadge2,
  GitBranch,
  Layers,
  PlayCircle,
  ShieldCheck,
} from 'lucide-react';
import type {
  BundleRecord,
  BundleStageStatus,
  StageCode,
} from '@/types/factory';
import { formatDP } from '@/utils/efficiency';

export interface BundleSequencePanelProps {
  bundles: BundleRecord[];
  onBypassStage: (bundleId: string, stageCode: StageCode) => Promise<void>;
  onOpenDpp: (orderId: string) => void;
  isBusy: boolean;
}

const STAGE_STATUS_META: Record<
  BundleStageStatus,
  { label: string; classes: string }
> = {
  completed: {
    label: 'completed',
    classes: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
  bypassed: {
    label: 'bypassed',
    classes: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300',
  },
  active: {
    label: 'active',
    classes: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  },
  pending: {
    label: 'pending',
    classes: 'border-slate-700 bg-slate-800/70 text-slate-400',
  },
  skipped: {
    label: 'skipped',
    classes: 'border-rose-500/50 bg-rose-500/20 text-rose-300',
  },
};

function StageStatusIcon({ status }: { status: BundleStageStatus }) {
  switch (status) {
    case 'completed':
      return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />;
    case 'bypassed':
      return <ShieldCheck className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />;
    case 'active':
      return <PlayCircle className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />;
    case 'pending':
      return <Clock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />;
    case 'skipped':
      return <AlertTriangle className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />;
  }
}

export function BundleSequencePanel({
  bundles,
  onBypassStage,
  onOpenDpp,
  isBusy,
}: BundleSequencePanelProps) {
  return (
    <section
      aria-label="Bundle Sequence Progression"
      className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/70 p-4 shadow-lg"
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-400">
            <Layers className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-wide text-slate-100 uppercase">
              Bundle Sequence &amp; Bypass Control
            </h2>
            <p className="text-xs text-slate-400">
              Stage-by-stage lot progression, rework passes, and supervisor overrides
            </p>
          </div>
        </div>
        <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-xs text-slate-300">
          {bundles.length} active bundles
        </span>
      </div>

      <div className="space-y-3">
        {bundles.map((bundle) => {
          const hasSkipped = bundle.stages.some((s) => s.status === 'skipped');

          return (
            <article
              key={bundle.bundle_id}
              data-testid={`bundle-card-${bundle.bundle_id}`}
              className={`rounded-xl border p-3.5 transition ${
                hasSkipped
                  ? 'border-rose-500/40 bg-slate-950/90'
                  : 'border-slate-800 bg-slate-950/60'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-bold text-slate-100">
                    {bundle.bundle_id}
                  </span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                    {bundle.style_code}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                    <GitBranch className="h-3 w-3 text-cyan-400" aria-hidden="true" />
                    Pass #{bundle.pass_number}
                    {bundle.pass_number > 1 ? ' (Rework)' : ''}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-slate-400">
                    {bundle.piece_count} pcs | {formatDP(bundle.defective_pieces, bundle.piece_count)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenDpp(bundle.order_id)}
                    className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/10 px-2 py-1 text-[11px] font-semibold text-cyan-300 transition hover:bg-cyan-500/20"
                  >
                    <FileBadge2 className="h-3 w-3" aria-hidden="true" />
                    DPP {bundle.order_id}
                  </button>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
                {bundle.stages.map((stage) => {
                  const meta = STAGE_STATUS_META[stage.status];
                  return (
                    <div
                      key={`${bundle.bundle_id}-${stage.stage_code}`}
                      className="flex flex-col justify-between rounded-lg border border-slate-800 bg-slate-900/70 p-2.5"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-mono text-[11px] font-semibold text-slate-200">
                            {stage.stage_code}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${meta.classes}`}
                          >
                            <StageStatusIcon status={stage.status} />
                            {meta.label}
                          </span>
                        </div>
                        <div className="mt-1 truncate text-[11px] text-slate-400">
                          {stage.stage_label}
                        </div>
                        {stage.operator_name && (
                          <div className="mt-0.5 truncate text-[10px] text-slate-500">
                            {stage.operator_name}
                          </div>
                        )}
                        {stage.bypass_reason && (
                          <div className="mt-0.5 truncate text-[10px] text-cyan-400">
                            {stage.bypass_reason}
                          </div>
                        )}
                      </div>

                      {stage.status === 'skipped' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          data-testid={`bypass-btn-${bundle.bundle_id}-${stage.stage_code}`}
                          onClick={() => void onBypassStage(bundle.bundle_id, stage.stage_code)}
                          className="mt-2 inline-flex w-full items-center justify-center gap-1 rounded-md border border-amber-400/50 bg-amber-500/20 px-2 py-1 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500/30 disabled:opacity-50"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          Supervisor Bypass
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
