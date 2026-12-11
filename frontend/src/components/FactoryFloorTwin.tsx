'use client';

import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Lock,
  Package,
  PowerOff,
  UserCheck,
  UserX,
} from 'lucide-react';
import type { StationNode, StationStatus } from '@/types/factory';
import { formatCycleDuration } from '@/utils/efficiency';

export interface FactoryFloorTwinProps {
  stations: StationNode[];
  selectedStationId: string;
  onSelectStation: (stationId: string) => void;
}

const STATUS_BADGE_MAP: Record<
  StationStatus,
  { label: string; classes: string; dotClass: string }
> = {
  busy: {
    label: 'busy',
    classes: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    dotClass: 'bg-amber-400',
  },
  online: {
    label: 'online',
    classes: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    dotClass: 'bg-emerald-400',
  },
  offline: {
    label: 'offline',
    classes: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
    dotClass: 'bg-rose-400',
  },
};

function getGaugeStrokeColor(efficiencyPct: number): string {
  if (efficiencyPct < 85) return 'text-rose-400';
  if (efficiencyPct >= 100) return 'text-emerald-400';
  return 'text-cyan-400';
}

function PiecewiseEfficiencyGauge({
  efficiencyPct,
  targetSeconds,
  elapsedSeconds,
}: {
  efficiencyPct: number;
  targetSeconds: number;
  elapsedSeconds: number;
}) {
  const clampedPct = Math.min(100, Math.max(0, (efficiencyPct / 130) * 100));
  const strokeColor = getGaugeStrokeColor(efficiencyPct);
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clampedPct / 100) * circumference;

  return (
    <div className="flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
      <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
        <svg
          viewBox="0 0 64 64"
          className="h-16 w-16 -rotate-90"
          aria-label={`Piecewise efficiency ${efficiencyPct.toFixed(1)} percent`}
        >
          <circle
            cx="32"
            cy="32"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth="5"
            className="text-slate-800"
          />
          <circle
            cx="32"
            cy="32"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className={strokeColor}
          />
        </svg>
        <span className="absolute text-xs font-bold tracking-tight text-slate-100">
          {efficiencyPct.toFixed(0)}%
        </span>
      </div>
      <div className="min-w-0 flex-1 text-xs">
        <div className="font-medium text-slate-300">Piecewise Efficiency</div>
        <div className="mt-0.5 font-mono text-[11px] text-slate-400">
          Target {formatCycleDuration(targetSeconds)} | Actual{' '}
          {formatCycleDuration(elapsedSeconds)}
        </div>
        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              efficiencyPct < 85
                ? 'bg-rose-500'
                : efficiencyPct >= 100
                  ? 'bg-emerald-500'
                  : 'bg-cyan-500'
            }`}
            style={{ width: `${clampedPct}%` }}
          />
        </div>
      </div>
    </div>
  );
}

export function FactoryFloorTwin({
  stations,
  selectedStationId,
  onSelectStation,
}: FactoryFloorTwinProps) {
  const orderedStations = [...stations].sort((a, b) => a.stage_order - b.stage_order);

  return (
    <section
      aria-label="Production Line Digital Twin"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 shadow-lg"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
            <Cpu className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-wide text-slate-100 uppercase">
              Production Line Digital Twin
            </h2>
            <p className="text-xs text-slate-400">
              Sequential 4-Stage RFID Choreography ({orderedStations.length} active nodes)
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            busy
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            online
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-rose-400" />
            offline
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-4">
        {orderedStations.map((station, index) => {
          const badge = STATUS_BADGE_MAP[station.status];
          const isSelected = station.station_id === selectedStationId;

          return (
            <div key={station.station_id} className="relative flex items-stretch gap-2">
              <button
                type="button"
                onClick={() => onSelectStation(station.station_id)}
                data-testid={`station-card-${station.stage_code}`}
                aria-pressed={isSelected}
                className={`flex w-full flex-col justify-between rounded-xl border p-3.5 text-left transition-all ${
                  isSelected
                    ? 'border-cyan-400 bg-slate-900 ring-1 ring-cyan-400/50'
                    : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="inline-block rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-cyan-300">
                        {station.stage_code}
                      </span>
                      <h3 className="mt-1.5 text-sm font-semibold text-slate-100">
                        {station.station_name}
                      </h3>
                      <p className="font-mono text-[11px] text-slate-400">
                        {station.station_id} | {station.hall_id}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase ${badge.classes}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${badge.dotClass}`} />
                      {badge.label}
                    </span>
                  </div>

                  <div className="mt-3 space-y-2 border-t border-slate-800/80 pt-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-slate-400">
                        {station.assigned_operator ? (
                          <UserCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        ) : (
                          <UserX className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                        )}
                        Operator
                      </span>
                      <span className="truncate font-medium text-slate-200">
                        {station.assigned_operator
                          ? `${station.assigned_operator.name} (${station.assigned_operator.card_uid})`
                          : 'Unassigned'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-slate-400">
                        <Package className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                        Active Bundle
                      </span>
                      {station.active_bundle_id ? (
                        <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-cyan-300">
                          {station.active_bundle_id} ({station.active_bundle_pieces} pcs)
                        </span>
                      ) : (
                        <span className="font-mono text-[11px] text-slate-500">IDLE</span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-slate-400">
                        {station.locked_token_uid ? (
                          <Lock className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                        ) : station.status === 'offline' ? (
                          <PowerOff className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                        ) : station.status === 'busy' ? (
                          <Activity className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        )}
                        End Token
                      </span>
                      <span className="font-mono text-[11px] text-slate-300">
                        {station.end_token_uid}
                        {station.locked_token_uid ? ' [LOCKED]' : ''}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-3">
                  <PiecewiseEfficiencyGauge
                    efficiencyPct={station.piecewise_efficiency_pct}
                    targetSeconds={station.target_cycle_seconds}
                    elapsedSeconds={station.elapsed_seconds}
                  />
                </div>
              </button>

              {index < orderedStations.length - 1 && (
                <div
                  className="hidden items-center justify-center text-slate-600 lg:flex"
                  aria-hidden="true"
                >
                  <ArrowRight className="h-4 w-4 shrink-0" />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
