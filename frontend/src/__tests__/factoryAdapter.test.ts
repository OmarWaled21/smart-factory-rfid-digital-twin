import { describe, expect, it, vi } from 'vitest';
import {
  adaptBackendDpp,
  adaptBackendScanResult,
  adaptBackendSnapshot,
  isBackendFactorySnapshot,
  mapStageCode,
  normalizeBackendOutcome,
  toBackendBypassRequest,
  toBackendScanRequest,
} from '@/services/factoryAdapter';
import { FactoryApiClient } from '@/services/factoryApi';
import type {
  BackendDigitalProductPassport,
  BackendFactorySnapshot,
  BackendScanResult,
} from '@/types/factory';

function makeBackendSnapshot(): BackendFactorySnapshot {
  return {
    hall_efficiency: 94.5,
    active_order: {
      order_id: 'ORD-2026-001',
      style_code: 'ST-POLO-01',
      target_pieces: 48,
      completed_pieces: 12,
      status: 'in_production',
    },
    stations: [
      {
        station_id: 'ST-CUT-01',
        name: 'Cutting Table 01',
        stage_code: 'CUT',
        stage_order: 1,
        is_cutting: true,
        is_final: false,
        status: 'online',
        operator_id: 'WRK-001',
        operator_name: 'Operator One',
        active_bundle_id: null,
        target_cycle_sec: 30,
        efficiency_pct: 100,
        efficiency_warning: 'normal',
        heartbeat_age_sec: 1.2,
      },
      {
        station_id: 'ST-SEW-01',
        name: 'Overlock Sewing 01',
        stage_code: 'SEW',
        stage_order: 2,
        is_cutting: false,
        is_final: false,
        status: 'online',
        operator_id: 'WRK-002',
        operator_name: 'Operator Two',
        active_bundle_id: null,
        target_cycle_sec: 60,
        efficiency_pct: 78.4,
        efficiency_warning: 'slow',
        heartbeat_age_sec: 2.0,
      },
      {
        station_id: 'ST-ASM-01',
        name: 'Collar Assembly 01',
        stage_code: 'ASM',
        stage_order: 3,
        is_cutting: false,
        is_final: false,
        status: 'busy',
        operator_id: 'WRK-003',
        operator_name: 'Operator Three',
        active_bundle_id: 'BND-001',
        target_cycle_sec: 45,
        efficiency_pct: 99.6,
        efficiency_warning: 'normal',
        heartbeat_age_sec: 0.8,
      },
      {
        station_id: 'ST-QC-01',
        name: 'Final QC Sorting 01',
        stage_code: 'QC',
        stage_order: 4,
        is_cutting: false,
        is_final: true,
        status: 'online',
        operator_id: 'WRK-004',
        operator_name: 'Assistant Four',
        active_bundle_id: null,
        target_cycle_sec: 30,
        efficiency_pct: 100,
        efficiency_warning: 'normal',
        heartbeat_age_sec: 1.5,
      },
    ],
    bundles: [
      {
        bundle_id: 'BND-001',
        rfid_uid: 'BND-001',
        order_id: 'ORD-2026-001',
        pieces_per_token: 12,
        completed_pieces: 0,
        deficit_pieces: 1,
        current_stage: 'ASM',
        status: 'in_progress',
        stage_history: [
          {
            stage_code: 'CUT',
            status: 'completed',
            duration_sec: 28.5,
            efficiency_pct: 105.2,
            pass_number: 1,
          },
          {
            stage_code: 'SEW',
            status: 'skipped',
            duration_sec: null,
            efficiency_pct: null,
            pass_number: 1,
          },
          {
            stage_code: 'ASM',
            status: 'active',
            duration_sec: null,
            efficiency_pct: null,
            pass_number: 2,
          },
        ],
      },
    ],
    workers: [
      {
        worker_id: 'WRK-001',
        rfid_uid: 'WRK-001',
        name: 'Operator One',
        role: 'operator',
        active_station_id: 'ST-CUT-01',
        bundles_completed: 2,
        pieces_completed: 24,
        daily_efficiency_pct: 102.5,
        warning: 'normal',
      },
      {
        worker_id: 'WRK-002',
        rfid_uid: 'WRK-002',
        name: 'Operator Two',
        role: 'operator',
        active_station_id: 'ST-SEW-01',
        bundles_completed: 1,
        pieces_completed: 12,
        daily_efficiency_pct: 78.4,
        warning: 'slow',
      },
    ],
    recent_scans: [
      {
        timestamp: '2026-12-10T20:00:00Z',
        station_id: 'ST-ASM-01',
        rfid_uid: 'BND-001',
        action: 'STAGE_ENTRY',
        outcome: 'STAGE_STARTED',
        message: 'Bundle BND-001 started ASM (pass 2).',
      },
    ],
  };
}

describe('factoryAdapter backend-to-frontend mapping', () => {
  it('maps backend stage codes, outcomes, and request payloads accurately', () => {
    expect(mapStageCode('CUT')).toBe('STG-CUT');
    expect(mapStageCode('SEW')).toBe('STG-SEW');
    expect(mapStageCode('ASM')).toBe('STG-ASM');
    expect(mapStageCode('QC')).toBe('STG-FIN');

    expect(normalizeBackendOutcome('OTHER_DEVICE_END_TOKEN', false)).toBe(
      'OTHER_DEVICE_END_TOKEN',
    );
    expect(normalizeBackendOutcome('INCOMPLETE_STAGES', false)).toBe(
      'INCOMPLETE_STAGES',
    );
    expect(normalizeBackendOutcome('BUNDLE_ALREADY_OPEN', false)).toBe(
      'TOKEN_LOCKED',
    );
    expect(normalizeBackendOutcome('STAGE_COMPLETED', true)).toBe('OK');
    expect(normalizeBackendOutcome('INSPECTED', true)).toBe('OK');

    expect(
      toBackendScanRequest({
        station_id: 'ST-QC-01',
        card_uid: ' BND-001 ',
        final_piece_count: 11,
      }),
    ).toEqual({
      station_id: 'ST-QC-01',
      rfid_uid: 'BND-001',
      completed_pieces: 11,
    });

    expect(toBackendBypassRequest({ supervisor_uid: 'ADMIN-01' })).toEqual({
      supervisor_id: 'ADMIN-01',
    });
  });

  it('adapts BackendFactorySnapshot, BackendScanResult, and BackendDigitalProductPassport', () => {
    const rawSnapshot = makeBackendSnapshot();
    expect(isBackendFactorySnapshot(rawSnapshot)).toBe(true);

    const adapted = adaptBackendSnapshot(rawSnapshot);
    expect(adapted.simulation_mode).toBe('live');
    expect(adapted.stations).toHaveLength(4);
    expect(adapted.stations[0].stage_code).toBe('STG-CUT');
    expect(adapted.stations[0].end_token_uid).toBe('END-CUT-01');
    expect(adapted.stations[3].stage_code).toBe('STG-FIN');
    expect(adapted.stations[3].end_token_uid).toBe('END-QC-01');
    expect(adapted.bundles[0].pass_number).toBe(2);
    expect(adapted.bundles[0].stages[1].status).toBe('skipped');
    expect(adapted.kpis.skipped_stage_alerts).toBe(1);
    expect(adapted.kpis.overall_efficiency_pct).toBe(94.5);

    const scanResult: BackendScanResult = {
      success: false,
      action: 'END_STAGE',
      outcome: 'OTHER_DEVICE_END_TOKEN',
      message: 'End token END-SEW-01 is not assigned to station ST-ASM-01.',
      station_id: 'ST-ASM-01',
      rfid_uid: 'END-SEW-01',
      bundle_id: 'BND-001',
      snapshot: rawSnapshot,
    };

    const adaptedScan = adaptBackendScanResult(scanResult);
    expect(adaptedScan.outcome).toBe('OTHER_DEVICE_END_TOKEN');
    expect(adaptedScan.raw_outcome).toBe('OTHER_DEVICE_END_TOKEN');
    expect(adaptedScan.snapshot.simulation_mode).toBe('live');

    const backendDpp: BackendDigitalProductPassport = {
      '@context': {
        '@vocab': 'https://schema.org/',
        espr: 'https://ec.europa.eu/espr/dpp/v1/',
      },
      '@type': 'DigitalProductPassport',
      order_id: 'ORD-2026-001',
      style_code: 'ST-POLO-01',
      gtin14: '01841234567893',
      materials: [
        {
          material_name: 'Organic Combed Cotton',
          percentage: 80,
          origin_country: 'EG',
          recycled: false,
        },
      ],
      weight_kg: 11.52,
      carbon_footprint_kg_co2e: 136.8,
      recycled_content_pct: 20,
      repairability_score: 8.4,
      kpis: {
        target_pieces: 48,
        completed_pieces: 12,
        dozens_remainder: '1D + 0P',
        completion_percentage: 25,
      },
    };

    const adaptedDpp = adaptBackendDpp(backendDpp, adapted);
    expect(adaptedDpp.gtin_14).toBe('01841234567893');
    expect(adaptedDpp.sustainability.carbon_footprint_kg_co2e).toBe(136.8);
    expect(adaptedDpp.quality_kpis.defective_pieces).toBe(1);
    expect(adaptedDpp.json_ld['@type']).toBe('DigitalProductPassport');
    expect(adaptedDpp.json_ld.gtin14).toBe('01841234567893');
  });

  it('calls exact FastAPI endpoints in FactoryApiClient with zero 404 mismatches', async () => {
    const rawSnapshot = makeBackendSnapshot();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/factory/state') && init?.method === 'GET') {
        return new Response(JSON.stringify(rawSnapshot), { status: 200 });
      }
      if (url.endsWith('/api/factory/scan') && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body)) as {
          station_id: string;
          rfid_uid: string;
        };
        const result: BackendScanResult = {
          success: true,
          action: 'ADMIN_INSPECT',
          outcome: 'INSPECTED',
          message: `Admin token ${parsed.rfid_uid} inspected station ${parsed.station_id}.`,
          station_id: parsed.station_id,
          rfid_uid: parsed.rfid_uid,
          bundle_id: null,
          snapshot: rawSnapshot,
        };
        return new Response(JSON.stringify(result), { status: 200 });
      }
      if (url.endsWith('/api/factory/bundles/BND-001/bypass') && init?.method === 'POST') {
        const updatedBundle = {
          ...rawSnapshot.bundles[0],
          stage_history: rawSnapshot.bundles[0].stage_history.map((s) =>
            s.status === 'skipped' ? { ...s, status: 'bypassed' } : s,
          ),
        };
        return new Response(JSON.stringify(updatedBundle), { status: 200 });
      }
      if (url.endsWith('/api/factory/simulator/step') && init?.method === 'POST') {
        return new Response(JSON.stringify(rawSnapshot), { status: 200 });
      }
      if (url.endsWith('/api/factory/dpp/ORD-2026-001') && init?.method === 'GET') {
        const dpp: BackendDigitalProductPassport = {
          '@context': { '@vocab': 'https://schema.org/' },
          '@type': 'DigitalProductPassport',
          order_id: 'ORD-2026-001',
          style_code: 'ST-POLO-01',
          gtin14: '01841234567893',
          materials: [],
          weight_kg: 10,
          carbon_footprint_kg_co2e: 100,
          recycled_content_pct: 20,
          repairability_score: 8.4,
          kpis: {
            target_pieces: 48,
            completed_pieces: 12,
            dozens_remainder: '1D + 0P',
            completion_percentage: 25,
          },
        };
        return new Response(JSON.stringify(dpp), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);
    try {
      const client = new FactoryApiClient({ baseUrl: 'http://localhost:8000' });

      const stateRes = await client.fetchSnapshot();
      expect(stateRes.isLive).toBe(true);
      expect(stateRes.snapshot.stations[0].station_id).toBe('ST-CUT-01');

      const scanRes = await client.postScan({
        station_id: 'ST-CUT-01',
        card_uid: 'ADMIN-01',
      });
      expect(scanRes.isLive).toBe(true);
      expect(scanRes.result.outcome).toBe('OK');

      const bypassRes = await client.bypassBundle('BND-001', {
        supervisor_uid: 'ADMIN-01',
      });
      expect(bypassRes.isLive).toBe(true);
      expect(bypassRes.result.bypassed_stage).toBe('STG-SEW');

      const stepRes = await client.stepSimulation();
      expect(stepRes.isLive).toBe(true);

      const dppRes = await client.fetchDpp('ORD-2026-001');
      expect(dppRes.isLive).toBe(true);
      expect(dppRes.dpp.gtin_14).toBe('01841234567893');

      const calledUrls = fetchMock.mock.calls.map(([u]) => String(u));
      expect(calledUrls).toContain('http://localhost:8000/api/factory/state');
      expect(calledUrls).toContain('http://localhost:8000/api/factory/scan');
      expect(calledUrls).toContain(
        'http://localhost:8000/api/factory/bundles/BND-001/bypass',
      );
      expect(calledUrls).toContain('http://localhost:8000/api/factory/simulator/step');
      expect(calledUrls).toContain('http://localhost:8000/api/factory/dpp/ORD-2026-001');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
