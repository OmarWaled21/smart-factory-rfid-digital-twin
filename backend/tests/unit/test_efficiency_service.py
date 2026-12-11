"""Unit tests for EfficiencyService."""

import pytest

from app.services.efficiency_service import EfficiencyService


def test_stage_efficiency_at_or_below_t_min_is_100() -> None:
    svc = EfficiencyService()
    target = 60.0  # T_min = 20.0

    assert svc.calculate_stage_efficiency(0.0, target) == (100.0, "normal")
    assert svc.calculate_stage_efficiency(10.0, target) == (100.0, "normal")
    assert svc.calculate_stage_efficiency(20.0, target) == (100.0, "normal")


def test_stage_efficiency_linear_zone_between_t_min_and_t() -> None:
    svc = EfficiencyService()
    target = 60.0  # T_min = 20.0, span = 40.0

    eff_mid, warn_mid = svc.calculate_stage_efficiency(40.0, target)
    assert eff_mid == 90.0
    assert warn_mid == "normal"

    eff_at_t, warn_at_t = svc.calculate_stage_efficiency(60.0, target)
    assert eff_at_t == 80.0
    assert warn_at_t == "normal"


def test_stage_efficiency_slow_zone_and_floor_10() -> None:
    svc = EfficiencyService()
    target = 60.0

    eff_over, warn_over = svc.calculate_stage_efficiency(90.0, target)
    assert eff_over == 40.0
    assert warn_over == "slow"

    eff_floor_exact, warn_floor_exact = svc.calculate_stage_efficiency(112.5, target)
    assert eff_floor_exact == 10.0
    assert warn_floor_exact == "slow"

    eff_extreme, warn_extreme = svc.calculate_stage_efficiency(500.0, target)
    assert eff_extreme == 10.0
    assert warn_extreme == "slow"


def test_stage_efficiency_invalid_inputs_raise() -> None:
    svc = EfficiencyService()
    with pytest.raises(ValueError):
        svc.calculate_stage_efficiency(10.0, 0.0)
    with pytest.raises(ValueError):
        svc.calculate_stage_efficiency(-1.0, 30.0)


def test_worker_daily_efficiency_and_warning_rules() -> None:
    svc = EfficiencyService()

    assert svc.calculate_worker_daily_efficiency([]) == (100.0, "normal")

    # All normal >= 80
    avg, warn = svc.calculate_worker_daily_efficiency([100.0, 90.0, 80.0])
    assert avg == 90.0
    assert warn == "normal"

    # Average >= 60, but one slow bundle (< 80) -> slow warning
    avg_slow_one, warn_slow_one = svc.calculate_worker_daily_efficiency([100.0, 75.0])
    assert avg_slow_one == 87.5
    assert warn_slow_one == "slow"

    # Average < 60 -> slow warning
    avg_low, warn_low = svc.calculate_worker_daily_efficiency([50.0, 50.0])
    assert avg_low == 50.0
    assert warn_low == "slow"


def test_hall_efficiency_mean_of_non_cutting_stages() -> None:
    svc = EfficiencyService()
    assert svc.calculate_hall_efficiency([]) == 100.0
    assert svc.calculate_hall_efficiency([100.0, 80.0, 90.0]) == 90.0
