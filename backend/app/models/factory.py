"""SQLAlchemy ORM models for smart-factory-rfid-digital-twin persistence."""

from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


def utc_now() -> datetime:
    """Return timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


class OrderModel(Base):
    """Production order ORM model."""

    __tablename__ = "orders"

    order_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    style_code: Mapped[str] = mapped_column(String(64), nullable=False)
    target_pieces: Mapped[int] = mapped_column(Integer, nullable=False)
    completed_pieces: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class WorkerModel(Base):
    """Factory worker ORM model."""

    __tablename__ = "workers"

    worker_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    rfid_uid: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    role: Mapped[str] = mapped_column(String(32), nullable=False, default="operator")
    active_station_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    bundles_completed: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    pieces_completed: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    daily_efficiency_pct: Mapped[float] = mapped_column(Float, nullable=False, default=100.0)
    warning: Mapped[str] = mapped_column(String(16), nullable=False, default="normal")


class StationModel(Base):
    """Production station ORM model."""

    __tablename__ = "stations"

    station_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    stage_code: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    stage_order: Mapped[int] = mapped_column(Integer, nullable=False)
    is_cutting: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_final: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    assigned_end_token: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="online")
    operator_id: Mapped[Optional[str]] = mapped_column(
        String(64), ForeignKey("workers.worker_id", ondelete="SET NULL"), nullable=True
    )
    active_bundle_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    target_cycle_sec: Mapped[float] = mapped_column(Float, nullable=False)
    efficiency_pct: Mapped[float] = mapped_column(Float, nullable=False, default=100.0)
    efficiency_warning: Mapped[str] = mapped_column(String(16), nullable=False, default="normal")
    last_heartbeat_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class BundleModel(Base):
    """Production bundle ORM model."""

    __tablename__ = "bundles"

    bundle_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    rfid_uid: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    order_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("orders.order_id", ondelete="CASCADE"), index=True, nullable=False
    )
    pieces_per_token: Mapped[int] = mapped_column(Integer, nullable=False)
    completed_pieces: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    deficit_pieces: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    current_stage: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")


class StageExecutionModel(Base):
    """Stage execution & supervisor bypass persistence model."""

    __tablename__ = "stage_executions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    bundle_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("bundles.bundle_id", ondelete="CASCADE"), index=True, nullable=False
    )
    stage_code: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    station_id: Mapped[Optional[str]] = mapped_column(
        String(64), ForeignKey("stations.station_id", ondelete="SET NULL"), nullable=True
    )
    operator_id: Mapped[Optional[str]] = mapped_column(
        String(64), ForeignKey("workers.worker_id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    pass_number: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    duration_sec: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    efficiency_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    efficiency_warning: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    bypassed_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)


class ScanAuditLogModel(Base):
    """Persistent RFID scan audit trail."""

    __tablename__ = "scan_audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    timestamp: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True, nullable=False, default=utc_now
    )
    station_id: Mapped[str] = mapped_column(String(64), nullable=False)
    rfid_uid: Mapped[str] = mapped_column(String(64), nullable=False)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    outcome: Mapped[str] = mapped_column(String(64), nullable=False)
    message: Mapped[str] = mapped_column(String(512), nullable=False)
