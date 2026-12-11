'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  adaptBackendSnapshot,
  isBackendFactorySnapshot,
} from '@/services/factoryAdapter';
import { FactoryApiClient, getWebSocketUrl } from '@/services/factoryApi';
import type {
  BackendFactorySnapshot,
  BypassResponse,
  DigitalProductPassport,
  FactorySnapshot,
  ScanRequest,
  ScanResponse,
  StageCode,
} from '@/types/factory';

export interface UseFactoryTwinOptions {
  apiClient?: FactoryApiClient;
  enableNetwork?: boolean;
}

export function useFactoryTwin(options: UseFactoryTwinOptions = {}) {
  const client = useMemo(
    () => options.apiClient ?? new FactoryApiClient(),
    [options.apiClient],
  );
  const enableNetwork = options.enableNetwork ?? true;

  const [snapshot, setSnapshot] = useState<FactorySnapshot>(() =>
    client.getFallbackSnapshot(),
  );
  const [isLiveBackend, setIsLiveBackend] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [isAutoSimulating, setIsAutoSimulating] = useState(false);
  const [selectedStationId, setSelectedStationId] = useState<string>('STN-CUT-01');
  const [lastScanResult, setLastScanResult] = useState<ScanResponse | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [selectedOrderId, setSelectedOrderId] = useState<string>('ORD-2026-8841');
  const [activeDpp, setActiveDpp] = useState<DigitalProductPassport | null>(null);
  const [isDppModalOpen, setIsDppModalOpen] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const snapshotRef = useRef<FactorySnapshot>(snapshot);

  const applySnapshot = useCallback((nextSnapshot: FactorySnapshot) => {
    snapshotRef.current = nextSnapshot;
    setSnapshot(nextSnapshot);

    if (nextSnapshot.stations.length > 0) {
      setSelectedStationId((prev) =>
        nextSnapshot.stations.some((s) => s.station_id === prev)
          ? prev
          : nextSnapshot.stations[0].station_id,
      );
    }

    if (nextSnapshot.bundles.length > 0) {
      setSelectedOrderId((prev) =>
        nextSnapshot.bundles.some((b) => b.order_id === prev)
          ? prev
          : nextSnapshot.bundles[0].order_id,
      );
    }
  }, []);

  const refreshSnapshot = useCallback(async () => {
    const { snapshot: nextSnapshot, isLive } = await client.fetchSnapshot();
    applySnapshot(nextSnapshot);
    setIsLiveBackend(isLive);
  }, [applySnapshot, client]);

  const loadDpp = useCallback(
    async (orderId: string): Promise<DigitalProductPassport> => {
      setSelectedOrderId(orderId);
      const { dpp, isLive } = await client.fetchDpp(orderId, snapshotRef.current);
      setActiveDpp(dpp);
      setIsLiveBackend((prev) => prev || isLive);
      return dpp;
    },
    [client],
  );

  useEffect(() => {
    let cancelled = false;

    async function init() {
      if (!enableNetwork) {
        const { dpp } = await client.fetchDpp('ORD-2026-8841', snapshotRef.current);
        if (!cancelled) {
          setActiveDpp(dpp);
        }
        return;
      }

      const { snapshot: nextSnapshot, isLive } = await client.fetchSnapshot();
      if (cancelled) {
        return;
      }
      applySnapshot(nextSnapshot);
      setIsLiveBackend(isLive);

      const initialOrderId =
        nextSnapshot.bundles[0]?.order_id ?? 'ORD-2026-8841';
      setSelectedOrderId(initialOrderId);
      const { dpp } = await client.fetchDpp(initialOrderId, nextSnapshot);
      if (!cancelled) {
        setActiveDpp(dpp);
      }
    }

    void init();

    return () => {
      cancelled = true;
    };
  }, [applySnapshot, client, enableNetwork]);

  useEffect(() => {
    if (!enableNetwork || typeof window === 'undefined' || typeof WebSocket === 'undefined') {
      return;
    }

    let socket: WebSocket | null = null;
    try {
      socket = new WebSocket(getWebSocketUrl());
      wsRef.current = socket;

      socket.onopen = () => {
        setWsConnected(true);
        setIsLiveBackend(true);
      };

      socket.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as
            | BackendFactorySnapshot
            | FactorySnapshot
            | { snapshot?: BackendFactorySnapshot | FactorySnapshot };

          const payload =
            parsed && typeof parsed === 'object' && 'snapshot' in parsed && parsed.snapshot
              ? parsed.snapshot
              : parsed;

          if (isBackendFactorySnapshot(payload)) {
            applySnapshot(adaptBackendSnapshot(payload));
            setIsLiveBackend(true);
          } else if (
            payload &&
            typeof payload === 'object' &&
            'stations' in payload &&
            Array.isArray(payload.stations)
          ) {
            applySnapshot({ ...payload, simulation_mode: 'live' });
            setIsLiveBackend(true);
          }
        } catch {
          // Ignore malformed keepalive frames
        }
      };

      socket.onclose = () => {
        setWsConnected(false);
      };

      socket.onerror = () => {
        setWsConnected(false);
      };
    } catch {
      // WebSocket unavailable; offline simulator remains active
    }

    return () => {
      if (socket) {
        socket.close();
      }
      wsRef.current = null;
    };
  }, [applySnapshot, enableNetwork]);

  const stepSimulation = useCallback(async () => {
    const { snapshot: nextSnapshot, isLive } = await client.stepSimulation();
    applySnapshot(nextSnapshot);
    setIsLiveBackend(isLive);
  }, [applySnapshot, client]);

  useEffect(() => {
    if (!isAutoSimulating) {
      return;
    }
    const timer = setInterval(() => {
      void stepSimulation();
    }, 2500);
    return () => clearInterval(timer);
  }, [isAutoSimulating, stepSimulation]);

  const triggerScan = useCallback(
    async (request: ScanRequest): Promise<ScanResponse> => {
      setIsBusy(true);
      setErrorMessage(null);
      try {
        const { result, isLive } = await client.postScan(request);
        applySnapshot(result.snapshot);
        setLastScanResult(result);
        setIsLiveBackend(isLive);

        const orderId =
          result.snapshot.bundles[0]?.order_id ?? selectedOrderId;
        const { dpp } = await client.fetchDpp(orderId, result.snapshot);
        setActiveDpp(dpp);
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Scan dispatch failed';
        setErrorMessage(msg);
        throw err;
      } finally {
        setIsBusy(false);
      }
    },
    [applySnapshot, client, selectedOrderId],
  );

  const triggerBypass = useCallback(
    async (bundleId: string, stageCode?: StageCode): Promise<BypassResponse> => {
      setIsBusy(true);
      setErrorMessage(null);
      try {
        const { result, isLive } = await client.bypassBundle(bundleId, {
          stage_code: stageCode,
          supervisor_uid: 'ADMIN-01',
          reason: 'Supervisor digital twin override',
        });
        applySnapshot(result.snapshot);
        setIsLiveBackend(isLive);

        const orderId =
          result.snapshot.bundles[0]?.order_id ?? selectedOrderId;
        const { dpp } = await client.fetchDpp(orderId, result.snapshot);
        setActiveDpp(dpp);
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Supervisor bypass failed';
        setErrorMessage(msg);
        throw err;
      } finally {
        setIsBusy(false);
      }
    },
    [applySnapshot, client, selectedOrderId],
  );

  const openDppForOrder = useCallback(
    async (orderId: string) => {
      await loadDpp(orderId);
      setIsDppModalOpen(true);
    },
    [loadDpp],
  );

  return {
    snapshot,
    isLiveBackend,
    wsConnected,
    isAutoSimulating,
    setIsAutoSimulating,
    selectedStationId,
    setSelectedStationId,
    lastScanResult,
    isBusy,
    errorMessage,
    refreshSnapshot,
    triggerScan,
    triggerBypass,
    stepSimulation,
    selectedOrderId,
    activeDpp,
    loadDpp,
    isDppModalOpen,
    setIsDppModalOpen,
    openDppForOrder,
  };
}
