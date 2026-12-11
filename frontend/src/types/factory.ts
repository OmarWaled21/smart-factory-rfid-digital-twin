export type StageCode = 'STG-CUT' | 'STG-SEW' | 'STG-ASM' | 'STG-FIN';

export type StationStatus = 'busy' | 'online' | 'offline';

export type WorkerStatus = 'normal' | 'slow';

export type BundleStageStatus =
  | 'completed'
  | 'bypassed'
  | 'active'
  | 'pending'
  | 'skipped';

export type ScanRoutingOutcome =
  | 'OK'
  | 'OTHER_DEVICE_END_TOKEN'
  | 'INCOMPLETE_STAGES'
  | 'TOKEN_LOCKED';

export type RfidCardCategory = 'admin' | 'worker' | 'bundle' | 'end_token';

/* ============================================================================
 * Backend FastAPI Contract DTOs (backend/app/schemas/factory.py)
 * ========================================================================== */

export type BackendOrderStatus = 'pending' | 'in_production' | 'completed' | 'has_deficit';
export type BackendBundleStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'completed_with_deficit';
export type BackendWorkerRole = 'operator' | 'assistant';

export interface BackendOrderState {
  order_id: string;
  style_code: string;
  target_pieces: number;
  completed_pieces: number;
  status: BackendOrderStatus;
}

export interface BackendStationState {
  station_id: string;
  name: string;
  stage_code: string;
  stage_order: number;
  is_cutting: boolean;
  is_final: boolean;
  status: StationStatus;
  operator_id: string | null;
  operator_name: string | null;
  active_bundle_id: string | null;
  target_cycle_sec: number;
  efficiency_pct: number;
  efficiency_warning: WorkerStatus;
  heartbeat_age_sec: number;
}

export interface BackendStageProgress {
  stage_code: string;
  status: BundleStageStatus;
  duration_sec: number | null;
  efficiency_pct: number | null;
  pass_number: number;
}

export interface BackendBundleState {
  bundle_id: string;
  rfid_uid: string;
  order_id: string;
  pieces_per_token: number;
  completed_pieces: number;
  deficit_pieces: number;
  current_stage: string | null;
  status: BackendBundleStatus;
  stage_history: BackendStageProgress[];
}

export interface BackendWorkerState {
  worker_id: string;
  rfid_uid: string;
  name: string;
  role: BackendWorkerRole;
  active_station_id: string | null;
  bundles_completed: number;
  pieces_completed: number;
  daily_efficiency_pct: number;
  warning: WorkerStatus;
}

export interface BackendScanEvent {
  timestamp: string;
  station_id: string;
  rfid_uid: string;
  action: string;
  outcome: string;
  message: string;
}

export interface BackendFactorySnapshot {
  hall_efficiency: number;
  active_order: BackendOrderState;
  stations: BackendStationState[];
  bundles: BackendBundleState[];
  workers: BackendWorkerState[];
  recent_scans: BackendScanEvent[];
}

export interface BackendScanRequest {
  station_id: string;
  rfid_uid: string;
  completed_pieces?: number | null;
}

export interface BackendScanResult {
  success: boolean;
  action: string;
  outcome: string;
  message: string;
  station_id: string;
  rfid_uid: string;
  bundle_id: string | null;
  snapshot: BackendFactorySnapshot;
}

export interface BackendBypassRequest {
  supervisor_id: string;
}

export interface BackendDppMaterial {
  material_name: string;
  percentage: number;
  origin_country: string;
  recycled: boolean;
}

export interface BackendDppKpis {
  target_pieces: number;
  completed_pieces: number;
  dozens_remainder: string;
  completion_percentage: number;
}

export interface BackendDigitalProductPassport {
  '@context': Record<string, unknown>;
  '@type': string;
  order_id: string;
  style_code: string;
  gtin14: string;
  materials: BackendDppMaterial[];
  weight_kg: number;
  carbon_footprint_kg_co2e: number;
  recycled_content_pct: number;
  repairability_score: number;
  kpis: BackendDppKpis;
}

/* ============================================================================
 * Frontend Digital Twin View Models (ISP)
 * ========================================================================== */

export interface OperatorSummary {
  worker_id: string;
  name: string;
  card_uid: string;
  hall_id: string;
  efficiency_pct: number;
  status: WorkerStatus;
}

export interface StationNode {
  station_id: string;
  station_name: string;
  stage_code: StageCode;
  stage_label: string;
  stage_order: number;
  hall_id: string;
  status: StationStatus;
  assigned_operator: OperatorSummary | null;
  active_bundle_id: string | null;
  active_bundle_pieces: number;
  target_cycle_seconds: number;
  elapsed_seconds: number;
  piecewise_efficiency_pct: number;
  end_token_uid: string;
  locked_token_uid: string | null;
}

export interface BundleStageProgress {
  stage_code: StageCode;
  stage_label: string;
  status: BundleStageStatus;
  station_id: string | null;
  operator_name: string | null;
  completed_at: string | null;
  bypass_reason: string | null;
}

export interface BundleRecord {
  bundle_id: string;
  order_id: string;
  style_code: string;
  piece_count: number;
  defective_pieces: number;
  pass_number: number;
  current_stage: StageCode;
  stages: BundleStageProgress[];
}

export interface ScanLogEntry {
  event_id: string;
  timestamp: string;
  station_id: string;
  stage_code: StageCode;
  card_uid: string;
  card_category: RfidCardCategory;
  outcome: ScanRoutingOutcome;
  raw_outcome?: string;
  message: string;
  bundle_id: string | null;
  final_piece_count: number | null;
}

export interface WorkerEfficiencyRow {
  worker_id: string;
  name: string;
  card_uid: string;
  hall_id: string;
  assigned_station_id: string | null;
  stage_code: StageCode;
  pieces_completed: number;
  avg_cycle_seconds: number;
  efficiency_pct: number;
  status: WorkerStatus;
}

export interface HallEfficiencySummary {
  hall_id: string;
  hall_name: string;
  active_stations: number;
  total_stations: number;
  avg_efficiency_pct: number;
  status: WorkerStatus;
  throughput_pieces_per_hour: number;
}

export interface FactoryKpis {
  overall_efficiency_pct: number;
  total_pieces_produced: number;
  total_defective_pieces: number;
  dp_ratio: number;
  active_bundles: number;
  skipped_stage_alerts: number;
  tick_count: number;
}

export interface FactorySnapshot {
  line_id: string;
  line_name: string;
  timestamp: string;
  simulation_mode: 'live' | 'fallback';
  stations: StationNode[];
  bundles: BundleRecord[];
  workers: WorkerEfficiencyRow[];
  halls: HallEfficiencySummary[];
  scan_logs: ScanLogEntry[];
  kpis: FactoryKpis;
}

export interface ScanRequest {
  station_id: string;
  card_uid: string;
  final_piece_count?: number | null;
}

export interface ScanResponse {
  outcome: ScanRoutingOutcome;
  raw_outcome?: string;
  message: string;
  event: ScanLogEntry;
  snapshot: FactorySnapshot;
}

export interface BypassRequest {
  stage_code?: StageCode;
  supervisor_uid?: string;
  reason?: string;
}

export interface BypassResponse {
  bundle_id: string;
  bypassed_stage: StageCode;
  message: string;
  snapshot: FactorySnapshot;
}

export interface SustainabilityMetrics {
  carbon_footprint_kg_co2e: number;
  recycled_content_pct: number;
  repairability_score: number;
  water_saved_liters: number;
  energy_renewable_pct: number;
}

export interface DppQualityKpis {
  defective_pieces: number;
  total_pieces: number;
  dp_ratio: number;
  first_pass_yield_pct: number;
}

export interface DppTraceEvent {
  stage_code: StageCode;
  stage_label: string;
  station_id: string;
  status: BundleStageStatus;
  operator_id: string;
  timestamp: string;
}

export interface DigitalProductPassport {
  order_id: string;
  gtin_14: string;
  serial_number: string;
  product_name: string;
  batch_lot: string;
  manufacturer: string;
  sustainability: SustainabilityMetrics;
  quality_kpis: DppQualityKpis;
  traceability_events: DppTraceEvent[];
  json_ld: Record<string, unknown>;
}

export interface PredefinedRfidCard {
  uid: string;
  label: string;
  category: RfidCardCategory;
  description: string;
}
