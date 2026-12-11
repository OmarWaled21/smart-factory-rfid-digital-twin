"""FastAPI HTTP and WebSocket endpoints for smart-factory-rfid-digital-twin."""

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect, status
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.repositories.factory_repo import IFactoryRepository, SQLAlchemyFactoryRepository
from app.schemas.factory import (
    BundleState,
    BypassRequest,
    DigitalProductPassport,
    FactorySnapshot,
    HealthResponse,
    ScanRequest,
    ScanResult,
)
from app.services.dpp_service import DppService
from app.services.efficiency_service import EfficiencyService
from app.services.factory_service import (
    BundleNotFoundError,
    FactoryService,
    OrderNotFoundError,
)
from app.services.scan_router import ScanRouterService, StationNotFoundError
from app.services.sequence_service import SequenceService
from app.services.simulator_service import SimulatorService
from app.services.snapshot_builder import SnapshotBuilder
from app.services.ws_manager import ws_manager


router = APIRouter()


def get_repository(db: Session = Depends(get_db)) -> IFactoryRepository:
    """Provide repository dependency backed by SQLAlchemy session."""
    return SQLAlchemyFactoryRepository(db)


def get_efficiency_service() -> EfficiencyService:
    """Provide EfficiencyService instance."""
    return EfficiencyService()


def get_sequence_service() -> SequenceService:
    """Provide SequenceService instance."""
    return SequenceService()


def get_snapshot_builder(
    efficiency: EfficiencyService = Depends(get_efficiency_service),
    sequence: SequenceService = Depends(get_sequence_service),
) -> SnapshotBuilder:
    """Provide SnapshotBuilder instance."""
    return SnapshotBuilder(efficiency, sequence)


def get_scan_router(
    efficiency: EfficiencyService = Depends(get_efficiency_service),
    sequence: SequenceService = Depends(get_sequence_service),
    snapshot_builder: SnapshotBuilder = Depends(get_snapshot_builder),
) -> ScanRouterService:
    """Provide ScanRouterService instance."""
    return ScanRouterService(efficiency, sequence, snapshot_builder)


def get_simulator_service(
    scan_router: ScanRouterService = Depends(get_scan_router),
    sequence: SequenceService = Depends(get_sequence_service),
    snapshot_builder: SnapshotBuilder = Depends(get_snapshot_builder),
) -> SimulatorService:
    """Provide SimulatorService instance."""
    return SimulatorService(scan_router, sequence, snapshot_builder)


def get_factory_service(
    sequence: SequenceService = Depends(get_sequence_service),
    snapshot_builder: SnapshotBuilder = Depends(get_snapshot_builder),
) -> FactoryService:
    """Provide FactoryService instance."""
    return FactoryService(sequence, snapshot_builder, DppService())


@router.get("/api/health", response_model=HealthResponse, tags=["health"])
def health_check() -> HealthResponse:
    """Return service liveness status."""
    settings = get_settings()
    return HealthResponse(status="ok", service=settings.app_name)


@router.get("/api/factory/state", response_model=FactorySnapshot, tags=["factory"])
def get_factory_state(
    repo: IFactoryRepository = Depends(get_repository),
    factory_service: FactoryService = Depends(get_factory_service),
) -> FactorySnapshot:
    """Return current complete FactorySnapshot."""
    return factory_service.get_state(repo)


@router.post("/api/factory/scan", response_model=ScanResult, tags=["factory"])
async def post_factory_scan(
    payload: ScanRequest,
    repo: IFactoryRepository = Depends(get_repository),
    scan_router: ScanRouterService = Depends(get_scan_router),
) -> ScanResult:
    """Process an RFID scan event and broadcast updated snapshot."""
    try:
        result = scan_router.process_scan(repo, payload)
    except StationNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)
        ) from exc

    await ws_manager.broadcast_snapshot(result.snapshot)
    return result


@router.post(
    "/api/factory/bundles/{bundle_id}/bypass",
    response_model=BundleState,
    tags=["factory"],
)
async def post_bundle_bypass(
    bundle_id: str,
    payload: BypassRequest,
    repo: IFactoryRepository = Depends(get_repository),
    factory_service: FactoryService = Depends(get_factory_service),
) -> BundleState:
    """Authorize supervisor bypass for skipped stages of a bundle."""
    try:
        bundle_state = factory_service.bypass_bundle_skipped_stages(
            repo, bundle_id=bundle_id, supervisor_id=payload.supervisor_id
        )
    except BundleNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)
        ) from exc

    snapshot = factory_service.get_state(repo)
    await ws_manager.broadcast_snapshot(snapshot)
    return bundle_state


@router.post(
    "/api/factory/simulator/step",
    response_model=FactorySnapshot,
    tags=["simulator"],
)
async def post_simulator_step(
    repo: IFactoryRepository = Depends(get_repository),
    simulator: SimulatorService = Depends(get_simulator_service),
) -> FactorySnapshot:
    """Advance the digital twin simulation by one deterministic step."""
    snapshot = simulator.step(repo)
    await ws_manager.broadcast_snapshot(snapshot)
    return snapshot


@router.get(
    "/api/factory/dpp/{order_id}",
    response_model=DigitalProductPassport,
    response_model_by_alias=True,
    tags=["dpp"],
)
def get_order_dpp(
    order_id: str,
    repo: IFactoryRepository = Depends(get_repository),
    factory_service: FactoryService = Depends(get_factory_service),
) -> DigitalProductPassport:
    """Return EU ESPR Digital Product Passport JSON-LD for an order."""
    try:
        return factory_service.get_digital_product_passport(repo, order_id)
    except OrderNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)
        ) from exc


@router.websocket("/ws/factory")
async def websocket_factory_stream(
    websocket: WebSocket,
    repo: IFactoryRepository = Depends(get_repository),
    factory_service: FactoryService = Depends(get_factory_service),
) -> None:
    """Stream live FactorySnapshot updates over WebSocket."""
    await ws_manager.connect(websocket)
    try:
        initial_snapshot = factory_service.get_state(repo)
        await websocket.send_json(initial_snapshot.model_dump(mode="json"))
        while True:
            await websocket.receive_text()
            repo.expire_all()
            refreshed = factory_service.get_state(repo)
            await websocket.send_json(refreshed.model_dump(mode="json"))
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)
    except Exception:
        ws_manager.disconnect(websocket)
