"""Digital twin simulation step service."""

from datetime import datetime, timedelta, timezone
from typing import List, Optional

from app.models.factory import BundleModel, StationModel
from app.repositories.factory_repo import IFactoryRepository
from app.schemas.factory import FactorySnapshot, ScanRequest
from app.services.scan_router import ScanRouterService
from app.services.sequence_service import SequenceService
from app.services.snapshot_builder import SnapshotBuilder


class SimulatorService:
    """Advances the RFID factory digital twin by one deterministic simulation step."""

    def __init__(
        self,
        scan_router: ScanRouterService,
        sequence_service: SequenceService,
        snapshot_builder: SnapshotBuilder,
    ) -> None:
        self._scan_router = scan_router
        self._sequence = sequence_service
        self._snapshot = snapshot_builder

    def step(self, repo: IFactoryRepository) -> FactorySnapshot:
        """Execute one deterministic digital-twin progression step."""
        stations: List[StationModel] = repo.list_stations()
        ordered_stages = [s.stage_code for s in stations]
        bundles: List[BundleModel] = repo.list_bundles()
        now = datetime.now(timezone.utc)

        # 1. Close any busy station from final -> cutting so downstream frees up first
        for station in reversed(stations):
            if station.active_bundle_id is not None:
                bundle = repo.get_bundle(station.active_bundle_id)
                active_exec = repo.get_active_stage_execution(
                    station.active_bundle_id, station.station_id
                )
                if active_exec is not None:
                    simulated_sec = max(1.0, station.target_cycle_sec * 0.55)
                    active_exec.started_at = now - timedelta(seconds=simulated_sec)

                pieces: Optional[int] = None
                if station.is_final and bundle is not None:
                    pieces = bundle.pieces_per_token - bundle.completed_pieces

                self._scan_router.process_scan(
                    repo,
                    ScanRequest(
                        station_id=station.station_id,
                        rfid_uid=station.assigned_end_token,
                        completed_pieces=pieces,
                    ),
                )
                return self._snapshot.build_snapshot(repo)

        # 2. Advance an in_progress bundle to the next pending stage if its station is free
        for station in reversed(stations):
            if station.is_cutting or station.active_bundle_id is not None:
                continue
            station_idx = ordered_stages.index(station.stage_code)
            prev_stage = ordered_stages[station_idx - 1] if station_idx > 0 else None

            for bundle in bundles:
                if bundle.status != "in_progress":
                    continue
                execs = repo.list_stage_executions(bundle.bundle_id)
                history = self._sequence.analyze_sequence(ordered_stages, execs)
                stage_status = history[station_idx].status
                prev_done = prev_stage is None or history[station_idx - 1].status in (
                    "completed",
                    "bypassed",
                )
                if stage_status == "pending" and prev_done:
                    self._scan_router.process_scan(
                        repo,
                        ScanRequest(
                            station_id=station.station_id,
                            rfid_uid=bundle.rfid_uid,
                        ),
                    )
                    return self._snapshot.build_snapshot(repo)

        # 3. Allocate a pending bundle at cutting if cutting station is idle
        cutting_station = next((s for s in stations if s.is_cutting), None)
        if cutting_station is not None and cutting_station.active_bundle_id is None:
            pending_bundle = next((b for b in bundles if b.status == "pending"), None)
            if pending_bundle is not None:
                self._scan_router.process_scan(
                    repo,
                    ScanRequest(
                        station_id=cutting_station.station_id,
                        rfid_uid=pending_bundle.rfid_uid,
                    ),
                )
                return self._snapshot.build_snapshot(repo)

        # 4. Refresh heartbeats when line is idle/completed
        for station in stations:
            station.last_heartbeat_at = now
        repo.commit()
        return self._snapshot.build_snapshot(repo)
