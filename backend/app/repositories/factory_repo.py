"""Factory repository interface (DIP/ISP) and SQLAlchemy implementation."""

from abc import ABC, abstractmethod
from datetime import datetime, timezone
from typing import List, Optional

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.models.factory import (
    BundleModel,
    OrderModel,
    ScanAuditLogModel,
    StageExecutionModel,
    StationModel,
    WorkerModel,
)


def ensure_utc(dt: Optional[datetime]) -> Optional[datetime]:
    """Normalize naive datetimes returned by SQLite to UTC-aware datetimes."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


class IFactoryRepository(ABC):
    """Abstract repository contract for factory digital twin persistence."""

    @abstractmethod
    def seed_if_empty(self) -> None:
        """Seed deterministic baseline factory data when database is empty."""

    @abstractmethod
    def get_active_order(self) -> Optional[OrderModel]:
        """Fetch the currently active production order."""

    @abstractmethod
    def get_order(self, order_id: str) -> Optional[OrderModel]:
        """Fetch an order by its identifier."""

    @abstractmethod
    def list_stations(self) -> List[StationModel]:
        """Return all stations ordered by stage_order."""

    @abstractmethod
    def get_station(self, station_id: str) -> Optional[StationModel]:
        """Fetch a station by its identifier."""

    @abstractmethod
    def get_station_by_end_token(self, end_token: str) -> Optional[StationModel]:
        """Fetch the station bound to a dedicated END-* token."""

    @abstractmethod
    def list_workers(self) -> List[WorkerModel]:
        """Return all workers ordered by worker_id."""

    @abstractmethod
    def get_worker(self, worker_id: str) -> Optional[WorkerModel]:
        """Fetch a worker by worker_id."""

    @abstractmethod
    def get_worker_by_rfid(self, rfid_uid: str) -> Optional[WorkerModel]:
        """Fetch a worker by RFID UID."""

    @abstractmethod
    def list_bundles(self, order_id: Optional[str] = None) -> List[BundleModel]:
        """Return bundles, optionally filtered by order_id."""

    @abstractmethod
    def get_bundle(self, bundle_id: str) -> Optional[BundleModel]:
        """Fetch a bundle by bundle_id."""

    @abstractmethod
    def get_bundle_by_rfid(self, rfid_uid: str) -> Optional[BundleModel]:
        """Fetch a bundle by RFID UID."""

    @abstractmethod
    def list_stage_executions(self, bundle_id: str) -> List[StageExecutionModel]:
        """Return all stage execution records for a bundle."""

    @abstractmethod
    def list_all_stage_executions(self) -> List[StageExecutionModel]:
        """Return all stage execution records."""

    @abstractmethod
    def list_worker_completed_executions(self, worker_id: str) -> List[StageExecutionModel]:
        """Return completed stage executions recorded for a specific worker."""

    @abstractmethod
    def get_active_stage_execution(
        self, bundle_id: str, station_id: str
    ) -> Optional[StageExecutionModel]:
        """Fetch currently active stage execution for a bundle at a station."""

    @abstractmethod
    def add_stage_execution(self, execution: StageExecutionModel) -> StageExecutionModel:
        """Persist a new stage execution or supervisor bypass record."""

    @abstractmethod
    def add_scan_log(
        self,
        station_id: str,
        rfid_uid: str,
        action: str,
        outcome: str,
        message: str,
    ) -> ScanAuditLogModel:
        """Append an RFID scan audit log record."""

    @abstractmethod
    def list_recent_scans(self, limit: int = 50) -> List[ScanAuditLogModel]:
        """Return recent scan audit logs newest first."""

    @abstractmethod
    def commit(self) -> None:
        """Commit the current unit of work."""

    @abstractmethod
    def expire_all(self) -> None:
        """Expire cached ORM objects so subsequent reads reflect committed changes."""


class SQLAlchemyFactoryRepository(IFactoryRepository):
    """SQLAlchemy-backed repository supporting SQLite and PostgreSQL."""

    def __init__(self, db: Session) -> None:
        self._db = db

    def seed_if_empty(self) -> None:
        existing_order = self._db.execute(select(OrderModel)).scalar_one_or_none()
        if existing_order is not None:
            return

        now = datetime.now(timezone.utc)
        order = OrderModel(
            order_id="ORD-2026-001",
            style_code="ST-POLO-01",
            target_pieces=48,
            completed_pieces=0,
            status="pending",
            is_active=True,
        )
        self._db.add(order)

        workers = [
            WorkerModel(
                worker_id="WRK-001",
                rfid_uid="WRK-001",
                name="Operator One",
                role="operator",
                active_station_id="ST-CUT-01",
            ),
            WorkerModel(
                worker_id="WRK-002",
                rfid_uid="WRK-002",
                name="Operator Two",
                role="operator",
                active_station_id="ST-SEW-01",
            ),
            WorkerModel(
                worker_id="WRK-003",
                rfid_uid="WRK-003",
                name="Operator Three",
                role="operator",
                active_station_id="ST-ASM-01",
            ),
            WorkerModel(
                worker_id="WRK-004",
                rfid_uid="WRK-004",
                name="Assistant Four",
                role="assistant",
                active_station_id="ST-QC-01",
            ),
        ]
        self._db.add_all(workers)
        self._db.flush()

        stations = [
            StationModel(
                station_id="ST-CUT-01",
                name="Cutting Table 01",
                stage_code="CUT",
                stage_order=1,
                is_cutting=True,
                is_final=False,
                assigned_end_token="END-CUT-01",
                status="online",
                operator_id="WRK-001",
                target_cycle_sec=30.0,
                efficiency_pct=100.0,
                efficiency_warning="normal",
                last_heartbeat_at=now,
            ),
            StationModel(
                station_id="ST-SEW-01",
                name="Overlock Sewing 01",
                stage_code="SEW",
                stage_order=2,
                is_cutting=False,
                is_final=False,
                assigned_end_token="END-SEW-01",
                status="online",
                operator_id="WRK-002",
                target_cycle_sec=60.0,
                efficiency_pct=100.0,
                efficiency_warning="normal",
                last_heartbeat_at=now,
            ),
            StationModel(
                station_id="ST-ASM-01",
                name="Collar Assembly 01",
                stage_code="ASM",
                stage_order=3,
                is_cutting=False,
                is_final=False,
                assigned_end_token="END-ASM-01",
                status="online",
                operator_id="WRK-003",
                target_cycle_sec=45.0,
                efficiency_pct=100.0,
                efficiency_warning="normal",
                last_heartbeat_at=now,
            ),
            StationModel(
                station_id="ST-QC-01",
                name="Final QC Sorting 01",
                stage_code="QC",
                stage_order=4,
                is_cutting=False,
                is_final=True,
                assigned_end_token="END-QC-01",
                status="online",
                operator_id="WRK-004",
                target_cycle_sec=30.0,
                efficiency_pct=100.0,
                efficiency_warning="normal",
                last_heartbeat_at=now,
            ),
        ]
        self._db.add_all(stations)

        bundles = [
            BundleModel(
                bundle_id=f"BND-00{i}",
                rfid_uid=f"BND-00{i}",
                order_id="ORD-2026-001",
                pieces_per_token=12,
                completed_pieces=0,
                deficit_pieces=0,
                current_stage=None,
                status="pending",
            )
            for i in range(1, 5)
        ]
        self._db.add_all(bundles)
        self._db.commit()

    def get_active_order(self) -> Optional[OrderModel]:
        stmt = select(OrderModel).where(OrderModel.is_active.is_(True)).limit(1)
        return self._db.execute(stmt).scalar_one_or_none()

    def get_order(self, order_id: str) -> Optional[OrderModel]:
        stmt = select(OrderModel).where(OrderModel.order_id == order_id)
        return self._db.execute(stmt).scalar_one_or_none()

    def list_stations(self) -> List[StationModel]:
        stmt = select(StationModel).order_by(StationModel.stage_order.asc())
        return list(self._db.execute(stmt).scalars().all())

    def get_station(self, station_id: str) -> Optional[StationModel]:
        stmt = select(StationModel).where(StationModel.station_id == station_id)
        return self._db.execute(stmt).scalar_one_or_none()

    def get_station_by_end_token(self, end_token: str) -> Optional[StationModel]:
        stmt = select(StationModel).where(StationModel.assigned_end_token == end_token)
        return self._db.execute(stmt).scalar_one_or_none()

    def list_workers(self) -> List[WorkerModel]:
        stmt = select(WorkerModel).order_by(WorkerModel.worker_id.asc())
        return list(self._db.execute(stmt).scalars().all())

    def get_worker(self, worker_id: str) -> Optional[WorkerModel]:
        stmt = select(WorkerModel).where(WorkerModel.worker_id == worker_id)
        return self._db.execute(stmt).scalar_one_or_none()

    def get_worker_by_rfid(self, rfid_uid: str) -> Optional[WorkerModel]:
        stmt = select(WorkerModel).where(WorkerModel.rfid_uid == rfid_uid)
        return self._db.execute(stmt).scalar_one_or_none()

    def list_bundles(self, order_id: Optional[str] = None) -> List[BundleModel]:
        stmt = select(BundleModel)
        if order_id is not None:
            stmt = stmt.where(BundleModel.order_id == order_id)
        stmt = stmt.order_by(BundleModel.bundle_id.asc())
        return list(self._db.execute(stmt).scalars().all())

    def get_bundle(self, bundle_id: str) -> Optional[BundleModel]:
        stmt = select(BundleModel).where(BundleModel.bundle_id == bundle_id)
        return self._db.execute(stmt).scalar_one_or_none()

    def get_bundle_by_rfid(self, rfid_uid: str) -> Optional[BundleModel]:
        stmt = select(BundleModel).where(BundleModel.rfid_uid == rfid_uid)
        return self._db.execute(stmt).scalar_one_or_none()

    def list_stage_executions(self, bundle_id: str) -> List[StageExecutionModel]:
        stmt = (
            select(StageExecutionModel)
            .where(StageExecutionModel.bundle_id == bundle_id)
            .order_by(StageExecutionModel.id.asc())
        )
        return list(self._db.execute(stmt).scalars().all())

    def list_all_stage_executions(self) -> List[StageExecutionModel]:
        stmt = select(StageExecutionModel).order_by(StageExecutionModel.id.asc())
        return list(self._db.execute(stmt).scalars().all())

    def list_worker_completed_executions(self, worker_id: str) -> List[StageExecutionModel]:
        stmt = (
            select(StageExecutionModel)
            .where(
                StageExecutionModel.operator_id == worker_id,
                StageExecutionModel.status == "completed",
                StageExecutionModel.efficiency_pct.is_not(None),
            )
            .order_by(StageExecutionModel.id.asc())
        )
        return list(self._db.execute(stmt).scalars().all())

    def get_active_stage_execution(
        self, bundle_id: str, station_id: str
    ) -> Optional[StageExecutionModel]:
        stmt = (
            select(StageExecutionModel)
            .where(
                StageExecutionModel.bundle_id == bundle_id,
                StageExecutionModel.station_id == station_id,
                StageExecutionModel.status == "active",
            )
            .order_by(StageExecutionModel.id.desc())
            .limit(1)
        )
        return self._db.execute(stmt).scalar_one_or_none()

    def add_stage_execution(self, execution: StageExecutionModel) -> StageExecutionModel:
        self._db.add(execution)
        self._db.flush()
        return execution

    def add_scan_log(
        self,
        station_id: str,
        rfid_uid: str,
        action: str,
        outcome: str,
        message: str,
    ) -> ScanAuditLogModel:
        entry = ScanAuditLogModel(
            timestamp=datetime.now(timezone.utc),
            station_id=station_id,
            rfid_uid=rfid_uid,
            action=action,
            outcome=outcome,
            message=message,
        )
        self._db.add(entry)
        self._db.flush()
        return entry

    def list_recent_scans(self, limit: int = 50) -> List[ScanAuditLogModel]:
        stmt = select(ScanAuditLogModel).order_by(desc(ScanAuditLogModel.id)).limit(limit)
        return list(self._db.execute(stmt).scalars().all())

    def commit(self) -> None:
        self._db.commit()

    def expire_all(self) -> None:
        self._db.expire_all()
