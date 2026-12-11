"""Pydantic v2 schemas matching the smart-factory-rfid-digital-twin contract."""

from typing import Any, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


OrderStatus = Literal["pending", "in_production", "completed", "has_deficit"]
StationStatus = Literal["busy", "online", "offline"]
EfficiencyWarning = Literal["normal", "slow"]
StageProgressStatus = Literal["completed", "bypassed", "active", "pending", "skipped"]
BundleStatus = Literal["pending", "in_progress", "completed", "completed_with_deficit"]
WorkerRole = Literal["operator", "assistant"]


class HealthResponse(BaseModel):
    """Health check response."""

    status: Literal["ok"] = "ok"
    service: str = "smart-factory-rfid-digital-twin"


class OrderState(BaseModel):
    """Active production order state."""

    order_id: str
    style_code: str
    target_pieces: int
    completed_pieces: int
    status: OrderStatus


class StationState(BaseModel):
    """Production line station telemetry and assignment."""

    station_id: str
    name: str
    stage_code: str
    stage_order: int
    is_cutting: bool
    is_final: bool
    status: StationStatus
    operator_id: Optional[str] = None
    operator_name: Optional[str] = None
    active_bundle_id: Optional[str] = None
    target_cycle_sec: float
    efficiency_pct: float
    efficiency_warning: EfficiencyWarning
    heartbeat_age_sec: float


class StageProgress(BaseModel):
    """Execution status of a single stage within a bundle's lifecycle."""

    stage_code: str
    status: StageProgressStatus
    duration_sec: Optional[float] = None
    efficiency_pct: Optional[float] = None
    pass_number: int = 1


class BundleState(BaseModel):
    """Bundle tracking state with full stage history."""

    bundle_id: str
    rfid_uid: str
    order_id: str
    pieces_per_token: int
    completed_pieces: int
    deficit_pieces: int
    current_stage: Optional[str] = None
    status: BundleStatus
    stage_history: List[StageProgress]


class WorkerState(BaseModel):
    """Operator or assistant shift productivity state."""

    worker_id: str
    rfid_uid: str
    name: str
    role: WorkerRole
    active_station_id: Optional[str] = None
    bundles_completed: int
    pieces_completed: int
    daily_efficiency_pct: float
    warning: EfficiencyWarning


class ScanEvent(BaseModel):
    """Audit log entry for an RFID scan event."""

    timestamp: str
    station_id: str
    rfid_uid: str
    action: str
    outcome: str
    message: str


class FactorySnapshot(BaseModel):
    """Complete real-time digital twin snapshot of the factory floor."""

    hall_efficiency: float
    active_order: OrderState
    stations: List[StationState]
    bundles: List[BundleState]
    workers: List[WorkerState]
    recent_scans: List[ScanEvent]


class ScanRequest(BaseModel):
    """Incoming RFID scan payload from an edge reader or simulator."""

    station_id: str = Field(..., min_length=1)
    rfid_uid: str = Field(..., min_length=1)
    completed_pieces: Optional[int] = Field(default=None)


class ScanResult(BaseModel):
    """Outcome of processing an RFID scan."""

    success: bool
    action: str
    outcome: str
    message: str
    station_id: str
    rfid_uid: str
    bundle_id: Optional[str] = None
    snapshot: FactorySnapshot


class BypassRequest(BaseModel):
    """Supervisor authorization payload for bypassing skipped stages."""

    supervisor_id: str = Field(..., min_length=1)


class DppMaterial(BaseModel):
    """Material composition entry for EU ESPR Digital Product Passport."""

    material_name: str
    percentage: float
    origin_country: str
    recycled: bool


class DppKpis(BaseModel):
    """Production KPIs embedded inside the Digital Product Passport."""

    target_pieces: int
    completed_pieces: int
    dozens_remainder: str
    completion_percentage: float


class DigitalProductPassport(BaseModel):
    """EU ESPR Digital Product Passport JSON-LD payload."""

    model_config = ConfigDict(populate_by_name=True)

    context: Any = Field(..., alias="@context")
    type: str = Field(default="DigitalProductPassport", alias="@type")
    order_id: str
    style_code: str
    gtin14: str
    materials: List[DppMaterial]
    weight_kg: float
    carbon_footprint_kg_co2e: float
    recycled_content_pct: float
    repairability_score: float
    kpis: DppKpis
