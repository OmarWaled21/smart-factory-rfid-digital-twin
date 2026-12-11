"""Integration tests for FastAPI HTTP and WebSocket endpoints."""

from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.core.database import Base, create_db_engine, get_db
from app.main import create_app
from app.repositories.factory_repo import SQLAlchemyFactoryRepository


@pytest.fixture()
def client() -> Generator[TestClient, None, None]:
    """Provide an isolated TestClient backed by an in-memory SQLite database."""
    engine = create_db_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    with TestingSessionLocal() as seed_session:
        SQLAlchemyFactoryRepository(seed_session).seed_if_empty()

    def override_get_db() -> Generator[Session, None, None]:
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app = create_app()
    app.dependency_overrides[get_db] = override_get_db

    # Disable lifespan DB init against disk during isolated tests
    app.router.lifespan_context = _noop_lifespan

    with TestClient(app) as test_client:
        yield test_client
    engine.dispose()


from contextlib import asynccontextmanager
from typing import AsyncIterator
from fastapi import FastAPI


@asynccontextmanager
async def _noop_lifespan(_app: FastAPI) -> AsyncIterator[None]:
    yield


def test_health_and_initial_state(client: TestClient) -> None:
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json() == {
        "status": "ok",
        "service": "smart-factory-rfid-digital-twin",
    }

    state = client.get("/api/factory/state")
    assert state.status_code == 200
    data = state.json()
    assert data["hall_efficiency"] == 100.0
    assert data["active_order"]["order_id"] == "ORD-2026-001"
    assert data["active_order"]["status"] == "pending"
    assert len(data["stations"]) == 4
    assert len(data["bundles"]) == 4
    assert len(data["workers"]) == 4
    assert data["recent_scans"] == []


def test_full_lifecycle_cutting_to_final_qc_and_dpp(client: TestClient) -> None:
    # 1. Cutting
    res = client.post(
        "/api/factory/scan",
        json={"station_id": "ST-CUT-01", "rfid_uid": "BND-001"},
    )
    assert res.status_code == 200
    assert res.json()["success"] is True
    assert res.json()["outcome"] == "ALLOCATED"

    res = client.post(
        "/api/factory/scan",
        json={"station_id": "ST-CUT-01", "rfid_uid": "END-CUT-01"},
    )
    assert res.status_code == 200
    assert res.json()["outcome"] == "STAGE_COMPLETED"

    # 2. Sewing
    assert client.post(
        "/api/factory/scan",
        json={"station_id": "ST-SEW-01", "rfid_uid": "BND-001"},
    ).json()["success"]
    assert client.post(
        "/api/factory/scan",
        json={"station_id": "ST-SEW-01", "rfid_uid": "END-SEW-01"},
    ).json()["success"]

    # 3. Assembly
    assert client.post(
        "/api/factory/scan",
        json={"station_id": "ST-ASM-01", "rfid_uid": "BND-001"},
    ).json()["success"]
    assert client.post(
        "/api/factory/scan",
        json={"station_id": "ST-ASM-01", "rfid_uid": "END-ASM-01"},
    ).json()["success"]

    # 4. Final QC & sorting
    final = client.post(
        "/api/factory/scan",
        json={
            "station_id": "ST-QC-01",
            "rfid_uid": "BND-001",
            "completed_pieces": 12,
        },
    )
    assert final.status_code == 200
    final_data = final.json()
    assert final_data["success"] is True
    assert final_data["outcome"] == "BUNDLE_COMPLETED"

    snapshot = final_data["snapshot"]
    bnd = next(b for b in snapshot["bundles"] if b["bundle_id"] == "BND-001")
    assert bnd["status"] == "completed"
    assert bnd["completed_pieces"] == 12
    assert bnd["deficit_pieces"] == 0
    assert all(s["status"] == "completed" for s in bnd["stage_history"])
    assert snapshot["active_order"]["completed_pieces"] == 12
    assert snapshot["active_order"]["status"] == "in_production"

    # DPP endpoint check
    dpp_res = client.get("/api/factory/dpp/ORD-2026-001")
    assert dpp_res.status_code == 200
    dpp = dpp_res.json()
    assert "@context" in dpp
    assert len(dpp["gtin14"]) == 14
    assert dpp["kpis"]["completed_pieces"] == 12
    assert dpp["kpis"]["dozens_remainder"] == "1D + 0P"
    assert dpp["kpis"]["completion_percentage"] == 25.0


def test_deficit_and_over_completion_rejection(client: TestClient) -> None:
    # Move BND-002 cleanly through CUT -> SEW -> ASM
    for st_id, end_tok in [
        ("ST-CUT-01", "END-CUT-01"),
        ("ST-SEW-01", "END-SEW-01"),
        ("ST-ASM-01", "END-ASM-01"),
    ]:
        client.post("/api/factory/scan", json={"station_id": st_id, "rfid_uid": "BND-002"})
        client.post("/api/factory/scan", json={"station_id": st_id, "rfid_uid": end_tok})

    # Over-completion rejected
    over = client.post(
        "/api/factory/scan",
        json={"station_id": "ST-QC-01", "rfid_uid": "BND-002", "completed_pieces": 15},
    )
    assert over.status_code == 200
    assert over.json()["success"] is False
    assert over.json()["outcome"] == "OVER_COMPLETION_REJECTED"

    # Deficit completion accepted and tracked
    deficit = client.post(
        "/api/factory/scan",
        json={"station_id": "ST-QC-01", "rfid_uid": "BND-002", "completed_pieces": 10},
    )
    assert deficit.status_code == 200
    assert deficit.json()["success"] is True
    assert deficit.json()["outcome"] == "BUNDLE_COMPLETED_WITH_DEFICIT"
    bnd2 = next(
        b for b in deficit.json()["snapshot"]["bundles"] if b["bundle_id"] == "BND-002"
    )
    assert bnd2["status"] == "completed_with_deficit"
    assert bnd2["completed_pieces"] == 10
    assert bnd2["deficit_pieces"] == 2


def test_incomplete_stages_blocked_until_supervisor_bypass(client: TestClient) -> None:
    # Complete CUT and ASM only (skip SEW)
    client.post("/api/factory/scan", json={"station_id": "ST-CUT-01", "rfid_uid": "BND-003"})
    client.post("/api/factory/scan", json={"station_id": "ST-CUT-01", "rfid_uid": "END-CUT-01"})
    client.post("/api/factory/scan", json={"station_id": "ST-ASM-01", "rfid_uid": "BND-003"})
    client.post("/api/factory/scan", json={"station_id": "ST-ASM-01", "rfid_uid": "END-ASM-01"})

    # Final QC rejects due to skipped SEW
    blocked = client.post(
        "/api/factory/scan",
        json={"station_id": "ST-QC-01", "rfid_uid": "BND-003", "completed_pieces": 12},
    )
    assert blocked.status_code == 200
    assert blocked.json()["success"] is False
    assert blocked.json()["outcome"] == "INCOMPLETE_STAGES"

    # Supervisor bypass endpoint authorizes skipped stage
    bypass_res = client.post(
        "/api/factory/bundles/BND-003/bypass",
        json={"supervisor_id": "SUP-01"},
    )
    assert bypass_res.status_code == 200
    bypass_data = bypass_res.json()
    sew_stage = next(s for s in bypass_data["stage_history"] if s["stage_code"] == "SEW")
    assert sew_stage["status"] == "bypassed"

    # Final QC now succeeds
    completed = client.post(
        "/api/factory/scan",
        json={"station_id": "ST-QC-01", "rfid_uid": "BND-003", "completed_pieces": 12},
    )
    assert completed.status_code == 200
    assert completed.json()["success"] is True
    assert completed.json()["outcome"] == "BUNDLE_COMPLETED"


def test_simulator_step_advances_production_and_websocket_streams(
    client: TestClient,
) -> None:
    with client.websocket_connect("/ws/factory") as ws:
        initial = ws.receive_json()
        assert initial["active_order"]["order_id"] == "ORD-2026-001"
        assert initial["active_order"]["status"] == "pending"

        # Trigger simulator step via HTTP and verify WS receives live broadcast
        step1 = client.post("/api/factory/simulator/step")
        assert step1.status_code == 200
        assert step1.json()["active_order"]["status"] == "in_production"

        ws_msg = ws.receive_json()
        assert ws_msg["active_order"]["status"] == "in_production"
        assert len(ws_msg["recent_scans"]) >= 1

    # Run enough simulator steps to finish one full bundle (8 actions per bundle)
    snapshot = None
    for _ in range(7):
        resp = client.post("/api/factory/simulator/step")
        assert resp.status_code == 200
        snapshot = resp.json()

    assert snapshot is not None
    bnd1 = next(b for b in snapshot["bundles"] if b["bundle_id"] == "BND-001")
    assert bnd1["status"] == "completed"
    assert snapshot["active_order"]["completed_pieces"] == 12


def test_not_found_errors_return_404(client: TestClient) -> None:
    assert (
        client.post(
            "/api/factory/scan",
            json={"station_id": "ST-UNKNOWN", "rfid_uid": "ADMIN-1"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/factory/bundles/BND-UNKNOWN/bypass",
            json={"supervisor_id": "SUP-01"},
        ).status_code
        == 404
    )
    assert client.get("/api/factory/dpp/ORD-UNKNOWN").status_code == 404


def test_zero_config_lifespan_initializes_sqlite(tmp_path, monkeypatch) -> None:
    import app.core.database as db_mod
    import app.main as main_mod

    db_file = tmp_path / "test_twin.db"
    test_engine = create_db_engine(f"sqlite:///{db_file}")
    test_session_local = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)

    monkeypatch.setattr(db_mod, "engine", test_engine)
    monkeypatch.setattr(db_mod, "SessionLocal", test_session_local)
    monkeypatch.setattr(main_mod, "engine", test_engine)
    monkeypatch.setattr(main_mod, "SessionLocal", test_session_local)

    app = main_mod.create_app()
    with TestClient(app) as tc:
        resp = tc.get("/api/factory/state")
        assert resp.status_code == 200
        assert resp.json()["active_order"]["order_id"] == "ORD-2026-001"
    test_engine.dispose()
