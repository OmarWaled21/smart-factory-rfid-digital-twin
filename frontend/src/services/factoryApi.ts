import {
  adaptBackendBundleState,
  adaptBackendDpp,
  adaptBackendScanResult,
  adaptBackendSnapshot,
  isBackendFactorySnapshot,
  mapStageCode,
  toBackendBypassRequest,
  toBackendScanRequest,
} from '@/services/factoryAdapter';
import { FactoryOfflineSimulator } from '@/services/factorySimulator';
import type {
  BackendBundleState,
  BackendDigitalProductPassport,
  BackendFactorySnapshot,
  BackendScanResult,
  BypassRequest,
  BypassResponse,
  DigitalProductPassport,
  FactorySnapshot,
  ScanRequest,
  ScanResponse,
} from '@/types/factory';

const DEFAULT_API_URL = 'http://localhost:8000';

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (configured && configured.length > 0) {
    return configured.replace(/\/+$/, '');
  }
  return DEFAULT_API_URL;
}

export function getWebSocketUrl(baseUrl = getApiBaseUrl()): string {
  const wsBase = baseUrl.replace(/^http/i, 'ws');
  return `${wsBase}/ws/factory`;
}

export interface FactoryClientOptions {
  baseUrl?: string;
  simulator?: FactoryOfflineSimulator;
  timeoutMs?: number;
}

export class FactoryApiClient {
  private readonly baseUrl: string;
  private readonly simulator: FactoryOfflineSimulator;
  private readonly timeoutMs: number;
  private lastLiveSnapshot: FactorySnapshot | null = null;

  constructor(options: FactoryClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? getApiBaseUrl()).replace(/\/+$/, '');
    this.simulator = options.simulator ?? new FactoryOfflineSimulator();
    this.timeoutMs = options.timeoutMs ?? 2500;
  }

  private async requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(init?.headers ?? {}),
        },
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return (await response.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  private normalizeIncomingSnapshot(
    raw: BackendFactorySnapshot | FactorySnapshot,
  ): FactorySnapshot {
    if (isBackendFactorySnapshot(raw)) {
      const adapted = adaptBackendSnapshot(raw);
      this.lastLiveSnapshot = adapted;
      return adapted;
    }
    const live = { ...raw, simulation_mode: 'live' as const };
    this.lastLiveSnapshot = live;
    return live;
  }

  async fetchSnapshot(): Promise<{ snapshot: FactorySnapshot; isLive: boolean }> {
    try {
      const raw = await this.requestJson<BackendFactorySnapshot | FactorySnapshot>(
        '/api/factory/state',
        { method: 'GET' },
      );
      return {
        snapshot: this.normalizeIncomingSnapshot(raw),
        isLive: true,
      };
    } catch {
      return {
        snapshot: this.simulator.getSnapshot(),
        isLive: false,
      };
    }
  }

  async postScan(payload: ScanRequest): Promise<{ result: ScanResponse; isLive: boolean }> {
    try {
      const backendPayload = toBackendScanRequest(payload);
      const raw = await this.requestJson<BackendScanResult>('/api/factory/scan', {
        method: 'POST',
        body: JSON.stringify(backendPayload),
      });
      const adapted = adaptBackendScanResult(raw);
      this.lastLiveSnapshot = adapted.snapshot;
      return {
        result: adapted,
        isLive: true,
      };
    } catch {
      return {
        result: this.simulator.scan(payload),
        isLive: false,
      };
    }
  }

  async bypassBundle(
    bundleId: string,
    payload: BypassRequest = {},
  ): Promise<{ result: BypassResponse; isLive: boolean }> {
    try {
      const backendPayload = toBackendBypassRequest(payload);
      const updatedBundle = await this.requestJson<BackendBundleState>(
        `/api/factory/bundles/${encodeURIComponent(bundleId)}/bypass`,
        {
          method: 'POST',
          body: JSON.stringify(backendPayload),
        },
      );

      let snapshot: FactorySnapshot;
      try {
        const stateRes = await this.requestJson<BackendFactorySnapshot>(
          '/api/factory/state',
          { method: 'GET' },
        );
        snapshot = this.normalizeIncomingSnapshot(stateRes);
      } catch {
        const baseSnap = this.lastLiveSnapshot ?? this.simulator.getSnapshot();
        const stationByStage = new Map(baseSnap.stations.map((s) => [s.stage_code, s]));
        const styleCode = baseSnap.bundles[0]?.style_code ?? 'ST-POLO-01';
        const adaptedBundle = adaptBackendBundleState(
          updatedBundle,
          styleCode,
          stationByStage,
        );
        snapshot = {
          ...baseSnap,
          simulation_mode: 'live',
          bundles: baseSnap.bundles.map((b) =>
            b.bundle_id === updatedBundle.bundle_id ? adaptedBundle : b,
          ),
        };
        this.lastLiveSnapshot = snapshot;
      }

      const bypassedStageEntry = [...updatedBundle.stage_history]
        .reverse()
        .find((s) => s.status === 'bypassed');

      return {
        result: {
          bundle_id: updatedBundle.bundle_id,
          bypassed_stage: mapStageCode(
            bypassedStageEntry?.stage_code ?? payload.stage_code ?? 'STG-SEW',
          ),
          message: `Supervisor authorized bypass for ${updatedBundle.bundle_id}.`,
          snapshot,
        },
        isLive: true,
      };
    } catch {
      return {
        result: this.simulator.bypassBundleStage(bundleId, payload),
        isLive: false,
      };
    }
  }

  async stepSimulation(): Promise<{ snapshot: FactorySnapshot; isLive: boolean }> {
    try {
      const raw = await this.requestJson<BackendFactorySnapshot | FactorySnapshot>(
        '/api/factory/simulator/step',
        { method: 'POST' },
      );
      return {
        snapshot: this.normalizeIncomingSnapshot(raw),
        isLive: true,
      };
    } catch {
      return {
        snapshot: this.simulator.step(),
        isLive: false,
      };
    }
  }

  async fetchDpp(
    orderId: string,
    snapshotContext?: FactorySnapshot,
  ): Promise<{ dpp: DigitalProductPassport; isLive: boolean }> {
    try {
      const raw = await this.requestJson<BackendDigitalProductPassport>(
        `/api/factory/dpp/${encodeURIComponent(orderId)}`,
        { method: 'GET' },
      );
      return {
        dpp: adaptBackendDpp(raw, snapshotContext ?? this.lastLiveSnapshot ?? undefined),
        isLive: true,
      };
    } catch {
      return {
        dpp: this.simulator.getDigitalProductPassport(orderId),
        isLive: false,
      };
    }
  }

  getFallbackSnapshot(): FactorySnapshot {
    return this.simulator.getSnapshot();
  }
}

export const factoryApi = new FactoryApiClient();
