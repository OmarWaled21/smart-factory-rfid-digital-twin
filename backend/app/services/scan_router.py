"""Strict-priority RFID scan routing engine."""

from datetime import datetime, timezone
from typing import List, Optional

from app.models.factory import BundleModel, StageExecutionModel, StationModel
from app.repositories.factory_repo import IFactoryRepository, ensure_utc
from app.schemas.factory import ScanRequest, ScanResult
from app.services.efficiency_service import EfficiencyService, EfficiencyWarning
from app.services.sequence_service import SequenceService
from app.services.snapshot_builder import SnapshotBuilder


class StationNotFoundError(LookupError):
    """Raised when a scan references an unknown station_id."""


class ScanRouterService:
    """Routes incoming RFID scans according to strict factory priority rules."""

    def __init__(
        self,
        efficiency_service: EfficiencyService,
        sequence_service: SequenceService,
        snapshot_builder: SnapshotBuilder,
    ) -> None:
        self._efficiency = efficiency_service
        self._sequence = sequence_service
        self._snapshot = snapshot_builder

    def process_scan(
        self, repo: IFactoryRepository, request: ScanRequest
    ) -> ScanResult:
        """Process an RFID scan event through the strict 6-level priority router."""
        station = repo.get_station(request.station_id)
        if station is None:
            raise StationNotFoundError(f"Unknown station_id: {request.station_id}")

        now = datetime.now(timezone.utc)
        station.last_heartbeat_at = now
        rfid = request.rfid_uid.strip()

        # Priority 1: Admin inspection (ADMIN-*)
        if rfid.startswith("ADMIN-"):
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=True,
                action="ADMIN_INSPECT",
                outcome="INSPECTED",
                message=f"Admin token {rfid} inspected station {station.station_id}.",
                bundle_id=station.active_bundle_id,
            )

        # Priority 2: Dedicated End-Token (END-*)
        if rfid.startswith("END-"):
            return self._handle_end_token(
                repo=repo,
                station=station,
                rfid=rfid,
                completed_pieces=request.completed_pieces,
                now=now,
            )

        # Priority 3: Worker login/logout (WRK-*)
        if rfid.startswith("WRK-"):
            return self._handle_worker_token(repo=repo, station=station, rfid=rfid)

        # Priority 4, 5, 6: Bundle token routing (BND-*)
        if rfid.startswith("BND-"):
            bundle = repo.get_bundle_by_rfid(rfid)
            if bundle is None:
                return self._record_and_build(
                    repo=repo,
                    station_id=station.station_id,
                    rfid_uid=rfid,
                    success=False,
                    action="BUNDLE_LOOKUP",
                    outcome="UNKNOWN_BUNDLE",
                    message=f"Bundle RFID {rfid} is not registered.",
                    bundle_id=None,
                )

            # Priority 4: Cutting allocation
            if station.is_cutting:
                return self._handle_cutting_allocation(
                    repo=repo, station=station, bundle=bundle, rfid=rfid, now=now
                )

            # Priority 6: Final sorting station
            if station.is_final:
                return self._handle_final_station_bundle(
                    repo=repo,
                    station=station,
                    bundle=bundle,
                    rfid=rfid,
                    completed_pieces=request.completed_pieces,
                    now=now,
                )

            # Priority 5: Intermediate stage entry
            return self._handle_intermediate_entry(
                repo=repo, station=station, bundle=bundle, rfid=rfid, now=now
            )

        return self._record_and_build(
            repo=repo,
            station_id=station.station_id,
            rfid_uid=rfid,
            success=False,
            action="UNKNOWN_TOKEN",
            outcome="UNRECOGNIZED_RFID",
            message=f"RFID token {rfid} does not match a supported prefix.",
            bundle_id=None,
        )

    def _handle_end_token(
        self,
        repo: IFactoryRepository,
        station: StationModel,
        rfid: str,
        completed_pieces: Optional[int],
        now: datetime,
    ) -> ScanResult:
        assigned_station = repo.get_station_by_end_token(rfid)
        if assigned_station is None or assigned_station.station_id != station.station_id:
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=False,
                action="END_STAGE",
                outcome="OTHER_DEVICE_END_TOKEN",
                message=(
                    f"End token {rfid} is not assigned to station {station.station_id}."
                ),
                bundle_id=station.active_bundle_id,
            )

        if station.active_bundle_id is None:
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=False,
                action="END_STAGE",
                outcome="NO_ACTIVE_BUNDLE",
                message=f"No active bundle open on station {station.station_id}.",
                bundle_id=None,
            )

        bundle = repo.get_bundle(station.active_bundle_id)
        if bundle is None:
            station.active_bundle_id = None
            station.status = "online"
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=False,
                action="END_STAGE",
                outcome="NO_ACTIVE_BUNDLE",
                message="Active bundle reference missing; station reset to online.",
                bundle_id=None,
            )

        if station.is_final:
            return self._finalize_bundle_at_final_station(
                repo=repo,
                station=station,
                bundle=bundle,
                rfid=rfid,
                completed_pieces=completed_pieces,
                now=now,
            )

        execution = repo.get_active_stage_execution(bundle.bundle_id, station.station_id)
        duration_sec = 0.1
        if execution is not None and execution.started_at is not None:
            started = ensure_utc(execution.started_at) or now
            duration_sec = max(0.1, round((now - started).total_seconds(), 2))

        eff, warning = self._efficiency.calculate_stage_efficiency(
            duration_sec, station.target_cycle_sec
        )
        if execution is not None:
            execution.status = "completed"
            execution.completed_at = now
            execution.duration_sec = duration_sec
            execution.efficiency_pct = eff
            execution.efficiency_warning = warning

        station.efficiency_pct = eff
        station.efficiency_warning = warning
        station.active_bundle_id = None
        station.status = "online"

        operator_id = (
            execution.operator_id if execution and execution.operator_id else station.operator_id
        )
        self._update_worker_metrics(repo, operator_id, pieces_delta=0, increment_bundle=True)

        return self._record_and_build(
            repo=repo,
            station_id=station.station_id,
            rfid_uid=rfid,
            success=True,
            action="END_STAGE",
            outcome="STAGE_COMPLETED",
            message=(
                f"Bundle {bundle.bundle_id} completed {station.stage_code} "
                f"with {eff:.1f}% efficiency."
            ),
            bundle_id=bundle.bundle_id,
        )

    def _handle_worker_token(
        self, repo: IFactoryRepository, station: StationModel, rfid: str
    ) -> ScanResult:
        worker = repo.get_worker_by_rfid(rfid)
        if worker is None:
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=False,
                action="WORKER_AUTH",
                outcome="UNKNOWN_WORKER",
                message=f"Worker RFID {rfid} is not registered.",
                bundle_id=station.active_bundle_id,
            )

        if worker.active_station_id == station.station_id:
            worker.active_station_id = None
            station.operator_id = None
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=True,
                action="WORKER_LOGOUT",
                outcome="LOGGED_OUT",
                message=f"{worker.name} logged out from {station.station_id}.",
                bundle_id=station.active_bundle_id,
            )

        if worker.active_station_id is not None:
            prev_station = repo.get_station(worker.active_station_id)
            if prev_station is not None and prev_station.operator_id == worker.worker_id:
                prev_station.operator_id = None

        if station.operator_id is not None and station.operator_id != worker.worker_id:
            prev_worker = repo.get_worker(station.operator_id)
            if prev_worker is not None and prev_worker.active_station_id == station.station_id:
                prev_worker.active_station_id = None

        station.operator_id = worker.worker_id
        worker.active_station_id = station.station_id
        return self._record_and_build(
            repo=repo,
            station_id=station.station_id,
            rfid_uid=rfid,
            success=True,
            action="WORKER_LOGIN",
            outcome="LOGGED_IN",
            message=f"{worker.name} logged in at {station.station_id}.",
            bundle_id=station.active_bundle_id,
        )

    def _handle_cutting_allocation(
        self,
        repo: IFactoryRepository,
        station: StationModel,
        bundle: BundleModel,
        rfid: str,
        now: datetime,
    ) -> ScanResult:
        existing_execs = repo.list_stage_executions(bundle.bundle_id)
        if bundle.status != "pending" or len(existing_execs) > 0:
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=False,
                action="CUTTING_ALLOCATE",
                outcome="TOKEN_LOCKED",
                message=f"Bundle {bundle.bundle_id} is already allocated and locked.",
                bundle_id=bundle.bundle_id,
            )

        if station.active_bundle_id is not None:
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=False,
                action="CUTTING_ALLOCATE",
                outcome="BUNDLE_ALREADY_OPEN",
                message=(
                    f"Station {station.station_id} already has active bundle "
                    f"{station.active_bundle_id}."
                ),
                bundle_id=station.active_bundle_id,
            )

        bundle.status = "in_progress"
        bundle.current_stage = station.stage_code
        station.active_bundle_id = bundle.bundle_id
        station.status = "busy"

        repo.add_stage_execution(
            StageExecutionModel(
                bundle_id=bundle.bundle_id,
                stage_code=station.stage_code,
                station_id=station.station_id,
                operator_id=station.operator_id,
                status="active",
                pass_number=1,
                started_at=now,
            )
        )

        order = repo.get_order(bundle.order_id)
        if order is not None and order.status == "pending":
            order.status = "in_production"

        return self._record_and_build(
            repo=repo,
            station_id=station.station_id,
            rfid_uid=rfid,
            success=True,
            action="CUTTING_ALLOCATE",
            outcome="ALLOCATED",
            message=f"Bundle {bundle.bundle_id} allocated at cutting station {station.station_id}.",
            bundle_id=bundle.bundle_id,
        )

    def _handle_intermediate_entry(
        self,
        repo: IFactoryRepository,
        station: StationModel,
        bundle: BundleModel,
        rfid: str,
        now: datetime,
    ) -> ScanResult:
        if station.active_bundle_id is not None:
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=False,
                action="STAGE_ENTRY",
                outcome="BUNDLE_ALREADY_OPEN",
                message=(
                    f"Station {station.station_id} already has bundle "
                    f"{station.active_bundle_id} open."
                ),
                bundle_id=station.active_bundle_id,
            )

        if bundle.status in ("completed", "completed_with_deficit"):
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=False,
                action="STAGE_ENTRY",
                outcome="BUNDLE_ALREADY_COMPLETED",
                message=f"Bundle {bundle.bundle_id} is already finalized.",
                bundle_id=bundle.bundle_id,
            )

        executions = repo.list_stage_executions(bundle.bundle_id)
        pass_number = self._sequence.get_next_pass_number(station.stage_code, executions)

        bundle.status = "in_progress"
        bundle.current_stage = station.stage_code
        station.active_bundle_id = bundle.bundle_id
        station.status = "busy"

        repo.add_stage_execution(
            StageExecutionModel(
                bundle_id=bundle.bundle_id,
                stage_code=station.stage_code,
                station_id=station.station_id,
                operator_id=station.operator_id,
                status="active",
                pass_number=pass_number,
                started_at=now,
            )
        )

        order = repo.get_order(bundle.order_id)
        if order is not None and order.status == "pending":
            order.status = "in_production"

        return self._record_and_build(
            repo=repo,
            station_id=station.station_id,
            rfid_uid=rfid,
            success=True,
            action="STAGE_ENTRY",
            outcome="STAGE_STARTED",
            message=(
                f"Bundle {bundle.bundle_id} started {station.stage_code} "
                f"(pass {pass_number})."
            ),
            bundle_id=bundle.bundle_id,
        )

    def _handle_final_station_bundle(
        self,
        repo: IFactoryRepository,
        station: StationModel,
        bundle: BundleModel,
        rfid: str,
        completed_pieces: Optional[int],
        now: datetime,
    ) -> ScanResult:
        if bundle.status in ("completed", "completed_with_deficit"):
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=False,
                action="FINAL_SORT",
                outcome="BUNDLE_ALREADY_COMPLETED",
                message=f"Bundle {bundle.bundle_id} is already finalized.",
                bundle_id=bundle.bundle_id,
            )

        if station.active_bundle_id is not None and (
            station.active_bundle_id != bundle.bundle_id or completed_pieces is None
        ):
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=False,
                action="FINAL_SORT",
                outcome="BUNDLE_ALREADY_OPEN",
                message=(
                    f"Station {station.station_id} already has bundle "
                    f"{station.active_bundle_id} open."
                ),
                bundle_id=station.active_bundle_id,
            )

        ordered_stages = [s.stage_code for s in repo.list_stations()]
        executions = repo.list_stage_executions(bundle.bundle_id)
        incomplete = self._sequence.get_incomplete_prior_stages(
            ordered_stages, station.stage_code, executions
        )
        if incomplete:
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=False,
                action="FINAL_SORT",
                outcome="INCOMPLETE_STAGES",
                message=(
                    f"Bundle {bundle.bundle_id} has incomplete prior stages: "
                    f"{', '.join(incomplete)}."
                ),
                bundle_id=bundle.bundle_id,
            )

        if completed_pieces is not None:
            return self._finalize_bundle_at_final_station(
                repo=repo,
                station=station,
                bundle=bundle,
                rfid=rfid,
                completed_pieces=completed_pieces,
                now=now,
            )

        pass_number = self._sequence.get_next_pass_number(station.stage_code, executions)
        bundle.status = "in_progress"
        bundle.current_stage = station.stage_code
        station.active_bundle_id = bundle.bundle_id
        station.status = "busy"

        repo.add_stage_execution(
            StageExecutionModel(
                bundle_id=bundle.bundle_id,
                stage_code=station.stage_code,
                station_id=station.station_id,
                operator_id=station.operator_id,
                status="active",
                pass_number=pass_number,
                started_at=now,
            )
        )

        return self._record_and_build(
            repo=repo,
            station_id=station.station_id,
            rfid_uid=rfid,
            success=True,
            action="STAGE_ENTRY",
            outcome="STAGE_STARTED",
            message=f"Bundle {bundle.bundle_id} entered final stage {station.stage_code}.",
            bundle_id=bundle.bundle_id,
        )

    def _finalize_bundle_at_final_station(
        self,
        repo: IFactoryRepository,
        station: StationModel,
        bundle: BundleModel,
        rfid: str,
        completed_pieces: Optional[int],
        now: datetime,
    ) -> ScanResult:
        ordered_stages = [s.stage_code for s in repo.list_stations()]
        executions = repo.list_stage_executions(bundle.bundle_id)
        incomplete = self._sequence.get_incomplete_prior_stages(
            ordered_stages, station.stage_code, executions
        )
        if incomplete:
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=False,
                action="FINAL_SORT",
                outcome="INCOMPLETE_STAGES",
                message=(
                    f"Bundle {bundle.bundle_id} has incomplete prior stages: "
                    f"{', '.join(incomplete)}."
                ),
                bundle_id=bundle.bundle_id,
            )

        target_remaining = bundle.pieces_per_token - bundle.completed_pieces
        pieces = completed_pieces if completed_pieces is not None else target_remaining
        if pieces < 0 or pieces > target_remaining:
            return self._record_and_build(
                repo=repo,
                station_id=station.station_id,
                rfid_uid=rfid,
                success=False,
                action="FINAL_SORT",
                outcome="OVER_COMPLETION_REJECTED",
                message=(
                    f"Completed pieces ({pieces}) exceeds target remaining "
                    f"({target_remaining}) for bundle {bundle.bundle_id}."
                ),
                bundle_id=bundle.bundle_id,
            )

        active_exec = repo.get_active_stage_execution(bundle.bundle_id, station.station_id)
        duration_sec = 0.1
        if active_exec is not None and active_exec.started_at is not None:
            started = ensure_utc(active_exec.started_at) or now
            duration_sec = max(0.1, round((now - started).total_seconds(), 2))

        eff, warning = self._efficiency.calculate_stage_efficiency(
            duration_sec, station.target_cycle_sec
        )
        if active_exec is not None:
            active_exec.status = "completed"
            active_exec.completed_at = now
            active_exec.duration_sec = duration_sec
            active_exec.efficiency_pct = eff
            active_exec.efficiency_warning = warning
            operator_id = active_exec.operator_id or station.operator_id
        else:
            pass_number = self._sequence.get_next_pass_number(station.stage_code, executions)
            repo.add_stage_execution(
                StageExecutionModel(
                    bundle_id=bundle.bundle_id,
                    stage_code=station.stage_code,
                    station_id=station.station_id,
                    operator_id=station.operator_id,
                    status="completed",
                    pass_number=pass_number,
                    started_at=now,
                    completed_at=now,
                    duration_sec=duration_sec,
                    efficiency_pct=eff,
                    efficiency_warning=warning,
                )
            )
            operator_id = station.operator_id

        bundle.completed_pieces += pieces
        bundle.deficit_pieces = max(0, bundle.pieces_per_token - bundle.completed_pieces)
        bundle.current_stage = station.stage_code
        bundle.status = (
            "completed" if bundle.deficit_pieces == 0 else "completed_with_deficit"
        )

        station.efficiency_pct = eff
        station.efficiency_warning = warning
        station.active_bundle_id = None
        station.status = "online"

        self._update_worker_metrics(
            repo, operator_id, pieces_delta=pieces, increment_bundle=True
        )
        self._recalculate_order_state(repo, bundle.order_id)

        outcome = (
            "BUNDLE_COMPLETED"
            if bundle.deficit_pieces == 0
            else "BUNDLE_COMPLETED_WITH_DEFICIT"
        )
        return self._record_and_build(
            repo=repo,
            station_id=station.station_id,
            rfid_uid=rfid,
            success=True,
            action="FINAL_SORT",
            outcome=outcome,
            message=(
                f"Bundle {bundle.bundle_id} finalized: {bundle.completed_pieces}/"
                f"{bundle.pieces_per_token} pieces (deficit {bundle.deficit_pieces})."
            ),
            bundle_id=bundle.bundle_id,
        )

    def _update_worker_metrics(
        self,
        repo: IFactoryRepository,
        operator_id: Optional[str],
        pieces_delta: int,
        increment_bundle: bool,
    ) -> None:
        if operator_id is None:
            return
        worker = repo.get_worker(operator_id)
        if worker is None:
            return
        if increment_bundle:
            worker.bundles_completed += 1
        worker.pieces_completed += pieces_delta

        completed_execs = repo.list_worker_completed_executions(worker.worker_id)
        efficiencies = [
            ex.efficiency_pct for ex in completed_execs if ex.efficiency_pct is not None
        ]
        warnings: List[EfficiencyWarning] = [
            (ex.efficiency_warning if ex.efficiency_warning in ("normal", "slow") else "normal")  # type: ignore[misc]
            for ex in completed_execs
            if ex.efficiency_pct is not None
        ]
        daily_eff, daily_warning = self._efficiency.calculate_worker_daily_efficiency(
            efficiencies, warnings
        )
        worker.daily_efficiency_pct = daily_eff
        worker.warning = daily_warning

    def _recalculate_order_state(self, repo: IFactoryRepository, order_id: str) -> None:
        order = repo.get_order(order_id)
        if order is None:
            return
        bundles = repo.list_bundles(order_id=order_id)
        order.completed_pieces = sum(b.completed_pieces for b in bundles)

        if not bundles:
            return
        all_done = all(
            b.status in ("completed", "completed_with_deficit") for b in bundles
        )
        any_started = any(b.status != "pending" for b in bundles)
        any_deficit = any(b.deficit_pieces > 0 for b in bundles)

        if all_done:
            if any_deficit or order.completed_pieces < order.target_pieces:
                order.status = "has_deficit"
            else:
                order.status = "completed"
        elif any_started:
            order.status = "in_production"
        else:
            order.status = "pending"

    def _record_and_build(
        self,
        repo: IFactoryRepository,
        station_id: str,
        rfid_uid: str,
        success: bool,
        action: str,
        outcome: str,
        message: str,
        bundle_id: Optional[str],
    ) -> ScanResult:
        repo.add_scan_log(
            station_id=station_id,
            rfid_uid=rfid_uid,
            action=action,
            outcome=outcome,
            message=message,
        )
        repo.commit()
        snapshot = self._snapshot.build_snapshot(repo)
        return ScanResult(
            success=success,
            action=action,
            outcome=outcome,
            message=message,
            station_id=station_id,
            rfid_uid=rfid_uid,
            bundle_id=bundle_id,
            snapshot=snapshot,
        )
