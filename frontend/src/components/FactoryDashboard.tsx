'use client';

import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  CheckCircle2,
  Cpu,
  FileBadge2,
  Gauge,
  Pause,
  Play,
  RefreshCw,
  StepForward,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { BundleSequencePanel } from '@/components/BundleSequencePanel';
import { DigitalProductPassportModal } from '@/components/DigitalProductPassportModal';
import { EfficiencyLeaderboard } from '@/components/EfficiencyLeaderboard';
import { FactoryFloorTwin } from '@/components/FactoryFloorTwin';
import { RfidScannerConsole } from '@/components/RfidScannerConsole';
import { useFactoryTwin, type UseFactoryTwinOptions } from '@/hooks/useFactoryTwin';
import type { StageCode } from '@/types/factory';
import { formatDP } from '@/utils/efficiency';

type DashboardTab = 'floor' | 'leaderboard' | 'dpp';

export interface FactoryDashboardProps {
  twinOptions?: UseFactoryTwinOptions;
}

export function FactoryDashboard({ twinOptions }: FactoryDashboardProps) {
  const {
    snapshot,
    isLiveBackend,
    wsConnected,
    isAutoSimulating,
    setIsAutoSimulating,
    selectedStationId,
    setSelectedStationId,
    lastScanResult,
    isBusy,
    errorMessage,
    triggerScan,
    triggerBypass,
    stepSimulation,
    selectedOrderId,
    activeDpp,
    loadDpp,
    isDppModalOpen,
    setIsDppModalOpen,
    openDppForOrder,
  } = useFactoryTwin(twinOptions);

  const [activeTab, setActiveTab] = useState<DashboardTab>('floor');

  const availableOrders = useMemo(() => {
    const unique = Array.from(new Set(snapshot.bundles.map((b) => b.order_id)));
    return unique.length > 0 ? unique : ['ORD-2026-8841', 'ORD-2026-8842'];
  }, [snapshot.bundles]);

  const handleBypassStage = async (bundleId: string, stageCode: StageCode) => {
    await triggerBypass(bundleId, stageCode);
  };

  return (
    <div className="min-h-screen bg-[#060a12] text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/40 bg-cyan-500/15 text-cyan-400">
              <Cpu className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-100 sm:text-lg">
                Smart Factory RFID Digital Twin
              </h1>
              <p className="font-mono text-xs text-slate-400">
                {snapshot.line_id} | {snapshot.line_name} | Tick #{snapshot.kpis.tick_count}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold ${
                isLiveBackend || wsConnected
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
              }`}
            >
              {isLiveBackend || wsConnected ? (
                <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {isLiveBackend || wsConnected ? 'LIVE FASTAPI + WS' : 'OFFLINE FALLBACK SIM'}
            </span>

            <button
              type="button"
              onClick={() => void stepSimulation()}
              disabled={isBusy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-400 hover:text-white disabled:opacity-50"
            >
              <StepForward className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
              Step Tick
            </button>

            <button
              type="button"
              onClick={() => setIsAutoSimulating(!isAutoSimulating)}
              aria-pressed={isAutoSimulating}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                isAutoSimulating
                  ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500'
              }`}
            >
              {isAutoSimulating ? (
                <>
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  Pause Twin
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Auto-Simulate
                </>
              )}
            </button>
          </div>
        </div>

        <div className="mx-auto flex max-w-7xl items-center gap-2 overflow-x-auto border-t border-slate-800/70 px-4 py-2 sm:px-6">
          <div role="tablist" aria-label="Dashboard Sections" className="flex items-center gap-2">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'floor'}
              onClick={() => setActiveTab('floor')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'floor'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              Floor &amp; RFID Twin
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'leaderboard'}
              onClick={() => setActiveTab('leaderboard')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'leaderboard'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Award className="h-3.5 w-3.5" aria-hidden="true" />
              Efficiency Leaderboard
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'dpp'}
              onClick={() => {
                setActiveTab('dpp');
                void loadDpp(selectedOrderId);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'dpp'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <FileBadge2 className="h-3.5 w-3.5" aria-hidden="true" />
              Digital Product Passport
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6">
        {errorMessage && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/50 px-4 py-2.5 text-xs text-rose-200"
          >
            <AlertTriangle className="h-4 w-4 text-rose-400" aria-hidden="true" />
            {errorMessage}
          </div>
        )}

        <section
          aria-label="Factory Key Performance Indicators"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Line Piecewise Efficiency</span>
              <Gauge className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-slate-100">
              {snapshot.kpis.overall_efficiency_pct.toFixed(1)}%
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              Across {snapshot.stations.length} sequential stages
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Pieces Produced</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-slate-100">
              {snapshot.kpis.total_pieces_produced}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {snapshot.kpis.active_bundles} active bundles in WIP
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Defect Rate (D/P)</span>
              <RefreshCw className="h-4 w-4 text-amber-400" aria-hidden="true" />
            </div>
            <div
              data-testid="kpi-dp-ratio"
              className="mt-1.5 font-mono text-xl font-bold text-amber-300"
            >
              {formatDP(
                snapshot.kpis.total_defective_pieces,
                snapshot.kpis.total_pieces_produced,
              )}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {snapshot.kpis.total_defective_pieces} defective units flagged
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Skipped Stage Alerts</span>
              <AlertTriangle
                className={`h-4 w-4 ${
                  snapshot.kpis.skipped_stage_alerts > 0
                    ? 'text-rose-400'
                    : 'text-emerald-400'
                }`}
                aria-hidden="true"
              />
            </div>
            <div
              data-testid="kpi-skipped-alerts"
              className={`mt-1.5 font-mono text-2xl font-bold ${
                snapshot.kpis.skipped_stage_alerts > 0
                  ? 'text-rose-400'
                  : 'text-emerald-400'
              }`}
            >
              {snapshot.kpis.skipped_stage_alerts}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {snapshot.kpis.skipped_stage_alerts > 0
                ? 'Requires supervisor bypass clearance'
                : 'All stages verified in sequence'}
            </div>
          </div>
        </section>

        {activeTab === 'floor' && (
          <>
            <FactoryFloorTwin
              stations={snapshot.stations}
              selectedStationId={selectedStationId}
              onSelectStation={setSelectedStationId}
            />

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <RfidScannerConsole
                  stations={snapshot.stations}
                  workers={snapshot.workers}
                  bundles={snapshot.bundles}
                  selectedStationId={selectedStationId}
                  onSelectStation={setSelectedStationId}
                  onScan={triggerScan}
                  lastScanResult={lastScanResult}
                  scanLogs={snapshot.scan_logs}
                  isBusy={isBusy}
                />
              </div>

              <div className="lg:col-span-7">
                <BundleSequencePanel
                  bundles={snapshot.bundles}
                  onBypassStage={handleBypassStage}
                  onOpenDpp={(orderId) => void openDppForOrder(orderId)}
                  isBusy={isBusy}
                />
              </div>
            </div>

            <EfficiencyLeaderboard
              workers={snapshot.workers}
              halls={snapshot.halls}
            />
          </>
        )}

        {activeTab === 'leaderboard' && (
          <EfficiencyLeaderboard
            workers={snapshot.workers}
            halls={snapshot.halls}
          />
        )}

        {activeTab === 'dpp' && (
          <DigitalProductPassportModal
            dpp={activeDpp}
            availableOrders={availableOrders}
            selectedOrderId={selectedOrderId}
            onSelectOrder={(orderId) => void loadDpp(orderId)}
            mode="inline"
          />
        )}
      </main>

      <DigitalProductPassportModal
        dpp={activeDpp}
        availableOrders={availableOrders}
        selectedOrderId={selectedOrderId}
        onSelectOrder={(orderId) => void loadDpp(orderId)}
        mode="modal"
        isOpen={isDppModalOpen}
        onClose={() => setIsDppModalOpen(false)}
      />
    </div>
  );
}
