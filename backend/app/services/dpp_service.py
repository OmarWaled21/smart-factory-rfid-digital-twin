"""EU ESPR Digital Product Passport (DPP) JSON-LD generator."""

from typing import List

from app.models.factory import BundleModel, OrderModel
from app.schemas.factory import DigitalProductPassport, DppKpis, DppMaterial


class DppService:
    """Generates EU ESPR compliant Digital Product Passports in JSON-LD."""

    ESPR_CONTEXT = {
        "@vocab": "https://schema.org/",
        "espr": "https://ec.europa.eu/espr/dpp/v1/",
        "gtin14": "https://schema.org/gtin14",
        "carbon_footprint_kg_co2e": "espr:carbonFootprintKgCO2e",
        "recycled_content_pct": "espr:recycledContentPercentage",
        "repairability_score": "espr:repairabilityScore",
    }

    @staticmethod
    def format_dozens_remainder(pieces: int) -> str:
        """Format piece count as dozens and remainder (e.g. 51 -> '4D + 3P')."""
        safe_pieces = max(0, pieces)
        dozens = safe_pieces // 12
        remainder = safe_pieces % 12
        return f"{dozens}D + {remainder}P"

    @staticmethod
    def _compute_gtin14(style_code: str) -> str:
        """Generate a valid 14-digit GS1 GTIN-14 with mod-10 check digit."""
        digits_only = "".join(ch for ch in style_code if ch.isdigit())
        numeric_seed = (digits_only + "8412345678901")[:13].rjust(13, "0")
        total = 0
        for idx, ch in enumerate(numeric_seed):
            weight = 3 if idx % 2 == 0 else 1
            total += int(ch) * weight
        check_digit = (10 - (total % 10)) % 10
        return f"{numeric_seed}{check_digit}"

    def generate_passport(
        self, order: OrderModel, bundles: List[BundleModel]
    ) -> DigitalProductPassport:
        """Build JSON-LD Digital Product Passport for a production order."""
        completed = order.completed_pieces
        target = order.target_pieces
        completion_pct = round((completed / target) * 100.0, 2) if target > 0 else 0.0

        piece_basis = completed if completed > 0 else target
        weight_kg = round(piece_basis * 0.24, 3)
        carbon_kg = round(piece_basis * 2.85, 3)

        materials = [
            DppMaterial(
                material_name="Organic Combed Cotton",
                percentage=75.0,
                origin_country="EG",
                recycled=False,
            ),
            DppMaterial(
                material_name="Recycled Polyester (rPET)",
                percentage=20.0,
                origin_country="TR",
                recycled=True,
            ),
            DppMaterial(
                material_name="Elastane",
                percentage=5.0,
                origin_country="DE",
                recycled=False,
            ),
        ]

        recycled_pct = round(sum(m.percentage for m in materials if m.recycled), 2)

        return DigitalProductPassport(
            context=self.ESPR_CONTEXT,
            type="DigitalProductPassport",
            order_id=order.order_id,
            style_code=order.style_code,
            gtin14=self._compute_gtin14(order.style_code),
            materials=materials,
            weight_kg=weight_kg,
            carbon_footprint_kg_co2e=carbon_kg,
            recycled_content_pct=recycled_pct,
            repairability_score=8.4,
            kpis=DppKpis(
                target_pieces=target,
                completed_pieces=completed,
                dozens_remainder=self.format_dozens_remainder(completed),
                completion_percentage=completion_pct,
            ),
        )
