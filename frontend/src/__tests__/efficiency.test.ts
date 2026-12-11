import { describe, expect, it, vi } from 'vitest';
import { FactoryApiClient } from '@/services/factoryApi';
import { FactoryOfflineSimulator } from '@/services/factorySimulator';
import {
  calculateDefectPerPiece,
  calculatePiecewiseEfficiency,
  classifyWorkerStatus,
  formatCycleDuration,
  formatDP,
} from '@/utils/efficiency';

describe('efficiency & D/P calculations', () => {
  it('computes piecewise efficiency across under-target, normal, and capped high-speed bands', () => {
    expect(calculatePiecewiseEfficiency(100, 100, 10)).toBe(100);
    // Slow band (< 0.75 ratio) applies 0.92 penalty factor
    expect(calculatePiecewiseEfficiency(100, 200, 10)).toBe(46);
    // High-speed band (> 1.10 ratio) uses diminishing return
    expect(calculatePiecewiseEfficiency(150, 100, 10)).toBe(128);
    // Hard ceiling at 130%
    expect(calculatePiecewiseEfficiency(300, 100, 10)).toBe(130);
    // Invalid inputs return 0
    expect(calculatePiecewiseEfficiency(0, 100, 10)).toBe(0);
    expect(calculatePiecewiseEfficiency(100, 0, 10)).toBe(0);
  });

  it('classifies normal vs slow worker status using the 85% threshold', () => {
    expect(classifyWorkerStatus(84.9)).toBe('slow');
    expect(classifyWorkerStatus(85)).toBe('normal');
    expect(classifyWorkerStatus(108.4)).toBe('normal');
  });

  it('formats defect-per-piece (D/P) ratios and cycle durations cleanly', () => {
    expect(calculateDefectPerPiece(0, 100)).toBe(0);
    expect(calculateDefectPerPiece(3, 500)).toBe(0.006);
    expect(formatDP(3, 500)).toBe('0.006 D/P (0.6%)');
    expect(formatDP(0, 0)).toBe('0.000 D/P (0.0%)');
    expect(formatCycleDuration(45)).toBe('45s');
    expect(formatCycleDuration(125)).toBe('2m 05s');
  });
});

describe('scan routing fallback & offline simulator', () => {
  it('routes OK, OTHER_DEVICE_END_TOKEN, INCOMPLETE_STAGES, and TOKEN_LOCKED deterministically', () => {
    const sim = new FactoryOfflineSimulator();

    // Scanning another station's end token must return OTHER_DEVICE_END_TOKEN
    const wrongEnd = sim.scan({
      station_id: 'STN-CUT-01',
      card_uid: 'END-SEW-01',
    });
    expect(wrongEnd.outcome).toBe('OTHER_DEVICE_END_TOKEN');

    // Scanning BND-101 directly at STG-FIN before earlier stages complete returns INCOMPLETE_STAGES
    const incomplete = sim.scan({
      station_id: 'STN-FIN-01',
      card_uid: 'BND-101',
    });
    expect(incomplete.outcome).toBe('INCOMPLETE_STAGES');

    // Completing active BND-101 at STN-CUT-01 with END-CUT-01 returns OK and sets station online
    const completeCut = sim.scan({
      station_id: 'STN-CUT-01',
      card_uid: 'END-CUT-01',
    });
    expect(completeCut.outcome).toBe('OK');
    const cutStation = completeCut.snapshot.stations.find(
      (s) => s.station_id === 'STN-CUT-01',
    );
    expect(cutStation?.status).toBe('online');
    expect(cutStation?.active_bundle_id).toBeNull();

    // Scanning END-CUT-01 a second time triggers TOKEN_LOCKED
    const locked = sim.scan({
      station_id: 'STN-CUT-01',
      card_uid: 'END-CUT-01',
    });
    expect(locked.outcome).toBe('TOKEN_LOCKED');

    // Scanning ADMIN-01 unlocks the token
    const unlocked = sim.scan({
      station_id: 'STN-CUT-01',
      card_uid: 'ADMIN-01',
    });
    expect(unlocked.outcome).toBe('OK');
    const unlockedCut = unlocked.snapshot.stations.find(
      (s) => s.station_id === 'STN-CUT-01',
    );
    expect(unlockedCut?.locked_token_uid).toBeNull();
  });

  it('falls back cleanly in FactoryApiClient when backend fetch fails', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Backend offline'));

    try {
      const client = new FactoryApiClient({
        baseUrl: 'http://localhost:8000',
        simulator: new FactoryOfflineSimulator(),
      });

      const snapRes = await client.fetchSnapshot();
      expect(snapRes.isLive).toBe(false);
      expect(snapRes.snapshot.stations).toHaveLength(4);

      const scanRes = await client.postScan({
        station_id: 'STN-CUT-01',
        card_uid: 'END-CUT-01',
      });
      expect(scanRes.isLive).toBe(false);
      expect(scanRes.result.outcome).toBe('OK');

      const bypassRes = await client.bypassBundle('BND-102', {
        stage_code: 'STG-SEW',
      });
      expect(bypassRes.isLive).toBe(false);
      expect(bypassRes.result.bypassed_stage).toBe('STG-SEW');

      const dppRes = await client.fetchDpp('ORD-2026-8841');
      expect(dppRes.isLive).toBe(false);
      expect(dppRes.dpp.gtin_14).toBe('04012345678901');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
