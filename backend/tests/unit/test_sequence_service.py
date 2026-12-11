"""Unit tests for SequenceService."""

from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.core.database import Base, create_db_engine
from app.models.factory import StageExecutionModel
from app.repositories.factory_repo import SQLAlchemyFactoryRepository
from app.services.sequence_service import SequenceService


def _make_memory_repo() -> tuple[object, Session, SQLAlchemyFactoryRepository]:
    engine = create_db_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    session = Session(bind=engine)
    repo = SQLAlchemyFactoryRepository(session)
    repo.seed_if_empty()
    return engine, session, repo


def test_analyze_sequence_detects_skipped_active_and_pending_stages() -> None:
    svc = SequenceService()
    ordered = ["CUT", "SEW", "ASM", "QC"]
    now = datetime.now(timezone.utc)
    execs = [
        StageExecutionModel(
            bundle_id="BND-001",
            stage_code="CUT",
            status="completed",
            pass_number=1,
            started_at=now,
            completed_at=now,
            duration_sec=12.0,
            efficiency_pct=96.0,
        ),
        StageExecutionModel(
            bundle_id="BND-001",
            stage_code="ASM",
            status="active",
            pass_number=1,
            started_at=now,
        ),
    ]

    history = svc.analyze_sequence(ordered, execs)
    assert [h.stage_code for h in history] == ordered
    assert history[0].status == "completed"
    assert history[0].efficiency_pct == 96.0
    assert history[1].status == "skipped"
    assert history[2].status == "active"
    assert history[3].status == "pending"


def test_incomplete_prior_stages_and_supervisor_bypass() -> None:
    engine, session, repo = _make_memory_repo()
    try:
        svc = SequenceService()
        ordered = ["CUT", "SEW", "ASM", "QC"]
        now = datetime.now(timezone.utc)

        repo.add_stage_execution(
            StageExecutionModel(
                bundle_id="BND-001",
                stage_code="CUT",
                station_id="ST-CUT-01",
                status="completed",
                pass_number=1,
                started_at=now,
                completed_at=now,
                duration_sec=10.0,
                efficiency_pct=100.0,
            )
        )
        repo.add_stage_execution(
            StageExecutionModel(
                bundle_id="BND-001",
                stage_code="ASM",
                station_id="ST-ASM-01",
                status="completed",
                pass_number=1,
                started_at=now,
                completed_at=now,
                duration_sec=15.0,
                efficiency_pct=100.0,
            )
        )
        repo.commit()

        execs = repo.list_stage_executions("BND-001")
        assert svc.get_incomplete_prior_stages(ordered, "QC", execs) == ["SEW"]

        bypassed = svc.bypass_skipped_stages(
            bundle_id="BND-001",
            supervisor_id="SUP-01",
            ordered_stages=ordered,
            non_final_stages=["CUT", "SEW", "ASM"],
            repo=repo,
        )
        repo.commit()
        assert len(bypassed) == 1
        assert bypassed[0].stage_code == "SEW"
        assert bypassed[0].bypassed_by == "SUP-01"

        updated_execs = repo.list_stage_executions("BND-001")
        assert svc.get_incomplete_prior_stages(ordered, "QC", updated_execs) == []
        history = svc.analyze_sequence(ordered, updated_execs)
        assert history[1].status == "bypassed"
    finally:
        session.close()
        engine.dispose()


def test_next_pass_number_for_rework() -> None:
    svc = SequenceService()
    execs = [
        StageExecutionModel(bundle_id="BND-001", stage_code="SEW", status="completed", pass_number=1)
    ]
    assert svc.get_next_pass_number("SEW", execs) == 2
    assert svc.get_next_pass_number("ASM", execs) == 1
