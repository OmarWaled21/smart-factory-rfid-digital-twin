import type { WorkerStatus } from '@/types/factory';

export const SLOW_EFFICIENCY_THRESHOLD = 85;
export const MAX_PIECEWISE_EFFICIENCY = 130;

/**
 * Computes piecewise operator/station efficiency (%) from target vs actual cycle seconds.
 * - Under-target (ratio < 0.75): penalized ramp `ratio * 100 * 0.92`
 * - Normal operating band (0.75 <= ratio <= 1.10): linear `ratio * 100`
 * - High-speed band (ratio > 1.10): diminishing-return slope capped at 130%
 */
export function calculatePiecewiseEfficiency(
  targetCycleSeconds: number,
  actualCycleSeconds: number,
  pieceCount = 1,
): number {
  if (targetCycleSeconds <= 0 || actualCycleSeconds <= 0 || pieceCount <= 0) {
    return 0;
  }

  const ratio = targetCycleSeconds / actualCycleSeconds;

  let rawEfficiency: number;
  if (ratio < 0.75) {
    rawEfficiency = ratio * 100 * 0.92;
  } else if (ratio <= 1.1) {
    rawEfficiency = ratio * 100;
  } else {
    rawEfficiency = 110 + (ratio - 1.1) * 45;
  }

  const clamped = Math.min(MAX_PIECEWISE_EFFICIENCY, Math.max(0, rawEfficiency));
  return Number(clamped.toFixed(1));
}

export function classifyWorkerStatus(efficiencyPct: number): WorkerStatus {
  return efficiencyPct < SLOW_EFFICIENCY_THRESHOLD ? 'slow' : 'normal';
}

export function calculateDefectPerPiece(
  defectivePieces: number,
  totalPieces: number,
): number {
  if (totalPieces <= 0 || defectivePieces <= 0) {
    return 0;
  }
  return Number((defectivePieces / totalPieces).toFixed(4));
}

export function formatDP(defectivePieces: number, totalPieces: number): string {
  const ratio = calculateDefectPerPiece(defectivePieces, totalPieces);
  const pct = (ratio * 100).toFixed(1);
  return `${ratio.toFixed(3)} D/P (${pct}%)`;
}

export function formatCycleDuration(seconds: number): string {
  if (seconds <= 0) {
    return '0s';
  }
  const mins = Math.floor(seconds / 60);
  const remSecs = Math.round(seconds % 60);
  if (mins === 0) {
    return `${remSecs}s`;
  }
  return `${mins}m ${remSecs.toString().padStart(2, '0')}s`;
}
