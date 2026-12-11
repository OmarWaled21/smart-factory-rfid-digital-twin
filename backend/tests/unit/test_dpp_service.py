"""Unit tests for DppService."""

from app.models.factory import BundleModel, OrderModel
from app.services.dpp_service import DppService


def test_dozens_remainder_formatting() -> None:
    assert DppService.format_dozens_remainder(0) == "0D + 0P"
    assert DppService.format_dozens_remainder(5) == "0D + 5P"
    assert DppService.format_dozens_remainder(12) == "1D + 0P"
    assert DppService.format_dozens_remainder(51) == "4D + 3P"
    assert DppService.format_dozens_remainder(48) == "4D + 0P"


def test_generate_passport_json_ld_and_kpis() -> None:
    svc = DppService()
    order = OrderModel(
        order_id="ORD-2026-001",
        style_code="ST-POLO-01",
        target_pieces=48,
        completed_pieces=39,
        status="in_production",
        is_active=True,
    )
    bundles = [
        BundleModel(
            bundle_id="BND-001",
            rfid_uid="BND-001",
            order_id="ORD-2026-001",
            pieces_per_token=12,
            completed_pieces=12,
            deficit_pieces=0,
            current_stage="QC",
            status="completed",
        )
    ]

    dpp = svc.generate_passport(order, bundles)
    dumped = dpp.model_dump(by_alias=True)

    assert "@context" in dumped
    assert len(dumped["gtin14"]) == 14
    assert dumped["gtin14"].isdigit()
    assert len(dumped["materials"]) >= 1
    assert dumped["weight_kg"] > 0
    assert dumped["carbon_footprint_kg_co2e"] > 0
    assert dumped["recycled_content_pct"] == 20.0
    assert dumped["repairability_score"] > 0
    assert dumped["kpis"]["target_pieces"] == 48
    assert dumped["kpis"]["completed_pieces"] == 39
    assert dumped["kpis"]["dozens_remainder"] == "3D + 3P"
    assert dumped["kpis"]["completion_percentage"] == 81.25
