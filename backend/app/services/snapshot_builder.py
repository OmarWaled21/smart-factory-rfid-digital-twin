"""Builds FactorySnapshot DTOs from persisted repository state."""

from datetime import datetime, timezone
from typing import Dict, List

from app.models.factory import BundleModel, OrderModel, StationModel, WorkerModel
from app.repositories.factory_repo import IFactoryRepository, ensure_utc
from app.schemas.factory import (
    BundleState,
    FactorySnapshot,
    OrderState,
    ScanEvent,
    StationState,
    WorkerState,
)
from app.services.efficiency_service import EfficiencyService
from app.services.sequence_service import SequenceService


class SnapshotBuilder:
    """Assembles consistent FactorySnapshot views from database entities."""

    def __init__(
        self,
        efficiency_service: EfficiencyService,
        sequence_service: SequenceService,
    ) -> None:
        self._efficiency = efficiency_service
        self._sequence = sequence_service

    def build_bundle_state(
        self,
        bundle: BundleModel,
        ordered_stages: List[str],
        repo: IFactoryRepository,
    ) -> BundleState:
        """Build a BundleState including computed stage_history."""
        executions = repo.list_stage_executions(bundle.bundle_id)
        history = self._sequence.analyze_sequence(ordered_stages, executions)
        return BundleState(
            bundle_id=bundle.bundle_id,
            rfid_uid=bundle.rfid_uid,
            order_id=bundle.order_id,
            pieces_per_token=bundle.pieces_per_token,
            completed_pieces=bundle.completed_pieces,
            deficit_pieces=bundle.deficit_pieces,
            current_stage=bundle.current_stage,
            status=bundle.status,  # type: ignore[arg-type]
            stage_history=history,
        )

    def build_snapshot(
        self, repo: IFactoryRepository, recent_scans_limit: int = 50
    ) -> FactorySnapshot:
        """Assemble full FactorySnapshot from repository."""
        now = datetime.now(timezone.utc)
        order: OrderModel | None = repo.get_active_order()
        if order is None:
            order_state = OrderState(
                order_id="NONE",
                style_code="N/A",
                target_pieces=0,
                completed_pieces=0,
                status="pending",
            )
        else:
            order_state = OrderState(
                order_id=order.order_id,
                style_code=order.style_code,
                target_pieces=order.target_pieces,
                completed_pieces=order.completed_pieces,
                status=order.status,  # type: ignore[arg-type]
            )

        workers = repo.list_workers()
        worker_by_id: Dict[str, WorkerModel] = {w.worker_id: w for w in workers}

        stations: List[StationModel] = repo.list_stations()
        ordered_stages = [s.stage_code for s in stations]

        station_states: List[StationState] = []
        non_cutting_active_effs: List[float] = []
        for st in stations:
            op_name = (
                worker_by_id[st.operator_id].name
                if st.operator_id and st.operator_id in worker_by_id
                else None
            )
            last_hb = ensure_utc(st.last_heartbeat_at) or now
            hb_age = round(max(0.0, (now - last_hb).total_seconds()), 2)
            station_states.append(
                StationState(
                    station_id=st.station_id,
                    name=st.name,
                    stage_code=st.stage_code,
                    stage_order=st.stage_order,
                    is_cutting=st.is_cutting,
                    is_final=st.is_final,
                    status=st.status,  # type: ignore[arg-type]
                    operator_id=st.operator_id,
                    operator_name=op_name,
                    active_bundle_id=st.active_bundle_id,
                    target_cycle_sec=st.target_cycle_sec,
                    efficiency_pct=st.efficiency_pct,
                    efficiency_warning=st.efficiency_warning,  # type: ignore[arg-type]
                    heartbeat_age_sec=hb_age,
                )
            )
            if not st.is_cutting and st.status != "offline":
                non_cutting_active_effs.append(st.efficiency_pct)

        hall_efficiency = self._efficiency.calculate_hall_efficiency(
            non_cutting_active_effs
        )

        bundles = repo.list_bundles(order_id=order.order_id if order else None)
        bundle_states = [
            self.build_bundle_state(b, ordered_stages, repo) for b in bundles
        ]

        worker_states = [
            WorkerState(
                worker_id=w.worker_id,
                rfid_uid=w.rfid_uid,
                name=w.name,
                role=w.role,  # type: ignore[arg-type]
                active_station_id=w.active_station_id,
                bundles_completed=w.bundles_completed,
                pieces_completed=w.pieces_completed,
                daily_efficiency_pct=w.daily_efficiency_pct,
                warning=w.warning,  # type: ignore[arg-type]
            )
            for w in workers
        ]

        scans = repo.list_recent_scans(limit=recent_scans_limit)
        recent_scan_events = [
            ScanEvent(
                timestamp=(ensure_utc(s.timestamp) or now).isoformat(),
                station_id=s.station_id,
                rfid_uid=s.rfid_uid,
                action=s.action,
                outcome=s.outcome,
                message=s.message,
            )
            for s in scans
        ]

        return FactorySnapshot(
            hall_efficiency=hall_efficiency,
            active_order=order_state,
            stations=station_states,
            bundles=bundle_states,
            workers=worker_states,
            recent_scans=recent_scan_events,
        )
