import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyHashChainLinkage } from '../../lib/hashChain';
import replaySnapshotsRaw from '../../data/replaySnapshots.json';
import { AppStateProvider, useAppState } from '../AppStateContext';
import type { AppMode, ReplaySnapshotsData } from '../../api/types';

function createWrapper(initialMode?: AppMode) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AppStateProvider initialMode={initialMode}>{children}</AppStateProvider>
    );
  };
}

describe('AppStateContext (src/context/AppStateContext.tsx)', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('throws when useAppState is invoked outside AppStateProvider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(() => renderHook(() => useAppState())).toThrow(
        /AppStateProvider/,
      );
    } finally {
      spy.mockRestore();
    }
  });

  it('hydrates shipments, KPIs, and QA queue in REPLAY mode without calling fetch', async () => {
    const { result } = renderHook(() => useAppState(), {
      wrapper: createWrapper('REPLAY'),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.mode).toBe('REPLAY');
    expect(result.current.activeShipmentId).toBe('SHP-NH16-001');
    expect(result.current.shipments).toHaveLength(6);
    expect(result.current.kpis.activeShipments).toBe(6);
    expect(result.current.kpis.atRiskCount).toBe(2);
    expect(result.current.kpis.freezeTamperCount).toBe(1);
    expect(result.current.qaQueue).toHaveLength(4);
    expect(result.current.toast).toBeNull();
  });

  it('dispatches a new shipment, updates KPIs and activeShipmentId, and caches detail', async () => {
    const { result } = renderHook(() => useAppState(), {
      wrapper: createWrapper('REPLAY'),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    let createdId = '';
    await act(async () => {
      const created = await result.current.dispatchNewShipment({
        biologicId: 'adalimumab',
        corridorId: 'NH-19',
        packagingTier: 'vip_pcm_5c',
        departureWindow: 'overnight',
        nablValid: true,
        origin: 'Kolkata Central Pharma CFA',
        destination: 'Patna Pharma CFA',
      });
      createdId = created.summary.id;
    });

    expect(createdId).toMatch(/^SHP-NH19-/);
    expect(result.current.shipments).toHaveLength(7);
    expect(result.current.shipments[0].id).toBe(createdId);
    expect(result.current.kpis.activeShipments).toBe(7);
    expect(result.current.activeShipmentId).toBe(createdId);
    expect(result.current.shipmentDetailsById[createdId]?.summary.id).toBe(
      createdId,
    );

    const cached = await result.current.loadShipmentDetail(createdId);
    expect(cached.summary.id).toBe(createdId);
  });

  it('loads shipment detail, runs Red-Team stress tests, and keeps shipment list + KPIs synchronized', async () => {
    const { result } = renderHook(() => useAppState(), {
      wrapper: createWrapper('REPLAY'),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    await act(async () => {
      const detail = await result.current.loadShipmentDetail('SHP-NH16-001');
      expect(detail.summary.id).toBe('SHP-NH16-001');
    });

    await act(async () => {
      const doorOpened = await result.current.triggerStressTest(
        'SHP-NH16-001',
        'door_open',
      );
      expect(doorOpened.activeScenario).toBe('door_open');
      expect(doorOpened.antiTamper.doorLightState).toBe('OPEN / LIGHT');
    });

    const doorOpenSummary = result.current.shipments.find(
      (s) => s.id === 'SHP-NH16-001',
    );
    expect(doorOpenSummary?.tamperAlert).toBe(true);
    expect(doorOpenSummary?.status).toBe('WARNING');
    expect(result.current.kpis.freezeTamperCount).toBe(2);

    await act(async () => {
      const stressed = await result.current.triggerStressTest(
        'SHP-NH16-001',
        'ice_pack_freeze',
      );
      expect(stressed.activeScenario).toBe('ice_pack_freeze');
      expect(stressed.hardFreezeLockout).toBe(true);
      expect(stressed.uspMktPass).toBe(true);
    });

    const lockedSummary = result.current.shipments.find(
      (s) => s.id === 'SHP-NH16-001',
    );
    expect(lockedSummary?.status).toBe('LOCKED');
    expect(lockedSummary?.freezeLocked).toBe(true);
    expect(lockedSummary?.coreTempC).toBe(4.82);
    expect(result.current.kpis.atRiskCount).toBe(1);
    expect(result.current.kpis.freezeTamperCount).toBe(2);

    await act(async () => {
      await result.current.triggerStressTest('SHP-NH16-001', 'reset');
    });

    const resetSummary = result.current.shipments.find(
      (s) => s.id === 'SHP-NH16-001',
    );
    expect(resetSummary?.status).toBe('SAFE');
    expect(resetSummary?.freezeLocked).toBe(false);
    expect(resetSummary?.tamperAlert).toBe(false);
    expect(result.current.kpis.atRiskCount).toBe(1);
    expect(result.current.kpis.freezeTamperCount).toBe(1);
  });

  it('escalates shipments into QA Lane 2 with dynamic LSFO routing for both warm-TOR and freeze-locked batches', async () => {
    const { result } = renderHook(() => useAppState(), {
      wrapper: createWrapper('REPLAY'),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    // Warm-TOR eligible biologic (Adalimumab SHP-NH19-002 originally in Lane 1)
    act(() => {
      result.current.escalateToQa('SHP-NH19-002');
    });

    expect(result.current.activeShipmentId).toBe('SHP-NH19-002');
    const warmDossier = result.current.qaQueue.find(
      (d) => d.shipmentId === 'SHP-NH19-002',
    );
    expect(warmDossier?.lane).toBe('MANDATORY_QUARANTINE_HOLD');
    expect(warmDossier?.status).toBe('PENDING_QA');
    expect(warmDossier?.freezeLocked).toBe(false);
    expect(warmDossier?.lsfoEligible).toBe(true);
    expect(warmDossier?.lsfoRoutingText).toBe(
      'Within Validated TOR → Prioritize LSFO Dispatch to Tata Medical Center Kolkata / AHPGIC Cuttack',
    );

    // Freeze-locked escalation (new QA dossier for SHP-NH16-001 after ice_pack_freeze)
    await act(async () => {
      await result.current.triggerStressTest(
        'SHP-NH16-001',
        'ice_pack_freeze',
      );
    });

    act(() => {
      result.current.escalateToQa('SHP-NH16-001');
    });

    expect(result.current.activeShipmentId).toBe('SHP-NH16-001');
    const frozenDossier = result.current.qaQueue.find(
      (d) => d.shipmentId === 'SHP-NH16-001',
    );
    expect(frozenDossier?.lane).toBe('MANDATORY_QUARANTINE_HOLD');
    expect(frozenDossier?.status).toBe('PENDING_QA');
    expect(frozenDossier?.freezeLocked).toBe(true);
    expect(frozenDossier?.lsfoEligible).toBe(false);
    expect(frozenDossier?.lsfoRoutingText).toBe(
      'IRREVERSIBLE FREEZE DAMAGE → Reject & Destroy (LSFO Ineligible)',
    );
  });

  it('signs off a QA dossier, appends a SHA-256 QA_ESIGNATURE entry, and locks status', async () => {
    const { result } = renderHook(() => useAppState(), {
      wrapper: createWrapper('REPLAY'),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    // Escalate a newly stressed shipment so we verify sign-off works on dynamically created dossiers too
    await act(async () => {
      await result.current.triggerStressTest(
        'SHP-NH16-001',
        'ice_pack_freeze',
      );
    });

    act(() => {
      result.current.escalateToQa('SHP-NH16-001');
    });

    let signedDossier;
    await act(async () => {
      signedDossier = await result.current.signOffQaBatch('SHP-NH16-001', {
        qaOfficerName: 'Dr. S. Mukherjee (QP)',
        disposition: 'REJECT_DESTROY',
        justification: 'Glycol core breached -2.5°C; irreversible freeze damage.',
      });
    });

    expect(signedDossier).toBeDefined();
    const queueDossier = result.current.qaQueue.find(
      (d) => d.shipmentId === 'SHP-NH16-001',
    );
    expect(queueDossier?.status).toBe('SIGNED & LOCKED');
    expect(queueDossier?.signedBy).toBe('Dr. S. Mukherjee (QP)');
    expect(queueDossier?.disposition).toBe('REJECT_DESTROY');
    expect(queueDossier?.chainIntegrityVerified).toBe(true);
    expect(queueDossier?.hashChain.at(-1)?.eventType).toBe('QA_ESIGNATURE');
    expect(verifyHashChainLinkage(queueDossier!.hashChain)).toBe(true);
  });

  it('auto-falls back from LIVE to REPLAY with a single amber toast on timeout and resets guard when toggling back to LIVE', async () => {
    vi.useFakeTimers();

    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    });

    const { result } = renderHook(() => useAppState(), {
      wrapper: createWrapper(), // defaults to 'LIVE'
    });

    expect(result.current.mode).toBe('LIVE');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });

    expect(result.current.mode).toBe('REPLAY');
    expect(result.current.isLoading).toBe(false);
    expect(result.current.shipments).toHaveLength(6);
    expect(result.current.qaQueue).toHaveLength(4);
    expect(result.current.toast).toEqual({
      id: expect.any(Number),
      message: 'Network timeout — switched to Replay Snapshot',
      tone: 'amber',
    });

    const firstToastId = result.current.toast!.id;

    act(() => {
      result.current.dismissToast();
    });
    expect(result.current.toast).toBeNull();

    // Toggle back to LIVE -> resetFallbackGuard() must allow a new failure toast
    act(() => {
      result.current.setMode('LIVE');
    });
    expect(result.current.mode).toBe('LIVE');

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await act(async () => {
      await result.current.refreshNetworkState();
    });

    expect(result.current.mode).toBe('REPLAY');
    expect(result.current.toast).toEqual({
      id: expect.any(Number),
      message: 'Network timeout — switched to Replay Snapshot',
      tone: 'amber',
    });
    expect(result.current.toast!.id).toBeGreaterThan(firstToastId);
  });

  it('clears stale cached shipmentDetailsById when switching from LIVE to REPLAY', async () => {
    fetchMock.mockImplementation((input: string | URL) => {
      const url = String(input);
      if (url.includes('/api/mode')) {
        return Promise.resolve(
          new Response(JSON.stringify({ mode: 'LIVE' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      if (url.includes('/api/shipments/SHP-NH16-001')) {
        const replayDetail = (
          replaySnapshotsRaw as unknown as ReplaySnapshotsData
        ).shipmentDetails['SHP-NH16-001'];
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ...replayDetail,
              summary: {
                ...replayDetail.summary,
                lotId: 'LOT-LIVE-999',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.includes('/api/shipments')) {
        return Promise.resolve(
          new Response(JSON.stringify({ shipments: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      if (url.includes('/api/qa/queue')) {
        return Promise.resolve(
          new Response(JSON.stringify({ queue: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });

    const { result } = renderHook(() => useAppState(), {
      wrapper: createWrapper('LIVE'),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    await act(async () => {
      await result.current.loadShipmentDetail('SHP-NH16-001');
    });
    expect(
      result.current.shipmentDetailsById['SHP-NH16-001']?.summary.lotId,
    ).toBe('LOT-LIVE-999');

    act(() => {
      result.current.setMode('REPLAY');
    });

    await waitFor(() => {
      expect(result.current.mode).toBe('REPLAY');
      expect(result.current.isLoading).toBe(false);
    });

    expect(
      result.current.shipmentDetailsById['SHP-NH16-001'],
    ).toBeUndefined();
  });
});
