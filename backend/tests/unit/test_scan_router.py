"""Unit tests for ScanRouterService priority rules."""

from sqlalchemy.orm import Session

from app.core.database import Base, create_db_engine
from app.repositories.factory_repo import SQLAlchemyFactoryRepository
from app.schemas.factory import ScanRequest
from app.services.efficiency_service import EfficiencyService
from app.services.scan_router import ScanRouterService, StationNotFoundError
from app.services.sequence_service import SequenceService
from app.services.snapshot_builder import SnapshotBuilder


def _build_router() -> tuple[object, Session, SQLAlchemyFactoryRepository, ScanRouterService]:
    engine = create_db_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    session = Session(bind=engine)
    repo = SQLAlchemyFactoryRepository(session)
    repo.seed_if_empty()

    eff = EfficiencyService()
    seq = SequenceService()
    snap = SnapshotBuilder(eff, seq)
    router = ScanRouterService(eff, seq, snap)
    return engine, session, repo, router


def test_admin_inspect_and_wrong_end_token_rejected() -> None:
    engine, session, repo, router = _build_router()
    try:
        admin_res = router.process_scan(
            repo, ScanRequest(station_id="ST-CUT-01", rfid_uid="ADMIN-999")
        )
        assert admin_res.success is True
        assert admin_res.outcome == "INSPECTED"

        wrong_end = router.process_scan(
            repo, ScanRequest(station_id="ST-CUT-01", rfid_uid="END-SEW-01")
        )
        assert wrong_end.success is False
        assert wrong_end.outcome == "OTHER_DEVICE_END_TOKEN"
    finally:
        session.close()
        engine.dispose()


def test_worker_login_logout_toggle() -> None:
    engine, session, repo, router = _build_router()
    try:
        logout_res = router.process_scan(
            repo, ScanRequest(station_id="ST-CUT-01", rfid_uid="WRK-001")
        )
        assert logout_res.success is True
        assert logout_res.outcome == "LOGGED_OUT"
        cut_station = next(s for s in logout_res.snapshot.stations if s.station_id == "ST-CUT-01")
        assert cut_station.operator_id is None

        login_res = router.process_scan(
            repo, ScanRequest(station_id="ST-CUT-01", rfid_uid="WRK-001")
        )
        assert login_res.success is True
        assert login_res.outcome == "LOGGED_IN"
        cut_station = next(s for s in login_res.snapshot.stations if s.station_id == "ST-CUT-01")
        assert cut_station.operator_id == "WRK-001"
    finally:
        session.close()
        engine.dispose()


def test_cutting_token_lock_and_double_open_rejection() -> None:
    engine, session, repo, router = _build_router()
    try:
        alloc1 = router.process_scan(
            repo, ScanRequest(station_id="ST-CUT-01", rfid_uid="BND-001")
        )
        assert alloc1.success is True
        assert alloc1.outcome == "ALLOCATED"

        # Same bundle cannot be re-allocated at cutting
        relock = router.process_scan(
            repo, ScanRequest(station_id="ST-CUT-01", rfid_uid="BND-001")
        )
        assert relock.success is False
        assert relock.outcome == "TOKEN_LOCKED"

        # Another pending bundle cannot open while cutting station is busy
        busy_cut = router.process_scan(
            repo, ScanRequest(station_id="ST-CUT-01", rfid_uid="BND-002")
        )
        assert busy_cut.success is False
        assert busy_cut.outcome == "BUNDLE_ALREADY_OPEN"

        # Complete cutting
        end_cut = router.process_scan(
            repo, ScanRequest(station_id="ST-CUT-01", rfid_uid="END-CUT-01")
        )
        assert end_cut.success is True
        assert end_cut.outcome == "STAGE_COMPLETED"

        # Intermediate station rejects double open
        sew_open = router.process_scan(
            repo, ScanRequest(station_id="ST-SEW-01", rfid_uid="BND-001")
        )
        assert sew_open.success is True
        sew_double = router.process_scan(
            repo, ScanRequest(station_id="ST-SEW-01", rfid_uid="BND-001")
        )
        assert sew_double.success is False
        assert sew_double.outcome == "BUNDLE_ALREADY_OPEN"
    finally:
        session.close()
        engine.dispose()


def test_rework_pass_number_and_unknown_station() -> None:
    engine, session, repo, router = _build_router()
    try:
        router.process_scan(repo, ScanRequest(station_id="ST-CUT-01", rfid_uid="BND-001"))
        router.process_scan(repo, ScanRequest(station_id="ST-CUT-01", rfid_uid="END-CUT-01"))

        router.process_scan(repo, ScanRequest(station_id="ST-SEW-01", rfid_uid="BND-001"))
        router.process_scan(repo, ScanRequest(station_id="ST-SEW-01", rfid_uid="END-SEW-01"))

        # Rework pass 2 at sewing
        rework = router.process_scan(
            repo, ScanRequest(station_id="ST-SEW-01", rfid_uid="BND-001")
        )
        assert rework.success is True
        bnd = next(b for b in rework.snapshot.bundles if b.bundle_id == "BND-001")
        sew_stage = next(s for s in bnd.stage_history if s.stage_code == "SEW")
        assert sew_stage.pass_number == 2
        assert sew_stage.status == "active"

        try:
            router.process_scan(repo, ScanRequest(station_id="ST-NOPE", rfid_uid="ADMIN-1"))
            assert False, "Expected StationNotFoundError"
        except StationNotFoundError:
            pass
    finally:
        session.close()
        engine.dispose()


def test_unrecognized_unknown_tokens_and_two_step_final_exit() -> None:
    engine, session, repo, router = _build_router()
    try:
        bad_prefix = router.process_scan(
            repo, ScanRequest(station_id="ST-CUT-01", rfid_uid="XYZ-123")
        )
        assert bad_prefix.success is False
        assert bad_prefix.outcome == "UNRECOGNIZED_RFID"

        unknown_bnd = router.process_scan(
            repo, ScanRequest(station_id="ST-CUT-01", rfid_uid="BND-999")
        )
        assert unknown_bnd.success is False
        assert unknown_bnd.outcome == "UNKNOWN_BUNDLE"

        unknown_wrk = router.process_scan(
            repo, ScanRequest(station_id="ST-CUT-01", rfid_uid="WRK-999")
        )
        assert unknown_wrk.success is False
        assert unknown_wrk.outcome == "UNKNOWN_WORKER"

        no_active_end = router.process_scan(
            repo, ScanRequest(station_id="ST-CUT-01", rfid_uid="END-CUT-01")
        )
        assert no_active_end.success is False
        assert no_active_end.outcome == "NO_ACTIVE_BUNDLE"

        # Two-step entry + END-QC-01 exit at final station
        for st_id, end_tok in [
            ("ST-CUT-01", "END-CUT-01"),
            ("ST-SEW-01", "END-SEW-01"),
            ("ST-ASM-01", "END-ASM-01"),
        ]:
            router.process_scan(repo, ScanRequest(station_id=st_id, rfid_uid="BND-001"))
            router.process_scan(repo, ScanRequest(station_id=st_id, rfid_uid=end_tok))

        qc_enter = router.process_scan(
            repo, ScanRequest(station_id="ST-QC-01", rfid_uid="BND-001")
        )
        assert qc_enter.success is True
        assert qc_enter.outcome == "STAGE_STARTED"

        qc_exit = router.process_scan(
            repo,
            ScanRequest(station_id="ST-QC-01", rfid_uid="END-QC-01", completed_pieces=12),
        )
        assert qc_exit.success is True
        assert qc_exit.outcome == "BUNDLE_COMPLETED"
    finally:
        session.close()
        engine.dispose()
