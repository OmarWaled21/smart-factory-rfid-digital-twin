"""Sequence integrity analysis and supervisor bypass service."""

from datetime import datetime, timezone
from typing import List, Optional, Sequence

from app.models.factory import StageExecutionModel
from app.repositories.factory_repo import IFactoryRepository
from app.schemas.factory import StageProgress, StageProgressStatus


class SequenceService:
    """Analyzes bundle stage sequences and manages supervisor-approved bypasses."""

    def analyze_sequence(
        self,
        ordered_stages: Sequence[str],
        executions: Sequence[StageExecutionModel],
    ) -> List[StageProgress]:
        """Classify every stage in the production line for a bundle."""
        by_stage: dict[str, List[StageExecutionModel]] = {code: [] for code in ordered_stages}
        for ex in executions:
            if ex.stage_code in by_stage:
                by_stage[ex.stage_code].append(ex)

        # Determine highest stage index that has any execution activity
        furthest_active_idx = -1
        for idx, code in enumerate(ordered_stages):
            if by_stage[code]:
                furthest_active_idx = idx

        history: List[StageProgress] = []
        for idx, code in enumerate(ordered_stages):
            stage_execs = by_stage[code]
            if not stage_execs:
                status: StageProgressStatus = (
                    "skipped" if idx < furthest_active_idx else "pending"
                )
                history.append(
                    StageProgress(
                        stage_code=code,
                        status=status,
                        duration_sec=None,
                        efficiency_pct=None,
                        pass_number=1,
                    )
                )
                continue

            active_exec = next(
                (ex for ex in reversed(stage_execs) if ex.status == "active"), None
            )
            if active_exec is not None:
                history.append(
                    StageProgress(
                        stage_code=code,
                        status="active",
                        duration_sec=None,
                        efficiency_pct=None,
                        pass_number=active_exec.pass_number,
                    )
                )
                continue

            latest = stage_execs[-1]
            if latest.status == "completed":
                history.append(
                    StageProgress(
                        stage_code=code,
                        status="completed",
                        duration_sec=latest.duration_sec,
                        efficiency_pct=latest.efficiency_pct,
                        pass_number=latest.pass_number,
                    )
                )
            elif latest.status == "bypassed":
                history.append(
                    StageProgress(
                        stage_code=code,
                        status="bypassed",
                        duration_sec=None,
                        efficiency_pct=None,
                        pass_number=latest.pass_number,
                    )
                )
            else:
                history.append(
                    StageProgress(
                        stage_code=code,
                        status="pending",
                        duration_sec=None,
                        efficiency_pct=None,
                        pass_number=latest.pass_number,
                    )
                )

        return history

    def get_incomplete_prior_stages(
        self,
        ordered_stages: Sequence[str],
        target_stage: str,
        executions: Sequence[StageExecutionModel],
    ) -> List[str]:
        """Return prior stages before target_stage that are not completed or bypassed."""
        if target_stage not in ordered_stages:
            return []
        target_idx = list(ordered_stages).index(target_stage)
        history = self.analyze_sequence(ordered_stages, executions)
        incomplete: List[str] = []
        for item in history[:target_idx]:
            if item.status not in ("completed", "bypassed"):
                incomplete.append(item.stage_code)
        return incomplete

    def get_next_pass_number(
        self, stage_code: str, executions: Sequence[StageExecutionModel]
    ) -> int:
        """Compute next pass_number (supports rework after stage completion)."""
        matching = [ex.pass_number for ex in executions if ex.stage_code == stage_code]
        return (max(matching) + 1) if matching else 1

    def bypass_skipped_stages(
        self,
        bundle_id: str,
        supervisor_id: str,
        ordered_stages: Sequence[str],
        non_final_stages: Sequence[str],
        repo: IFactoryRepository,
    ) -> List[StageExecutionModel]:
        """Create supervisor-approved bypass records for skipped (or prior pending) stages."""
        executions = repo.list_stage_executions(bundle_id)
        history = self.analyze_sequence(ordered_stages, executions)

        to_bypass = [item.stage_code for item in history if item.status == "skipped"]
        if not to_bypass:
            # Also support bypassing pending non-final stages after an INCOMPLETE_STAGES stop
            non_final_set = set(non_final_stages)
            to_bypass = [
                item.stage_code
                for item in history
                if item.stage_code in non_final_set and item.status == "pending"
            ]

        now = datetime.now(timezone.utc)
        created: List[StageExecutionModel] = []
        for stage_code in to_bypass:
            pass_num = self.get_next_pass_number(stage_code, executions)
            record = StageExecutionModel(
                bundle_id=bundle_id,
                stage_code=stage_code,
                station_id=None,
                operator_id=None,
                status="bypassed",
                pass_number=pass_num,
                started_at=now,
                completed_at=now,
                duration_sec=None,
                efficiency_pct=None,
                efficiency_warning=None,
                bypassed_by=supervisor_id,
            )
            repo.add_stage_execution(record)
            created.append(record)

        return created
