import type {
  BackendBundleState,
  BackendBypassRequest,
  BackendDigitalProductPassport,
  BackendFactorySnapshot,
  BackendScanRequest,
  BackendScanResult,
  BundleRecord,
  BundleStageProgress,
  BypassRequest,
  DigitalProductPassport,
  DppTraceEvent,
  FactorySnapshot,
  HallEfficiencySummary,
  ScanLogEntry,
  ScanRequest,
  ScanResponse,
  ScanRoutingOutcome,
  StageCode,
  StationNode,
  WorkerEfficiencyRow,
} from '@/types/factory';
import { inferCardCategory, STAGE_SEQUENCE } from '@/services/factorySimulator';
import {
  calculateDefectPerPiece,
  classifyWorkerStatus,
} from '@/utils/efficiency';

const STAGE_LABEL_BY_CODE: Record<StageCode, string> = {
  'STG-CUT': 'Automated Cutting',
  'STG-SEW': 'Lockstitch Sewing',
  'STG-ASM': 'Sub-Assembly & Seam',
  'STG-FIN': 'Final Sorting & QA',
};

export function mapStageCode(rawStageCode: string | null | undefined): StageCode {
  const normalized = (rawStageCode ?? '').trim().toUpperCase();
  switch (normalized) {
    case 'CUT':
    case 'STG-CUT':
      return 'STG-CUT';
    case 'SEW':
    case 'STG-SEW':
      return 'STG-SEW';
    case 'ASM':
    case 'STG-ASM':
      return 'STG-ASM';
    case 'QC':
    case 'FIN':
    case 'STG-FIN':
      return 'STG-FIN';
    default:
      return 'STG-CUT';
  }
}

export function deriveEndTokenUid(stationId: string, stageCode: StageCode): string {
  const normalized = stationId.trim().toUpperCase();
  if (normalized.startsWith('ST-')) {
    return `END-${normalized.slice(3)}`;
  }
  if (normalized.startsWith('STN-')) {
    return `END-${normalized.slice(4)}`;
  }
  return `END-${stageCode.replace('STG-', '')}-01`;
}

export function normalizeBackendOutcome(
  rawOutcome: string,
  success?: boolean,
): ScanRoutingOutcome {
  const normalized = rawOutcome.trim().toUpperCase();
  if (normalized === 'OTHER_DEVICE_END_TOKEN') {
    return 'OTHER_DEVICE_END_TOKEN';
  }
  if (normalized === 'INCOMPLETE_STAGES') {
    return 'INCOMPLETE_STAGES';
  }
  if (
    normalized === 'TOKEN_LOCKED' ||
    normalized === 'BUNDLE_ALREADY_OPEN' ||
    normalized === 'BUNDLE_ALREADY_COMPLETED' ||
    normalized === 'NO_ACTIVE_BUNDLE'
  ) {
    return 'TOKEN_LOCKED';
  }
  if (normalized === 'OK' || success === true) {
    return 'OK';
  }
  if (
    normalized === 'INSPECTED' ||
    normalized === 'ALLOCATED' ||
    normalized === 'STAGE_STARTED' ||
    normalized === 'STAGE_COMPLETED' ||
    normalized === 'BUNDLE_FINALIZED' ||
    normalized === 'LOGGED_IN' ||
    normalized === 'LOGGED_OUT'
  ) {
    return 'OK';
  }
  return 'INCOMPLETE_STAGES';
}

export function isBackendFactorySnapshot(
  payload: unknown,
): payload is BackendFactorySnapshot {
  if (!payload || typeof payload !== 'object') {
    return false;
  }
  const candidate = payload as Record<string, unknown>;
  return (
    typeof candidate.hall_efficiency === 'number' &&
    candidate.active_order !== null &&
    typeof candidate.active_order === 'object' &&
    Array.isArray(candidate.stations) &&
    Array.isArray(candidate.bundles)
  );
}

export function toBackendScanRequest(request: ScanRequest): BackendScanRequest {
  return {
    station_id: request.station_id,
    rfid_uid: request.card_uid.trim(),
    completed_pieces:
      typeof request.final_piece_count === 'number' &&
      !Number.isNaN(request.final_piece_count)
        ? request.final_piece_count
        : null,
  };
}

export function toBackendBypassRequest(request: BypassRequest = {}): BackendBypassRequest {
  return {
    supervisor_id: request.supervisor_uid?.trim() || 'ADMIN-01',
  };
}

function hallIdForStage(stageCode: StageCode): string {
  return stageCode === 'STG-CUT' || stageCode === 'STG-SEW' ? 'HALL-A' : 'HALL-B';
}

function estimateElapsedSeconds(targetSec: number, efficiencyPct: number): number {
  if (targetSec <= 0 || efficiencyPct <= 0) {
    return Math.round(targetSec);
  }
  return Math.max(1, Math.round((targetSec * 100) / efficiencyPct));
}

export function adaptBackendBundleState(
  bundle: BackendBundleState,
  styleCode: string,
  stationByStage: Map<StageCode, StationNode>,
): BundleRecord {
  const historyByStage = new Map<StageCode, BackendBundleState['stage_history'][number]>();
  for (const item of bundle.stage_history) {
    historyByStage.set(mapStageCode(item.stage_code), item);
  }

  const maxPass = bundle.stage_history.reduce(
    (max, item) => Math.max(max, item.pass_number || 1),
    1,
  );

  const stages: BundleStageProgress[] = STAGE_SEQUENCE.map((seq) => {
    const entry = historyByStage.get(seq.code);
    const station = stationByStage.get(seq.code);

    return {
      stage_code: seq.code,
      stage_label: STAGE_LABEL_BY_CODE[seq.code],
      status: entry ? entry.status : 'pending',
      station_id: entry ? (station?.station_id ?? null) : null,
      operator_name: entry ? (station?.assigned_operator?.name ?? null) : null,
      completed_at:
        entry && (entry.status === 'completed' || entry.status === 'bypassed')
          ? new Date().toISOString()
          : null,
      bypass_reason:
        entry?.status === 'bypassed' ? 'Supervisor override authorized' : null,
    };
  });

  return {
    bundle_id: bundle.bundle_id,
    order_id: bundle.order_id,
    style_code: styleCode,
    piece_count: bundle.pieces_per_token,
    defective_pieces: bundle.deficit_pieces,
    pass_number: maxPass,
    current_stage: mapStageCode(bundle.current_stage),
    stages,
  };
}

export function adaptBackendSnapshot(
  backend: BackendFactorySnapshot,
): FactorySnapshot {
  const workerById = new Map(backend.workers.map((w) => [w.worker_id, w]));
  const bundleById = new Map(backend.bundles.map((b) => [b.bundle_id, b]));

  const stations: StationNode[] = backend.stations.map((stn) => {
    const stageCode = mapStageCode(stn.stage_code);
    const hallId = hallIdForStage(stageCode);
    const worker = stn.operator_id ? workerById.get(stn.operator_id) : undefined;
    const activeBundle = stn.active_bundle_id
      ? bundleById.get(stn.active_bundle_id)
      : undefined;

    return {
      station_id: stn.station_id,
      station_name: stn.name,
      stage_code: stageCode,
      stage_label: STAGE_LABEL_BY_CODE[stageCode],
      stage_order: stn.stage_order,
      hall_id: hallId,
      status: stn.status,
      assigned_operator: stn.operator_id
        ? {
            worker_id: stn.operator_id,
            name: stn.operator_name ?? worker?.name ?? stn.operator_id,
            card_uid: worker?.rfid_uid ?? stn.operator_id,
            hall_id: hallId,
            efficiency_pct: worker?.daily_efficiency_pct ?? stn.efficiency_pct,
            status: worker?.warning ?? stn.efficiency_warning,
          }
        : null,
      active_bundle_id: stn.active_bundle_id,
      active_bundle_pieces: activeBundle?.pieces_per_token ?? 0,
      target_cycle_seconds: stn.target_cycle_sec,
      elapsed_seconds: estimateElapsedSeconds(stn.target_cycle_sec, stn.efficiency_pct),
      piecewise_efficiency_pct: Number(stn.efficiency_pct.toFixed(1)),
      end_token_uid: deriveEndTokenUid(stn.station_id, stageCode),
      locked_token_uid: null,
    };
  });

  const stationById = new Map(stations.map((s) => [s.station_id, s]));
  const stationByStage = new Map(stations.map((s) => [s.stage_code, s]));

  const bundles: BundleRecord[] = backend.bundles.map((b) =>
    adaptBackendBundleState(b, backend.active_order.style_code, stationByStage),
  );

  const workers: WorkerEfficiencyRow[] = backend.workers.map((w) => {
    const assignedStation = w.active_station_id
      ? stationById.get(w.active_station_id)
      : undefined;
    const stageCode = assignedStation?.stage_code ?? 'STG-CUT';
    const hallId = assignedStation?.hall_id ?? hallIdForStage(stageCode);

    return {
      worker_id: w.worker_id,
      name: w.name,
      card_uid: w.rfid_uid,
      hall_id: hallId,
      assigned_station_id: w.active_station_id,
      stage_code: stageCode,
      pieces_completed: w.pieces_completed,
      avg_cycle_seconds: estimateElapsedSeconds(
        assignedStation?.target_cycle_seconds ?? 45,
        w.daily_efficiency_pct,
      ),
      efficiency_pct: Number(w.daily_efficiency_pct.toFixed(1)),
      status: w.warning,
    };
  });

  const hallBuckets = new Map<string, StationNode[]>();
  for (const station of stations) {
    const bucket = hallBuckets.get(station.hall_id) ?? [];
    bucket.push(station);
    hallBuckets.set(station.hall_id, bucket);
  }

  const halls: HallEfficiencySummary[] = Array.from(hallBuckets.entries()).map(
    ([hallId, hallStations]) => {
      const avgEff = Number(
        (
          hallStations.reduce((sum, s) => sum + s.piecewise_efficiency_pct, 0) /
          Math.max(1, hallStations.length)
        ).toFixed(1),
      );
      const activeCount = hallStations.filter((s) => s.status !== 'offline').length;
      const throughput = Math.round(
        hallStations.reduce(
          (sum, s) =>
            sum +
            (s.elapsed_seconds > 0
              ? (3600 / s.elapsed_seconds) * (s.status === 'busy' ? 1.2 : 0.6)
              : 24),
          0,
        ),
      );
      return {
        hall_id: hallId,
        hall_name:
          hallId === 'HALL-A' ? 'Hall A - Cut & Sew' : 'Hall B - Seam & Finish',
        active_stations: activeCount,
        total_stations: hallStations.length,
        avg_efficiency_pct: avgEff,
        status: classifyWorkerStatus(avgEff),
        throughput_pieces_per_hour: throughput,
      };
    },
  );

  const scanLogs: ScanLogEntry[] = backend.recent_scans.map((evt, idx) => {
    const stn = stationById.get(evt.station_id);
    const outcome = normalizeBackendOutcome(evt.outcome);
    return {
      event_id: `EVT-${backend.recent_scans.length - idx}`,
      timestamp: evt.timestamp,
      station_id: evt.station_id,
      stage_code: stn?.stage_code ?? 'STG-CUT',
      card_uid: evt.rfid_uid,
      card_category: inferCardCategory(evt.rfid_uid),
      outcome,
      raw_outcome: evt.outcome,
      message: evt.message,
      bundle_id: evt.rfid_uid.startsWith('BND-') ? evt.rfid_uid : null,
      final_piece_count: null,
    };
  });

  const totalDefects = backend.bundles.reduce(
    (sum, b) => sum + b.deficit_pieces,
    0,
  );
  const completedPieces =
    backend.active_order.completed_pieces > 0
      ? backend.active_order.completed_pieces
      : backend.bundles.reduce((sum, b) => sum + b.completed_pieces, 0);
  const skippedAlerts = bundles.reduce(
    (count, b) => count + b.stages.filter((s) => s.status === 'skipped').length,
    0,
  );

  return {
    line_id: backend.active_order.order_id,
    line_name: `Order ${backend.active_order.order_id} (${backend.active_order.style_code})`,
    timestamp: backend.recent_scans[0]?.timestamp ?? new Date().toISOString(),
    simulation_mode: 'live',
    stations,
    bundles,
    workers,
    halls,
    scan_logs: scanLogs,
    kpis: {
      overall_efficiency_pct: Number(backend.hall_efficiency.toFixed(1)),
      total_pieces_produced: completedPieces,
      total_defective_pieces: totalDefects,
      dp_ratio: calculateDefectPerPiece(totalDefects, completedPieces),
      active_bundles: bundles.length,
      skipped_stage_alerts: skippedAlerts,
      tick_count: backend.recent_scans.length,
    },
  };
}

export function adaptBackendScanResult(
  backend: BackendScanResult,
): ScanResponse {
  const snapshot = adaptBackendSnapshot(backend.snapshot);
  const outcome = normalizeBackendOutcome(backend.outcome, backend.success);
  const stn = snapshot.stations.find((s) => s.station_id === backend.station_id);
  const latestMatchingLog = snapshot.scan_logs[0];

  const event: ScanLogEntry = latestMatchingLog
    ? {
        ...latestMatchingLog,
        outcome,
        raw_outcome: backend.outcome,
        bundle_id: backend.bundle_id ?? latestMatchingLog.bundle_id,
      }
    : {
        event_id: `EVT-${Date.now()}`,
        timestamp: new Date().toISOString(),
        station_id: backend.station_id,
        stage_code: stn?.stage_code ?? 'STG-CUT',
        card_uid: backend.rfid_uid,
        card_category: inferCardCategory(backend.rfid_uid),
        outcome,
        raw_outcome: backend.outcome,
        message: backend.message,
        bundle_id: backend.bundle_id,
        final_piece_count: null,
      };

  return {
    outcome,
    raw_outcome: backend.outcome,
    message: backend.message,
    event,
    snapshot,
  };
}

export function adaptBackendDpp(
  backend: BackendDigitalProductPassport,
  snapshot?: FactorySnapshot,
): DigitalProductPassport {
  const matchingBundles =
    snapshot?.bundles.filter((b) => b.order_id === backend.order_id) ?? [];
  const defectivePieces = matchingBundles.reduce(
    (sum, b) => sum + b.defective_pieces,
    0,
  );
  const totalPieces =
    backend.kpis.completed_pieces > 0
      ? backend.kpis.completed_pieces
      : backend.kpis.target_pieces;
  const dpRatio = calculateDefectPerPiece(defectivePieces, totalPieces);
  const firstPassYield =
    totalPieces > 0
      ? Number((((totalPieces - defectivePieces) / totalPieces) * 100).toFixed(1))
      : 100;

  const traceabilityEvents: DppTraceEvent[] = matchingBundles.flatMap((bundle) =>
    bundle.stages
      .filter((s) => s.status !== 'pending')
      .map((s) => ({
        stage_code: s.stage_code,
        stage_label: s.stage_label,
        station_id: s.station_id ?? 'UNASSIGNED',
        status: s.status,
        operator_id: s.operator_name ?? 'SYSTEM',
        timestamp: s.completed_at ?? new Date().toISOString(),
      })),
  );

  return {
    order_id: backend.order_id,
    gtin_14: backend.gtin14,
    serial_number: `SN-${backend.order_id}-001`,
    product_name: `Apparel Style ${backend.style_code}`,
    batch_lot: `LOT-${backend.order_id.slice(-3)}`,
    manufacturer: 'Smart Factory RFID Digital Twin',
    sustainability: {
      carbon_footprint_kg_co2e: backend.carbon_footprint_kg_co2e,
      recycled_content_pct: backend.recycled_content_pct,
      repairability_score: backend.repairability_score,
      water_saved_liters: Math.round(backend.kpis.target_pieces * 24),
      energy_renewable_pct: 88,
    },
    quality_kpis: {
      defective_pieces: defectivePieces,
      total_pieces: totalPieces,
      dp_ratio: dpRatio,
      first_pass_yield_pct: firstPassYield,
    },
    traceability_events: traceabilityEvents,
    json_ld: {
      '@context': backend['@context'],
      '@type': backend['@type'],
      order_id: backend.order_id,
      style_code: backend.style_code,
      gtin14: backend.gtin14,
      materials: backend.materials,
      weight_kg: backend.weight_kg,
      carbon_footprint_kg_co2e: backend.carbon_footprint_kg_co2e,
      recycled_content_pct: backend.recycled_content_pct,
      repairability_score: backend.repairability_score,
      kpis: backend.kpis,
    },
  };
}
