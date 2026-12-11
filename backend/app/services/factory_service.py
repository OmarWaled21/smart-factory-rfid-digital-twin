"""High-level factory orchestration service."""

from app.repositories.factory_repo import IFactoryRepository
from app.schemas.factory import BundleState, DigitalProductPassport, FactorySnapshot
from app.services.dpp_service import DppService
from app.services.sequence_service import SequenceService
from app.services.snapshot_builder import SnapshotBuilder


class BundleNotFoundError(LookupError):
    """Raised when a bundle_id does not exist."""


class OrderNotFoundError(LookupError):
    """Raised when an order_id does not exist."""


class FactoryService:
    """Application facade for state retrieval, supervisor bypass, and DPP export."""

    def __init__(
        self,
        sequence_service: SequenceService,
        snapshot_builder: SnapshotBuilder,
        dpp_service: DppService,
    ) -> None:
        self._sequence = sequence_service
        self._snapshot = snapshot_builder
        self._dpp = dpp_service

    def get_state(self, repo: IFactoryRepository) -> FactorySnapshot:
        """Return current FactorySnapshot."""
        return self._snapshot.build_snapshot(repo)

    def bypass_bundle_skipped_stages(
        self, repo: IFactoryRepository, bundle_id: str, supervisor_id: str
    ) -> BundleState:
        """Authorize supervisor bypass of skipped stages for a bundle."""
        bundle = repo.get_bundle(bundle_id)
        if bundle is None:
            raise BundleNotFoundError(f"Unknown bundle_id: {bundle_id}")

        stations = repo.list_stations()
        ordered_stages = [s.stage_code for s in stations]
        non_final_stages = [s.stage_code for s in stations if not s.is_final]

        bypassed = self._sequence.bypass_skipped_stages(
            bundle_id=bundle.bundle_id,
            supervisor_id=supervisor_id,
            ordered_stages=ordered_stages,
            non_final_stages=non_final_stages,
            repo=repo,
        )
        bypassed_codes = ", ".join(rec.stage_code for rec in bypassed) or "none"
        repo.add_scan_log(
            station_id="SUPERVISOR",
            rfid_uid=bundle.rfid_uid,
            action="SUPERVISOR_BYPASS",
            outcome="BYPASSED",
            message=(
                f"Supervisor {supervisor_id} bypassed stages [{bypassed_codes}] "
                f"for bundle {bundle.bundle_id}."
            ),
        )
        repo.commit()
        return self._snapshot.build_bundle_state(bundle, ordered_stages, repo)

    def get_digital_product_passport(
        self, repo: IFactoryRepository, order_id: str
    ) -> DigitalProductPassport:
        """Generate EU ESPR Digital Product Passport JSON-LD for an order."""
        order = repo.get_order(order_id)
        if order is None:
            raise OrderNotFoundError(f"Unknown order_id: {order_id}")
        bundles = repo.list_bundles(order_id=order.order_id)
        return self._dpp.generate_passport(order, bundles)
