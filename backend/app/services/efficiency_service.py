"""Piecewise hierarchical efficiency calculation service."""

from typing import Literal, Optional, Sequence, Tuple


EfficiencyWarning = Literal["normal", "slow"]


class EfficiencyService:
    """Computes stage, worker, and hall efficiency metrics."""

    MIN_EFFICIENCY_FLOOR: float = 10.0
    SLOW_STAGE_THRESHOLD: float = 80.0
    WORKER_AVG_SLOW_THRESHOLD: float = 60.0

    def calculate_stage_efficiency(
        self, actual_sec: float, target_cycle_sec: float
    ) -> Tuple[float, EfficiencyWarning]:
        """Compute piecewise stage efficiency and warning level.

        - t <= T/3 -> 100.0 ("normal")
        - T/3 < t <= T -> linear decay from 100.0 to 80.0 ("normal")
        - t > T -> max(10.0, 80.0 - ((t - T) / T) * 80.0) ("slow")
        """
        if target_cycle_sec <= 0:
            raise ValueError("target_cycle_sec must be positive")
        if actual_sec < 0:
            raise ValueError("actual_sec cannot be negative")

        t_min = target_cycle_sec / 3.0
        if actual_sec <= t_min:
            return 100.0, "normal"

        if actual_sec <= target_cycle_sec:
            span = target_cycle_sec - t_min
            eff = 100.0 - ((actual_sec - t_min) / span) * 20.0
            return round(eff, 2), "normal"

        eff = 80.0 - ((actual_sec - target_cycle_sec) / target_cycle_sec) * 80.0
        return round(max(self.MIN_EFFICIENCY_FLOOR, eff), 2), "slow"

    def calculate_worker_daily_efficiency(
        self,
        bundle_efficiencies: Sequence[float],
        bundle_warnings: Optional[Sequence[EfficiencyWarning]] = None,
    ) -> Tuple[float, EfficiencyWarning]:
        """Compute worker daily efficiency as the mean of completed bundle efficiencies.

        Returns warning="slow" if any bundle was slow (< 80% or explicit "slow")
        or if the daily mean falls below 60.0%.
        """
        if not bundle_efficiencies:
            return 100.0, "normal"

        avg = round(sum(bundle_efficiencies) / len(bundle_efficiencies), 2)
        has_slow_bundle = any(eff < self.SLOW_STAGE_THRESHOLD for eff in bundle_efficiencies)
        if bundle_warnings is not None and any(w == "slow" for w in bundle_warnings):
            has_slow_bundle = True

        warning: EfficiencyWarning = (
            "slow" if (has_slow_bundle or avg < self.WORKER_AVG_SLOW_THRESHOLD) else "normal"
        )
        return avg, warning

    def calculate_hall_efficiency(self, non_cutting_stage_efficiencies: Sequence[float]) -> float:
        """Compute hall efficiency as the mean of non-cutting active stage efficiencies."""
        if not non_cutting_stage_efficiencies:
            return 100.0
        return round(
            sum(non_cutting_stage_efficiencies) / len(non_cutting_stage_efficiencies), 2
        )
