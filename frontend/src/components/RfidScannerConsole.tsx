'use client';

import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  Radio,
  ScanLine,
  ShieldAlert,
} from 'lucide-react';
import { PREDEFINED_RFID_CARDS } from '@/services/factorySimulator';
import type {
  BundleRecord,
  PredefinedRfidCard,
  ScanLogEntry,
  ScanRequest,
  ScanResponse,
  ScanRoutingOutcome,
  StationNode,
  WorkerEfficiencyRow,
} from '@/types/factory';

export interface RfidScannerConsoleProps {
  stations: StationNode[];
  workers?: WorkerEfficiencyRow[];
  bundles?: BundleRecord[];
  selectedStationId: string;
  onSelectStation: (stationId: string) => void;
  onScan: (request: ScanRequest) => Promise<ScanResponse>;
  lastScanResult: ScanResponse | null;
  scanLogs: ScanLogEntry[];
  isBusy: boolean;
}

const OUTCOME_STYLE_MAP: Record<
  ScanRoutingOutcome,
  { badgeClasses: string; panelClasses: string; label: string }
> = {
  OK: {
    badgeClasses: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    panelClasses: 'border-emerald-500/30 bg-emerald-950/30 text-emerald-200',
    label: 'OK',
  },
  OTHER_DEVICE_END_TOKEN: {
    badgeClasses: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    panelClasses: 'border-amber-500/30 bg-amber-950/30 text-amber-200',
    label: 'OTHER_DEVICE_END_TOKEN',
  },
  INCOMPLETE_STAGES: {
    badgeClasses: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
    panelClasses: 'border-rose-500/30 bg-rose-950/30 text-rose-200',
    label: 'INCOMPLETE_STAGES',
  },
  TOKEN_LOCKED: {
    badgeClasses: 'border-violet-500/40 bg-violet-500/15 text-violet-300',
    panelClasses: 'border-violet-500/30 bg-violet-950/30 text-violet-200',
    label: 'TOKEN_LOCKED',
  },
};

function OutcomeIcon({ outcome }: { outcome: ScanRoutingOutcome }) {
  switch (outcome) {
    case 'OK':
      return <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />;
    case 'OTHER_DEVICE_END_TOKEN':
      return <ShieldAlert className="h-4 w-4 text-amber-400" aria-hidden="true" />;
    case 'INCOMPLETE_STAGES':
      return <AlertTriangle className="h-4 w-4 text-rose-400" aria-hidden="true" />;
    case 'TOKEN_LOCKED':
      return <Lock className="h-4 w-4 text-violet-400" aria-hidden="true" />;
  }
}

export function RfidScannerConsole({
  stations,
  workers = [],
  bundles = [],
  selectedStationId,
  onSelectStation,
  onScan,
  lastScanResult,
  scanLogs,
  isBusy,
}: RfidScannerConsoleProps) {
  const [customUid, setCustomUid] = useState<string>('BND-101');
  const [finalPieceCountInput, setFinalPieceCountInput] = useState<string>('');

  const quickCards: PredefinedRfidCard[] = useMemo(() => {
    if (workers.length === 0 && bundles.length === 0) {
      return [...PREDEFINED_RFID_CARDS];
    }

    const cards: PredefinedRfidCard[] = [
      {
        uid: 'ADMIN-01',
        label: 'ADMIN-01 (Supervisor)',
        category: 'admin',
        description: 'Admin inspection / lock override card',
      },
      ...workers.map((w) => ({
        uid: w.card_uid,
        label: `${w.card_uid} (${w.name})`,
        category: 'worker' as const,
        description: `Worker badge for ${w.name}`,
      })),
      ...bundles.map((b) => ({
        uid: b.bundle_id,
        label: `${b.bundle_id} (${b.piece_count} pcs)`,
        category: 'bundle' as const,
        description: `Bundle ${b.bundle_id} (${b.order_id})`,
      })),
      ...stations.map((s) => ({
        uid: s.end_token_uid,
        label: s.end_token_uid,
        category: 'end_token' as const,
        description: `End-of-stage token bound to ${s.station_id}`,
      })),
    ];

    const seen = new Set<string>();
    return cards.filter((c) => {
      if (seen.has(c.uid)) return false;
      seen.add(c.uid);
      return true;
    });
  }, [bundles, stations, workers]);

  const handleDispatchScan = async (uidToScan: string) => {
    const trimmed = uidToScan.trim();
    if (!trimmed) return;

    const parsedPieces =
      finalPieceCountInput.trim().length > 0
        ? Number.parseInt(finalPieceCountInput.trim(), 10)
        : null;

    await onScan({
      station_id: selectedStationId,
      card_uid: trimmed,
      final_piece_count:
        parsedPieces !== null && !Number.isNaN(parsedPieces) ? parsedPieces : null,
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await handleDispatchScan(customUid);
  };

  return (
    <section
      aria-label="RFID NFC Scan Simulator"
      className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/70 p-4 shadow-lg"
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <Radio className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-wide text-slate-100 uppercase">
              RFID / NFC Scan Console
            </h2>
            <p className="text-xs text-slate-400">
              Simulate hardware reader events and deterministic routing gates
            </p>
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="rfid-station-select"
              className="mb-1 block text-xs font-medium text-slate-300"
            >
              Target Station Reader
            </label>
            <select
              id="rfid-station-select"
              value={selectedStationId}
              onChange={(e) => onSelectStation(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
            >
              {stations.map((station) => (
                <option key={station.station_id} value={station.station_id}>
                  {station.station_id} - {station.stage_code} ({station.stage_label})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="rfid-final-piece-count"
              className="mb-1 block text-xs font-medium text-slate-300"
            >
              Final Sorting Piece Count (Optional)
            </label>
            <input
              id="rfid-final-piece-count"
              type="number"
              min={0}
              max={999}
              placeholder="e.g. 23 (STG-FIN QA count)"
              value={finalPieceCountInput}
              onChange={(e) => setFinalPieceCountInput(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="rfid-custom-uid"
            className="mb-1 block text-xs font-medium text-slate-300"
          >
            Card UID / Tag Payload
          </label>
          <div className="flex gap-2">
            <input
              id="rfid-custom-uid"
              type="text"
              value={customUid}
              onChange={(e) => setCustomUid(e.target.value)}
              placeholder="Enter UID (e.g. ADMIN-01, WRK-01, BND-101, END-SEW-01)"
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={isBusy || customUid.trim().length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
              Trigger Scan
            </button>
          </div>
        </div>
      </form>

      <div className="mt-4">
        <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          Quick Predefined RFID Cards
        </div>
        <div className="flex flex-wrap gap-1.5">
          {quickCards.map((card) => (
            <button
              key={card.uid}
              type="button"
              disabled={isBusy}
              title={card.description}
              onClick={() => {
                setCustomUid(card.uid);
                void handleDispatchScan(card.uid);
              }}
              className="rounded-md border border-slate-700/80 bg-slate-950 px-2.5 py-1 font-mono text-[11px] text-slate-200 transition hover:border-cyan-400/60 hover:bg-slate-800 disabled:opacity-50"
            >
              {card.uid}
            </button>
          ))}
        </div>
      </div>

      {lastScanResult && (
        <div
          role="status"
          data-testid="last-scan-outcome"
          className={`mt-4 rounded-lg border p-3 ${
            OUTCOME_STYLE_MAP[lastScanResult.outcome].panelClasses
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <OutcomeIcon outcome={lastScanResult.outcome} />
              <span className="text-xs font-semibold">Latest Routing Decision</span>
            </div>
            <span
              className={`rounded border px-2 py-0.5 font-mono text-[11px] font-bold ${
                OUTCOME_STYLE_MAP[lastScanResult.outcome].badgeClasses
              }`}
            >
              {OUTCOME_STYLE_MAP[lastScanResult.outcome].label}
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed">{lastScanResult.message}</p>
        </div>
      )}

      <div className="mt-4 border-t border-slate-800 pt-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            Recent RFID Telemetry Feed
          </span>
          <span className="font-mono text-[11px] text-slate-500">
            {scanLogs.length} events
          </span>
        </div>
        <ul
          data-testid="scan-log-list"
          className="max-h-48 space-y-1.5 overflow-y-auto pr-1"
        >
          {scanLogs.slice(0, 8).map((log) => {
            const style = OUTCOME_STYLE_MAP[log.outcome];
            return (
              <li
                key={log.event_id}
                className="flex items-start justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-950/70 px-2.5 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-semibold text-cyan-300">
                      {log.card_uid}
                    </span>
                    <span className="text-slate-500">-&gt;</span>
                    <span className="font-mono text-slate-300">{log.station_id}</span>
                    <span
                      className={`rounded border px-1.5 py-0.2 font-mono text-[10px] font-semibold ${style.badgeClasses}`}
                    >
                      {log.outcome}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-slate-400">
                    {log.message}
                  </p>
                </div>
                <span className="shrink-0 font-mono text-[10px] text-slate-500">
                  {log.event_id}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
