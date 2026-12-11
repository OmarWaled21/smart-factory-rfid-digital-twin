import type {
  BundleRecord,
  BypassRequest,
  BypassResponse,
  DigitalProductPassport,
  DppTraceEvent,
  FactorySnapshot,
  HallEfficiencySummary,
  PredefinedRfidCard,
  RfidCardCategory,
  ScanLogEntry,
  ScanRequest,
  ScanResponse,
  StageCode,
  StationNode,
  WorkerEfficiencyRow,
} from '@/types/factory';
import {
  calculateDefectPerPiece,
  calculatePiecewiseEfficiency,
  classifyWorkerStatus,
} from '@/utils/efficiency';

export const STAGE_SEQUENCE: readonly { code: StageCode; label: string; order: number }[] = [
  { code: 'STG-CUT', label: 'Automated Cutting', order: 1 },
  { code: 'STG-SEW', label: 'Lockstitch Sewing', order: 2 },
  { code: 'STG-ASM', label: 'Sub-Assembly & Seam', order: 3 },
  { code: 'STG-FIN', label: 'Final Sorting & QA', order: 4 },
] as const;

export const PREDEFINED_RFID_CARDS: readonly PredefinedRfidCard[] = [
  {
    uid: 'ADMIN-01',
    label: 'ADMIN-01 (Supervisor)',
    category: 'admin',
    description: 'Clears token locks and unlocks station faults',
  },
  {
    uid: 'WRK-01',
    label: 'WRK-01 (Tariq Mansour)',
    category: 'worker',
    description: 'Assigns senior cutter operator to selected station',
  },
  {
    uid: 'WRK-02',
    label: 'WRK-02 (Nadia Hassan)',
    category: 'worker',
    description: 'Assigns sewing operator to selected station',
  },
  {
    uid: 'WRK-03',
    label: 'WRK-03 (Karim Adel)',
    category: 'worker',
    description: 'Assigns assembly operator to selected station',
  },
  {
    uid: 'WRK-04',
    label: 'WRK-04 (Salma Youssef)',
    category: 'worker',
    description: 'Assigns final QA sorter to selected station',
  },
  {
    uid: 'BND-101',
    label: 'BND-101 (24 pcs | Cut)',
    category: 'bundle',
    description: 'Order ORD-2026-8841 - Technical Shell Jacket',
  },
  {
    uid: 'BND-102',
    label: 'BND-102 (30 pcs | Rework)',
    category: 'bundle',
    description: 'Order ORD-2026-8841 - Pass #2 with skipped STG-SEW',
  },
  {
    uid: 'BND-103',
    label: 'BND-103 (20 pcs | Sew)',
    category: 'bundle',
    description: 'Order ORD-2026-8842 - Utility Cargo Trouser',
  },
  {
    uid: 'END-CUT-01',
    label: 'END-CUT-01 (Cut Token)',
    category: 'end_token',
    description: 'End-of-stage token bound strictly to STN-CUT-01',
  },
  {
    uid: 'END-SEW-01',
    label: 'END-SEW-01 (Sew Token)',
    category: 'end_token',
    description: 'End-of-stage token bound strictly to STN-SEW-01',
  },
  {
    uid: 'END-ASM-01',
    label: 'END-ASM-01 (Asm Token)',
    category: 'end_token',
    description: 'End-of-stage token bound strictly to STN-ASM-01',
  },
  {
    uid: 'END-FIN-01',
    label: 'END-FIN-01 (Fin Token)',
    category: 'end_token',
    description: 'End-of-stage token bound strictly to STN-FIN-01',
  },
] as const;

export function inferCardCategory(cardUid: string): RfidCardCategory {
  const normalized = cardUid.trim().toUpperCase();
  if (normalized.startsWith('ADMIN-')) return 'admin';
  if (normalized.startsWith('WRK-')) return 'worker';
  if (normalized.startsWith('END-')) return 'end_token';
  return 'bundle';
}

function createSeedSnapshot(): FactorySnapshot {
  const now = '2026-12-10T19:45:00.000Z';

  const workers: WorkerEfficiencyRow[] = [
    {
      worker_id: 'OP-101',
      name: 'Tariq Mansour',
      card_uid: 'WRK-01',
      hall_id: 'HALL-A',
      assigned_station_id: 'STN-CUT-01',
      stage_code: 'STG-CUT',
      pieces_completed: 144,
      avg_cycle_seconds: 115,
      efficiency_pct: 104.3,
      status: 'normal',
    },
    {
      worker_id: 'OP-102',
      name: 'Nadia Hassan',
      card_uid: 'WRK-02',
      hall_id: 'HALL-A',
      assigned_station_id: 'STN-SEW-01',
      stage_code: 'STG-SEW',
      pieces_completed: 96,
      avg_cycle_seconds: 196,
      efficiency_pct: 79.4,
      status: 'slow',
    },
    {
      worker_id: 'OP-103',
      name: 'Karim Adel',
      card_uid: 'WRK-03',
      hall_id: 'HALL-B',
      assigned_station_id: 'STN-ASM-01',
      stage_code: 'STG-ASM',
      pieces_completed: 120,
      avg_cycle_seconds: 155,
      efficiency_pct: 96.8,
      status: 'normal',
    },
    {
      worker_id: 'OP-104',
      name: 'Salma Youssef',
      card_uid: 'WRK-04',
      hall_id: 'HALL-B',
      assigned_station_id: 'STN-FIN-01',
      stage_code: 'STG-FIN',
      pieces_completed: 162,
      avg_cycle_seconds: 83,
      efficiency_pct: 108.4,
      status: 'normal',
    },
  ];

  const stations: StationNode[] = [
    {
      station_id: 'STN-CUT-01',
      station_name: 'Laser Cutter Bay 01',
      stage_code: 'STG-CUT',
      stage_label: 'Automated Cutting',
      stage_order: 1,
      hall_id: 'HALL-A',
      status: 'busy',
      assigned_operator: {
        worker_id: workers[0].worker_id,
        name: workers[0].name,
        card_uid: workers[0].card_uid,
        hall_id: workers[0].hall_id,
        efficiency_pct: workers[0].efficiency_pct,
        status: workers[0].status,
      },
      active_bundle_id: 'BND-101',
      active_bundle_pieces: 24,
      target_cycle_seconds: 120,
      elapsed_seconds: 115,
      piecewise_efficiency_pct: 104.3,
      end_token_uid: 'END-CUT-01',
      locked_token_uid: null,
    },
    {
      station_id: 'STN-SEW-01',
      station_name: 'Lockstitch Cell 02',
      stage_code: 'STG-SEW',
      stage_label: 'Lockstitch Sewing',
      stage_order: 2,
      hall_id: 'HALL-A',
      status: 'busy',
      assigned_operator: {
        worker_id: workers[1].worker_id,
        name: workers[1].name,
        card_uid: workers[1].card_uid,
        hall_id: workers[1].hall_id,
        efficiency_pct: workers[1].efficiency_pct,
        status: workers[1].status,
      },
      active_bundle_id: 'BND-103',
      active_bundle_pieces: 20,
      target_cycle_seconds: 160,
      elapsed_seconds: 196,
      piecewise_efficiency_pct: 79.4,
      end_token_uid: 'END-SEW-01',
      locked_token_uid: null,
    },
    {
      station_id: 'STN-ASM-01',
      station_name: 'Ultrasonic Seam 03',
      stage_code: 'STG-ASM',
      stage_label: 'Sub-Assembly & Seam',
      stage_order: 3,
      hall_id: 'HALL-B',
      status: 'busy',
      assigned_operator: {
        worker_id: workers[2].worker_id,
        name: workers[2].name,
        card_uid: workers[2].card_uid,
        hall_id: workers[2].hall_id,
        efficiency_pct: workers[2].efficiency_pct,
        status: workers[2].status,
      },
      active_bundle_id: 'BND-102',
      active_bundle_pieces: 30,
      target_cycle_seconds: 150,
      elapsed_seconds: 155,
      piecewise_efficiency_pct: 96.8,
      end_token_uid: 'END-ASM-01',
      locked_token_uid: null,
    },
    {
      station_id: 'STN-FIN-01',
      station_name: 'Final Sorting Gate 04',
      stage_code: 'STG-FIN',
      stage_label: 'Final Sorting & QA',
      stage_order: 4,
      hall_id: 'HALL-B',
      status: 'online',
      assigned_operator: {
        worker_id: workers[3].worker_id,
        name: workers[3].name,
        card_uid: workers[3].card_uid,
        hall_id: workers[3].hall_id,
        efficiency_pct: workers[3].efficiency_pct,
        status: workers[3].status,
      },
      active_bundle_id: null,
      active_bundle_pieces: 0,
      target_cycle_seconds: 90,
      elapsed_seconds: 83,
      piecewise_efficiency_pct: 108.4,
      end_token_uid: 'END-FIN-01',
      locked_token_uid: null,
    },
  ];

  const bundles: BundleRecord[] = [
    {
      bundle_id: 'BND-101',
      order_id: 'ORD-2026-8841',
      style_code: 'JKT-TECH-09',
      piece_count: 24,
      defective_pieces: 0,
      pass_number: 1,
      current_stage: 'STG-CUT',
      stages: [
        {
          stage_code: 'STG-CUT',
          stage_label: 'Automated Cutting',
          status: 'active',
          station_id: 'STN-CUT-01',
          operator_name: 'Tariq Mansour',
          completed_at: null,
          bypass_reason: null,
        },
        {
          stage_code: 'STG-SEW',
          stage_label: 'Lockstitch Sewing',
          status: 'pending',
          station_id: null,
          operator_name: null,
          completed_at: null,
          bypass_reason: null,
        },
        {
          stage_code: 'STG-ASM',
          stage_label: 'Sub-Assembly & Seam',
          status: 'pending',
          station_id: null,
          operator_name: null,
          completed_at: null,
          bypass_reason: null,
        },
        {
          stage_code: 'STG-FIN',
          stage_label: 'Final Sorting & QA',
          status: 'pending',
          station_id: null,
          operator_name: null,
          completed_at: null,
          bypass_reason: null,
        },
      ],
    },
    {
      bundle_id: 'BND-102',
      order_id: 'ORD-2026-8841',
      style_code: 'JKT-TECH-09',
      piece_count: 30,
      defective_pieces: 2,
      pass_number: 2,
      current_stage: 'STG-ASM',
      stages: [
        {
          stage_code: 'STG-CUT',
          stage_label: 'Automated Cutting',
          status: 'completed',
          station_id: 'STN-CUT-01',
          operator_name: 'Tariq Mansour',
          completed_at: '2026-12-10T18:40:00.000Z',
          bypass_reason: null,
        },
        {
          stage_code: 'STG-SEW',
          stage_label: 'Lockstitch Sewing',
          status: 'skipped',
          station_id: null,
          operator_name: null,
          completed_at: null,
          bypass_reason: null,
        },
        {
          stage_code: 'STG-ASM',
          stage_label: 'Sub-Assembly & Seam',
          status: 'active',
          station_id: 'STN-ASM-01',
          operator_name: 'Karim Adel',
          completed_at: null,
          bypass_reason: null,
        },
        {
          stage_code: 'STG-FIN',
          stage_label: 'Final Sorting & QA',
          status: 'pending',
          station_id: null,
          operator_name: null,
          completed_at: null,
          bypass_reason: null,
        },
      ],
    },
    {
      bundle_id: 'BND-103',
      order_id: 'ORD-2026-8842',
      style_code: 'PNT-CARGO-04',
      piece_count: 20,
      defective_pieces: 1,
      pass_number: 1,
      current_stage: 'STG-SEW',
      stages: [
        {
          stage_code: 'STG-CUT',
          stage_label: 'Automated Cutting',
          status: 'completed',
          station_id: 'STN-CUT-01',
          operator_name: 'Tariq Mansour',
          completed_at: '2026-12-10T19:02:00.000Z',
          bypass_reason: null,
        },
        {
          stage_code: 'STG-SEW',
          stage_label: 'Lockstitch Sewing',
          status: 'active',
          station_id: 'STN-SEW-01',
          operator_name: 'Nadia Hassan',
          completed_at: null,
          bypass_reason: null,
        },
        {
          stage_code: 'STG-ASM',
          stage_label: 'Sub-Assembly & Seam',
          status: 'pending',
          station_id: null,
          operator_name: null,
          completed_at: null,
          bypass_reason: null,
        },
        {
          stage_code: 'STG-FIN',
          stage_label: 'Final Sorting & QA',
          status: 'pending',
          station_id: null,
          operator_name: null,
          completed_at: null,
          bypass_reason: null,
        },
      ],
    },
  ];

  const scanLogs: ScanLogEntry[] = [
    {
      event_id: 'EVT-9004',
      timestamp: '2026-12-10T19:42:10.000Z',
      station_id: 'STN-ASM-01',
      stage_code: 'STG-ASM',
      card_uid: 'BND-102',
      card_category: 'bundle',
      outcome: 'INCOMPLETE_STAGES',
      message: 'BND-102 scanned at STG-ASM before STG-SEW completion; STG-SEW flagged skipped.',
      bundle_id: 'BND-102',
      final_piece_count: null,
    },
    {
      event_id: 'EVT-9003',
      timestamp: '2026-12-10T19:35:00.000Z',
      station_id: 'STN-SEW-01',
      stage_code: 'STG-SEW',
      card_uid: 'BND-103',
      card_category: 'bundle',
      outcome: 'OK',
      message: 'BND-103 checked into Lockstitch Cell 02 (STG-SEW).',
      bundle_id: 'BND-103',
      final_piece_count: null,
    },
    {
      event_id: 'EVT-9002',
      timestamp: '2026-12-10T19:21:00.000Z',
      station_id: 'STN-CUT-01',
      stage_code: 'STG-CUT',
      card_uid: 'BND-101',
      card_category: 'bundle',
      outcome: 'OK',
      message: 'BND-101 started at Laser Cutter Bay 01 (STG-CUT).',
      bundle_id: 'BND-101',
      final_piece_count: null,
    },
  ];

  const snapshot: FactorySnapshot = {
    line_id: 'LINE-01',
    line_name: 'Garment Assembly Line Alpha',
    timestamp: now,
    simulation_mode: 'fallback',
    stations,
    bundles,
    workers,
    halls: [],
    scan_logs: scanLogs,
    kpis: {
      overall_efficiency_pct: 97.2,
      total_pieces_produced: 522,
      total_defective_pieces: 3,
      dp_ratio: calculateDefectPerPiece(3, 522),
      active_bundles: bundles.length,
      skipped_stage_alerts: 1,
      tick_count: 14,
    },
  };

  recomputeAggregates(snapshot);
  return snapshot;
}

function recomputeAggregates(snapshot: FactorySnapshot): void {
  const hallBuckets = new Map<string, StationNode[]>();
  for (const station of snapshot.stations) {
    const existing = hallBuckets.get(station.hall_id) ?? [];
    existing.push(station);
    hallBuckets.set(station.hall_id, existing);
  }

  const halls: HallEfficiencySummary[] = Array.from(hallBuckets.entries()).map(
    ([hallId, hallStations]) => {
      const activeStations = hallStations.filter((s) => s.status !== 'offline').length;
      const avgEff =
        hallStations.reduce((sum, s) => sum + s.piecewise_efficiency_pct, 0) /
        Math.max(1, hallStations.length);
      const rounded = Number(avgEff.toFixed(1));
      const throughput = Math.round(
        hallStations.reduce(
          (sum, s) =>
            sum +
            (s.status === 'busy' && s.elapsed_seconds > 0
              ? (3600 / s.elapsed_seconds) * Math.max(1, Math.min(4, s.active_bundle_pieces / 10))
              : 18),
          0,
        ),
      );
      return {
        hall_id: hallId,
        hall_name: hallId === 'HALL-A' ? 'Hall A - Cut & Sew' : 'Hall B - Seam & Finish',
        active_stations: activeStations,
        total_stations: hallStations.length,
        avg_efficiency_pct: rounded,
        status: classifyWorkerStatus(rounded),
        throughput_pieces_per_hour: throughput,
      };
    },
  );

  snapshot.halls = halls;

  const overallEff =
    snapshot.stations.reduce((acc, stn) => acc + stn.piecewise_efficiency_pct, 0) /
    Math.max(1, snapshot.stations.length);
  const skippedAlerts = snapshot.bundles.reduce(
    (count, bundle) =>
      count + bundle.stages.filter((stage) => stage.status === 'skipped').length,
    0,
  );
  const bundleDefects = snapshot.bundles.reduce(
    (sum, b) => sum + b.defective_pieces,
    0,
  );

  snapshot.kpis.overall_efficiency_pct = Number(overallEff.toFixed(1));
  snapshot.kpis.skipped_stage_alerts = skippedAlerts;
  snapshot.kpis.active_bundles = snapshot.bundles.length;
  snapshot.kpis.total_defective_pieces = Math.max(
    snapshot.kpis.total_defective_pieces,
    bundleDefects,
  );
  snapshot.kpis.dp_ratio = calculateDefectPerPiece(
    snapshot.kpis.total_defective_pieces,
    snapshot.kpis.total_pieces_produced,
  );
}

function cloneSnapshot(snapshot: FactorySnapshot): FactorySnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as FactorySnapshot;
}

export class FactoryOfflineSimulator {
  private state: FactorySnapshot;
  private eventSeq = 9005;

  constructor(initialState?: FactorySnapshot) {
    this.state = initialState ? cloneSnapshot(initialState) : createSeedSnapshot();
  }

  getSnapshot(): FactorySnapshot {
    return cloneSnapshot(this.state);
  }

  private nextEventId(): string {
    this.eventSeq += 1;
    return `EVT-${this.eventSeq}`;
  }

  private recordScanLog(
    station: StationNode,
    cardUid: string,
    category: RfidCardCategory,
    outcome: ScanResponse['outcome'],
    message: string,
    bundleId: string | null,
    finalPieceCount: number | null,
  ): ScanLogEntry {
    const entry: ScanLogEntry = {
      event_id: this.nextEventId(),
      timestamp: new Date().toISOString(),
      station_id: station.station_id,
      stage_code: station.stage_code,
      card_uid: cardUid,
      card_category: category,
      outcome,
      message,
      bundle_id: bundleId,
      final_piece_count: finalPieceCount,
    };
    this.state.scan_logs = [entry, ...this.state.scan_logs].slice(0, 40);
    this.state.timestamp = entry.timestamp;
    return entry;
  }

  scan(request: ScanRequest): ScanResponse {
    const station = this.state.stations.find(
      (s) => s.station_id === request.station_id,
    );
    if (!station) {
      throw new Error(`Unknown station: ${request.station_id}`);
    }

    const cardUid = request.card_uid.trim().toUpperCase();
    const category = inferCardCategory(cardUid);
    const finalPieceCount =
      typeof request.final_piece_count === 'number' && !Number.isNaN(request.final_piece_count)
        ? request.final_piece_count
        : null;

    // 1. Admin Override Card clears token locks & restores offline station
    if (category === 'admin') {
      const previousLock = station.locked_token_uid;
      station.locked_token_uid = null;
      if (station.status === 'offline') {
        station.status = station.active_bundle_id ? 'busy' : 'online';
      }
      const message = previousLock
        ? `Admin ${cardUid} cleared token lock (${previousLock}) on ${station.station_id}.`
        : `Admin ${cardUid} verified readiness on ${station.station_id}.`;
      recomputeAggregates(this.state);
      const event = this.recordScanLog(
        station,
        cardUid,
        category,
        'OK',
        message,
        station.active_bundle_id,
        finalPieceCount,
      );
      return {
        outcome: 'OK',
        message,
        event,
        snapshot: this.getSnapshot(),
      };
    }

    // 2. Worker Card assigns/activates operator on station
    if (category === 'worker') {
      const worker =
        this.state.workers.find((w) => w.card_uid === cardUid) ??
        ({
          worker_id: `OP-${cardUid.replace('WRK-', '')}`,
          name: `Operator ${cardUid}`,
          card_uid: cardUid,
          hall_id: station.hall_id,
          assigned_station_id: station.station_id,
          stage_code: station.stage_code,
          pieces_completed: 40,
          avg_cycle_seconds: station.target_cycle_seconds,
          efficiency_pct: 100,
          status: 'normal',
        } satisfies WorkerEfficiencyRow);

      if (!this.state.workers.some((w) => w.card_uid === cardUid)) {
        this.state.workers.push(worker);
      }

      for (const stn of this.state.stations) {
        if (stn.assigned_operator?.card_uid === cardUid && stn.station_id !== station.station_id) {
          stn.assigned_operator = null;
        }
      }

      worker.assigned_station_id = station.station_id;
      worker.stage_code = station.stage_code;
      worker.hall_id = station.hall_id;

      station.assigned_operator = {
        worker_id: worker.worker_id,
        name: worker.name,
        card_uid: worker.card_uid,
        hall_id: worker.hall_id,
        efficiency_pct: worker.efficiency_pct,
        status: worker.status,
      };
      if (station.status === 'offline') {
        station.status = station.active_bundle_id ? 'busy' : 'online';
      }

      const message = `Operator ${worker.name} (${cardUid}) clocked into ${station.station_id}.`;
      recomputeAggregates(this.state);
      const event = this.recordScanLog(
        station,
        cardUid,
        category,
        'OK',
        message,
        station.active_bundle_id,
        finalPieceCount,
      );
      return {
        outcome: 'OK',
        message,
        event,
        snapshot: this.getSnapshot(),
      };
    }

    // 3. End-of-Operation Token
    if (category === 'end_token') {
      if (cardUid !== station.end_token_uid) {
        const message = `Token ${cardUid} belongs to another device (expected ${station.end_token_uid} on ${station.station_id}).`;
        const event = this.recordScanLog(
          station,
          cardUid,
          category,
          'OTHER_DEVICE_END_TOKEN',
          message,
          station.active_bundle_id,
          finalPieceCount,
        );
        return {
          outcome: 'OTHER_DEVICE_END_TOKEN',
          message,
          event,
          snapshot: this.getSnapshot(),
        };
      }

      if (station.locked_token_uid === cardUid || !station.active_bundle_id) {
        station.locked_token_uid = cardUid;
        const message = `End token ${cardUid} is locked on ${station.station_id}; scan ADMIN-01 or a valid bundle to proceed.`;
        const event = this.recordScanLog(
          station,
          cardUid,
          category,
          'TOKEN_LOCKED',
          message,
          station.active_bundle_id,
          finalPieceCount,
        );
        return {
          outcome: 'TOKEN_LOCKED',
          message,
          event,
          snapshot: this.getSnapshot(),
        };
      }

      const bundle = this.state.bundles.find(
        (b) => b.bundle_id === station.active_bundle_id,
      );
      if (bundle) {
        const priorIncomplete = bundle.stages.some(
          (st, idx) =>
            idx < station.stage_order - 1 &&
            (st.status === 'pending' || st.status === 'skipped'),
        );
        if (priorIncomplete) {
          const message = `Cannot close ${station.stage_code} for ${bundle.bundle_id}: prior stages remain incomplete or skipped.`;
          const event = this.recordScanLog(
            station,
            cardUid,
            category,
            'INCOMPLETE_STAGES',
            message,
            bundle.bundle_id,
            finalPieceCount,
          );
          return {
            outcome: 'INCOMPLETE_STAGES',
            message,
            event,
            snapshot: this.getSnapshot(),
          };
        }

        const stageItem = bundle.stages.find((s) => s.stage_code === station.stage_code);
        if (stageItem) {
          stageItem.status = 'completed';
          stageItem.station_id = station.station_id;
          stageItem.operator_name = station.assigned_operator?.name ?? stageItem.operator_name;
          stageItem.completed_at = new Date().toISOString();
        }

        const nextStage = bundle.stages[station.stage_order];
        if (nextStage && nextStage.status === 'pending') {
          bundle.current_stage = nextStage.stage_code;
        }

        if (station.stage_code === 'STG-FIN' && finalPieceCount !== null) {
          const defects = Math.max(0, bundle.piece_count - finalPieceCount);
          bundle.defective_pieces = defects;
          this.state.kpis.total_defective_pieces += defects;
        }

        this.state.kpis.total_pieces_produced += bundle.piece_count;
        if (station.assigned_operator) {
          const workerRow = this.state.workers.find(
            (w) => w.worker_id === station.assigned_operator?.worker_id,
          );
          if (workerRow) {
            workerRow.pieces_completed += bundle.piece_count;
          }
        }
      }

      const completedBundleId = station.active_bundle_id;
      station.active_bundle_id = null;
      station.active_bundle_pieces = 0;
      station.status = 'online';
      station.locked_token_uid = cardUid;

      const message = `Stage ${station.stage_code} completed for ${completedBundleId ?? 'active batch'} via ${cardUid}.`;
      recomputeAggregates(this.state);
      const event = this.recordScanLog(
        station,
        cardUid,
        category,
        'OK',
        message,
        completedBundleId,
        finalPieceCount,
      );
      return {
        outcome: 'OK',
        message,
        event,
        snapshot: this.getSnapshot(),
      };
    }

    // 4. Bundle RFID Card
    if (station.locked_token_uid && station.locked_token_uid === cardUid) {
      const message = `Bundle token ${cardUid} is currently locked on ${station.station_id}.`;
      const event = this.recordScanLog(
        station,
        cardUid,
        category,
        'TOKEN_LOCKED',
        message,
        cardUid,
        finalPieceCount,
      );
      return {
        outcome: 'TOKEN_LOCKED',
        message,
        event,
        snapshot: this.getSnapshot(),
      };
    }

    let bundle = this.state.bundles.find((b) => b.bundle_id === cardUid);
    if (!bundle) {
      bundle = {
        bundle_id: cardUid,
        order_id: 'ORD-2026-8841',
        style_code: 'JKT-TECH-09',
        piece_count: 24,
        defective_pieces: 0,
        pass_number: 1,
        current_stage: station.stage_code,
        stages: STAGE_SEQUENCE.map((stg, index) => ({
          stage_code: stg.code,
          stage_label: stg.label,
          status:
            index + 1 < station.stage_order
              ? 'pending'
              : index + 1 === station.stage_order
                ? 'active'
                : 'pending',
          station_id: index + 1 === station.stage_order ? station.station_id : null,
          operator_name:
            index + 1 === station.stage_order
              ? (station.assigned_operator?.name ?? null)
              : null,
          completed_at: null,
          bypass_reason: null,
        })),
      };
      this.state.bundles.push(bundle);
    }

    // Check if any prior stage in the sequential pipeline is still pending or skipped
    const blockedPrior = bundle.stages.filter(
      (s, idx) =>
        idx < station.stage_order - 1 &&
        (s.status === 'pending' || s.status === 'skipped'),
    );

    if (blockedPrior.length > 0) {
      for (const prior of blockedPrior) {
        if (prior.status === 'pending') {
          prior.status = 'skipped';
        }
      }
      recomputeAggregates(this.state);
      const missingList = blockedPrior.map((s) => s.stage_code).join(', ');
      const message = `Incomplete prior stages (${missingList}) for ${bundle.bundle_id} at ${station.stage_code}.`;
      const event = this.recordScanLog(
        station,
        cardUid,
        category,
        'INCOMPLETE_STAGES',
        message,
        bundle.bundle_id,
        finalPieceCount,
      );
      return {
        outcome: 'INCOMPLETE_STAGES',
        message,
        event,
        snapshot: this.getSnapshot(),
      };
    }

    // Clear previous station assignment if bundle moved forward
    for (const stn of this.state.stations) {
      if (stn.active_bundle_id === bundle.bundle_id && stn.station_id !== station.station_id) {
        stn.active_bundle_id = null;
        stn.active_bundle_pieces = 0;
        stn.status = 'online';
      }
    }

    const targetStage = bundle.stages.find((s) => s.stage_code === station.stage_code);
    if (targetStage) {
      if (targetStage.status === 'completed') {
        bundle.pass_number += 1;
      }
      targetStage.status = 'active';
      targetStage.station_id = station.station_id;
      targetStage.operator_name = station.assigned_operator?.name ?? targetStage.operator_name;
    }

    bundle.current_stage = station.stage_code;
    station.active_bundle_id = bundle.bundle_id;
    station.active_bundle_pieces = bundle.piece_count;
    station.status = 'busy';
    station.elapsed_seconds = Math.max(12, Math.round(station.target_cycle_seconds * 0.85));
    station.locked_token_uid = null;

    if (station.stage_code === 'STG-FIN' && finalPieceCount !== null) {
      const defects = Math.max(0, bundle.piece_count - finalPieceCount);
      bundle.defective_pieces = defects;
    }

    station.piecewise_efficiency_pct = calculatePiecewiseEfficiency(
      station.target_cycle_seconds,
      station.elapsed_seconds,
      bundle.piece_count,
    );

    const message = `Bundle ${bundle.bundle_id} (${bundle.piece_count} pcs) routed to ${station.station_id} (${station.stage_code}).`;
    recomputeAggregates(this.state);
    const event = this.recordScanLog(
      station,
      cardUid,
      category,
      'OK',
      message,
      bundle.bundle_id,
      finalPieceCount,
    );
    return {
      outcome: 'OK',
      message,
      event,
      snapshot: this.getSnapshot(),
    };
  }

  bypassBundleStage(bundleId: string, request?: BypassRequest): BypassResponse {
    const bundle = this.state.bundles.find((b) => b.bundle_id === bundleId);
    if (!bundle) {
      throw new Error(`Bundle not found: ${bundleId}`);
    }

    const targetStage = request?.stage_code
      ? bundle.stages.find((s) => s.stage_code === request.stage_code)
      : bundle.stages.find((s) => s.status === 'skipped');

    if (!targetStage) {
      throw new Error(`No skipped stage found for bundle ${bundleId}`);
    }

    targetStage.status = 'bypassed';
    targetStage.bypass_reason =
      request?.reason ??
      `Supervisor override (${request?.supervisor_uid ?? 'ADMIN-01'})`;
    targetStage.completed_at = new Date().toISOString();

    const anchorStation =
      this.state.stations.find((s) => s.stage_code === targetStage.stage_code) ??
      this.state.stations[0];

    recomputeAggregates(this.state);
    const message = `Supervisor bypassed ${targetStage.stage_code} for ${bundle.bundle_id}.`;
    this.recordScanLog(
      anchorStation,
      request?.supervisor_uid ?? 'ADMIN-01',
      'admin',
      'OK',
      message,
      bundle.bundle_id,
      null,
    );

    return {
      bundle_id: bundle.bundle_id,
      bypassed_stage: targetStage.stage_code,
      message,
      snapshot: this.getSnapshot(),
    };
  }

  step(): FactorySnapshot {
    this.state.kpis.tick_count += 1;
    const tick = this.state.kpis.tick_count;

    for (const station of this.state.stations) {
      if (station.status === 'busy') {
        const delta = ((tick + station.stage_order) % 5) - 2;
        station.elapsed_seconds = Math.max(
          Math.round(station.target_cycle_seconds * 0.72),
          station.elapsed_seconds + delta * 3,
        );
        station.piecewise_efficiency_pct = calculatePiecewiseEfficiency(
          station.target_cycle_seconds,
          station.elapsed_seconds,
          Math.max(1, station.active_bundle_pieces),
        );

        if (station.assigned_operator) {
          station.assigned_operator.efficiency_pct = station.piecewise_efficiency_pct;
          station.assigned_operator.status = classifyWorkerStatus(
            station.piecewise_efficiency_pct,
          );

          const workerRow = this.state.workers.find(
            (w) => w.worker_id === station.assigned_operator?.worker_id,
          );
          if (workerRow) {
            workerRow.efficiency_pct = station.piecewise_efficiency_pct;
            workerRow.avg_cycle_seconds = station.elapsed_seconds;
            workerRow.status = station.assigned_operator.status;
          }
        }
      }
    }

    this.state.timestamp = new Date().toISOString();
    recomputeAggregates(this.state);
    return this.getSnapshot();
  }

  getDigitalProductPassport(orderId: string): DigitalProductPassport {
    const orderBundles = this.state.bundles.filter((b) => b.order_id === orderId);
    const activeSet = orderBundles.length > 0 ? orderBundles : this.state.bundles;

    const totalPieces = activeSet.reduce((sum, b) => sum + b.piece_count, 0);
    const defectivePieces = activeSet.reduce((sum, b) => sum + b.defective_pieces, 0);
    const dpRatio = calculateDefectPerPiece(defectivePieces, totalPieces);
    const firstPassYield =
      totalPieces > 0
        ? Number((((totalPieces - defectivePieces) / totalPieces) * 100).toFixed(1))
        : 100;

    const isCargo = orderId.endsWith('8842');
    const gtin14 = isCargo ? '04098765432109' : '04012345678901';
    const productName = isCargo
      ? 'Utility Cargo Workwear Trouser - Ripstop'
      : 'Technical Seam-Sealed Shell Jacket';

    const traceabilityEvents: DppTraceEvent[] = activeSet.flatMap((bundle) =>
      bundle.stages
        .filter((st) => st.status !== 'pending')
        .map((st) => ({
          stage_code: st.stage_code,
          stage_label: st.stage_label,
          station_id: st.station_id ?? 'UNASSIGNED',
          status: st.status,
          operator_id: st.operator_name ?? 'SYSTEM-SUPERVISOR',
          timestamp: st.completed_at ?? this.state.timestamp,
        })),
    );

    const sustainability = {
      carbon_footprint_kg_co2e: isCargo ? 6.4 : 8.2,
      recycled_content_pct: isCargo ? 62 : 74,
      repairability_score: isCargo ? 9.1 : 8.7,
      water_saved_liters: isCargo ? 1180 : 1450,
      energy_renewable_pct: 88,
    };

    const jsonLd: Record<string, unknown> = {
      '@context': [
        'https://www.w3.org/2018/credentials/v1',
        'https://ec.europa.eu/espr/dpp/v1',
      ],
      '@type': 'DigitalProductPassport',
      id: `urn:uuid:espr-${orderId.toLowerCase()}`,
      gtin14,
      orderId,
      productName,
      manufacturer: {
        name: 'Smart Apparel Manufacturing Co.',
        facilityId: 'FAC-CAI-01',
        lineId: this.state.line_id,
      },
      sustainabilityMetrics: {
        carbonFootprintKgCO2e: sustainability.carbon_footprint_kg_co2e,
        recycledContentPercentage: sustainability.recycled_content_pct,
        repairabilityIndexOutOf10: sustainability.repairability_score,
        waterSavedLiters: sustainability.water_saved_liters,
        renewableEnergySharePct: sustainability.energy_renewable_pct,
      },
      qualityTelemetry: {
        totalPieces,
        defectivePieces,
        defectPerPieceRatio: dpRatio,
        firstPassYieldPct: firstPassYield,
      },
      traceabilityStages: traceabilityEvents.map((evt) => ({
        stage: evt.stage_code,
        station: evt.station_id,
        status: evt.status,
        operator: evt.operator_id,
        timestamp: evt.timestamp,
      })),
    };

    return {
      order_id: orderId,
      gtin_14: gtin14,
      serial_number: `SN-${orderId}-001`,
      product_name: productName,
      batch_lot: `LOT-${orderId.slice(-4)}-A`,
      manufacturer: 'Smart Apparel Manufacturing Co.',
      sustainability,
      quality_kpis: {
        defective_pieces: defectivePieces,
        total_pieces: totalPieces,
        dp_ratio: dpRatio,
        first_pass_yield_pct: firstPassYield,
      },
      traceability_events: traceabilityEvents,
      json_ld: jsonLd,
    };
  }
}
