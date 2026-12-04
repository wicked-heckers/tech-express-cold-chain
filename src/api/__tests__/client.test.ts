import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildSignedAuditEntry,
  computeSha256Hex,
  verifyHashChainLinkage,
} from '../../lib/hashChain';
import {
  configureApiClient,
  createShipment,
  downloadAuditPdf,
  evaluatePreDispatch,
  getQaQueue,
  getReplaySnapshots,
  getShipmentDetail,
  getShipments,
  getUnitEconomicsData,
  runStressTest,
  submitQaSignOff,
} from '../client';
import type { AppMode, AuditHashEntry } from '../types';

describe('SHA-256 Hash-Chain Utility (src/lib/hashChain.ts)', () => {
  it('computes 64-char lowercase SHA-256 hex via Web Crypto and matches pure-JS fallback when crypto.subtle is unavailable', async () => {
    const payload = '0|2026-05-14 06:00 IST|PRE_DISPATCH_GATE|test|0000';
    const webCryptoHash = await computeSha256Hex(payload);
    expect(webCryptoHash).toMatch(/^[0-9a-f]{64}$/);

    const originalCrypto = globalThis.crypto;
    vi.stubGlobal('crypto', undefined);
    try {
      const fallbackHash = await computeSha256Hex(payload);
      expect(fallbackHash).toBe(webCryptoHash);
    } finally {
      vi.stubGlobal('crypto', originalCrypto);
    }
  });

  it('builds a linked AuditHashEntry and verifies chain integrity', async () => {
    const genesis = await buildSignedAuditEntry(
      [],
      'PRE_DISPATCH_GATE',
      'VIP + +5C PCM cleared',
      '2026-05-14 06:00 IST',
    );
    expect(genesis.index).toBe(0);
    expect(genesis.prevHash).toBe('0'.repeat(64));
    expect(genesis.sha256Hash).toMatch(/^[0-9a-f]{64}$/);

    const expectedGenesisHash = await computeSha256Hex(
      `0|2026-05-14 06:00 IST|PRE_DISPATCH_GATE|VIP + +5C PCM cleared|${'0'.repeat(64)}`,
    );
    expect(genesis.sha256Hash).toBe(expectedGenesisHash);

    const second = await buildSignedAuditEntry(
      [genesis],
      'QA_ESIGNATURE',
      'Approved LSFO',
      '2026-05-14 21:00 IST',
    );
    expect(second.index).toBe(1);
    expect(second.prevHash).toBe(genesis.sha256Hash);
    expect(verifyHashChainLinkage([genesis, second])).toBe(true);
  });

  it('rejects broken linkage, invalid hex hashes, and empty chains in verifyHashChainLinkage', async () => {
    const snapshots = getReplaySnapshots();
    for (const dossier of snapshots.qaQueue) {
      expect(verifyHashChainLinkage(dossier.hashChain)).toBe(true);
    }

    const validChain: AuditHashEntry[] = snapshots.qaQueue[0].hashChain.map(
      (entry) => ({ ...entry }),
    );
    expect(verifyHashChainLinkage([])).toBe(false);

    const tamperedPrev = validChain.map((entry, idx) =>
      idx === 1 ? { ...entry, prevHash: 'f'.repeat(64) } : entry,
    );
    expect(verifyHashChainLinkage(tamperedPrev)).toBe(false);

    const invalidHex = validChain.map((entry, idx) =>
      idx === 0 ? { ...entry, sha256Hash: 'not-a-valid-hex-hash' } : entry,
    );
    expect(verifyHashChainLinkage(invalidHex)).toBe(false);
  });
});

describe('API Resilience Client (src/api/client.ts)', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    configureApiClient({
      getMode: () => 'REPLAY',
      onAutoFallbackToReplay: undefined,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('bypasses fetch completely in REPLAY mode across all 8 endpoints and static data helpers', async () => {
    const snapshots = getReplaySnapshots();
    expect(snapshots.shipments.length).toBeGreaterThanOrEqual(5);

    const econ = getUnitEconomicsData();
    expect(econ.tiers).toHaveLength(4);

    const { shipments, kpis } = await getShipments();
    expect(shipments.length).toBeGreaterThanOrEqual(5);
    expect(kpis.activeShipments).toBe(6);

    const preDispatch = await evaluatePreDispatch({
      biologicId: 'trastuzumab',
      corridorId: 'NH-16',
      packagingTier: 'vip_pcm_5c',
      departureWindow: 'daytime',
      nablValid: true,
    });
    expect(preDispatch.cleared).toBe(true);
    expect(preDispatch.verdictTitle).toBe('CLEARED FOR DISPATCH');

    const created = await createShipment({
      biologicId: 'adalimumab',
      corridorId: 'NH-19',
      packagingTier: 'vip_pcm_5c',
      departureWindow: 'overnight',
      nablValid: true,
      origin: 'Kolkata Central Pharma CFA',
      destination: 'Patna Pharma CFA',
    });
    expect(created.summary.id).toMatch(/^SHP-NH19-/);

    const fetchedCreated = await getShipmentDetail(created.summary.id);
    expect(fetchedCreated.summary.id).toBe(created.summary.id);

    const detail = await getShipmentDetail('SHP-NH16-001');
    expect(detail.summary.id).toBe('SHP-NH16-001');

    const stressed = await runStressTest('SHP-NH16-001', 'door_open');
    expect(stressed.activeScenario).toBe('door_open');
    expect(stressed.antiTamper.doorLightState).toBe('OPEN / LIGHT');

    const qaQueue = await getQaQueue();
    expect(qaQueue.length).toBeGreaterThanOrEqual(4);

    const pdf = await downloadAuditPdf('SHP-NH16-007');
    expect(pdf).toMatchObject({
      url: '/sample_alcoa_report.pdf',
      filename: 'ALCOA_Audit_SHP-NH16-007.pdf',
    });
    expect(typeof pdf.revoke).toBe('function');

    const targetDossier = qaQueue.find((d) => d.shipmentId === 'SHP-NH16-007');
    expect(targetDossier).toBeDefined();
    const signed = await submitQaSignOff(
      'SHP-NH16-007',
      {
        qaOfficerName: 'Dr. A. Sen (QP)',
        disposition: 'APPROVE_LSFO',
        justification: 'USP MKT within validated envelope; route to TMC Kolkata.',
      },
      targetDossier,
    );
    expect(signed.signedEntry.eventType).toBe('QA_ESIGNATURE');
    expect(signed.dossier.status).toBe('SIGNED & LOCKED');
    expect(signed.dossier.chainIntegrityVerified).toBe(true);
    expect(verifyHashChainLinkage(signed.dossier.hashChain)).toBe(true);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forces cryptographic NABL calibration lockout whenever nablValid is false', async () => {
    const expiredCached = await evaluatePreDispatch({
      biologicId: 'trastuzumab',
      corridorId: 'NH-16',
      packagingTier: 'vip_pcm_5c',
      departureWindow: 'daytime',
      nablValid: false,
    });
    expect(expiredCached.nablLockActive).toBe(true);
    expect(expiredCached.cleared).toBe(false);
    expect(expiredCached.verdictTitle).toBe('NABL CALIBRATION LOCKED');
    expect(expiredCached.nablLockReason).toBe(
      'ISO 17025 / NABL certificate expired — probe pairing blocked cryptographically',
    );

    const expiredUncached = await evaluatePreDispatch({
      biologicId: 'insulin_glargine',
      corridorId: 'NH-12-27',
      packagingTier: 'active_reefer_14ft',
      departureWindow: 'overnight',
      nablValid: false,
    });
    expect(expiredUncached.nablLockActive).toBe(true);
    expect(expiredUncached.cleared).toBe(false);
    expect(expiredUncached.verdictTitle).toBe('NABL CALIBRATION LOCKED');
    expect(expiredUncached.nablLockReason).toBe(
      'ISO 17025 / NABL certificate expired — probe pairing blocked cryptographically',
    );
  });

  it('aborts LIVE fetch after 4000ms, triggers onAutoFallbackToReplay once, and returns Replay data', async () => {
    vi.useFakeTimers();
    let mode: AppMode = 'LIVE';
    const onFallback = vi.fn(() => {
      mode = 'REPLAY';
    });
    configureApiClient({
      getMode: () => mode,
      onAutoFallbackToReplay: onFallback,
    });

    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    });

    const promise = getShipments();
    await vi.advanceTimersByTimeAsync(4000);
    const result = await promise;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledWith(
      'Network timeout — switched to Replay Snapshot',
    );
    expect(result.shipments.length).toBeGreaterThanOrEqual(5);
    expect(mode).toBe('REPLAY');
  });

  it('uses a single-flight guard so parallel failing LIVE requests only fire onAutoFallbackToReplay once', async () => {
    const onFallback = vi.fn();
    configureApiClient({
      getMode: () => 'LIVE',
      onAutoFallbackToReplay: onFallback,
    });

    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    const [shipmentsRes, qaRes, detailRes] = await Promise.all([
      getShipments(),
      getQaQueue(),
      getShipmentDetail('SHP-NH16-001'),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledWith(
      'Network timeout — switched to Replay Snapshot',
    );
    expect(shipmentsRes.shipments.length).toBeGreaterThanOrEqual(5);
    expect(qaRes.length).toBeGreaterThanOrEqual(4);
    expect(detailRes.summary.id).toBe('SHP-NH16-001');
  });

  it('handles LIVE HTTP !ok responses with fallback and supports LIVE success responses including PDF blob URLs', async () => {
    const onFallback = vi.fn();
    configureApiClient({
      getMode: () => 'LIVE',
      onAutoFallbackToReplay: onFallback,
    });

    fetchMock.mockResolvedValueOnce(new Response('Server Error', { status: 503 }));
    const fallbackQueue = await getQaQueue();
    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(fallbackQueue.length).toBeGreaterThanOrEqual(4);

    // Next LIVE request succeeds -> resets single-flight guard and returns live payload
    const livePayload = {
      shipments: getReplaySnapshots().shipments.slice(0, 1),
      kpis: getReplaySnapshots().kpis,
    };
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(livePayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const liveShipments = await getShipments();
    expect(liveShipments.shipments).toHaveLength(1);

    // LIVE PDF blob download (deferred revoke to avoid browser download race)
    vi.useFakeTimers();
    const createObjectURL = vi.fn(() => 'blob:http://localhost:5173/alcoa-pdf');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL,
      revokeObjectURL,
    });

    fetchMock.mockResolvedValueOnce(
      new Response(new Blob(['%PDF-1.4'], { type: 'application/pdf' }), {
        status: 200,
      }),
    );
    const pdf = await downloadAuditPdf('SHP-NH16-004');
    expect(pdf.url).toBe('blob:http://localhost:5173/alcoa-pdf');
    expect(pdf.filename).toBe('ALCOA_Audit_SHP-NH16-004.pdf');
    pdf.revoke();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith(
      'blob:http://localhost:5173/alcoa-pdf',
    );
  });

  it('synthesizes clean SAFE telemetry, emerald opsBanner, 100% TOR, and scaled ACI interval when creating a vip_pcm_5c shipment', async () => {
    const created = await createShipment({
      biologicId: 'trastuzumab',
      corridorId: 'NH-16',
      packagingTier: 'vip_pcm_5c',
      departureWindow: 'daytime',
      nablValid: true,
      origin: 'Kolkata Central Pharma CFA',
      destination: 'AHPGIC Cuttack',
    });

    expect(created.summary.status).toBe('SAFE');
    expect(created.summary.rtaLowHours).toBe(59.6);
    expect(created.antiTamper.torRemainingPct).toBe(100);
    expect(created.antiTamper.torConsumedPct).toBe(0);
    expect(created.opsBanner).not.toBeNull();
    expect(created.opsBanner?.severity).toBe('emerald');
    expect(created.opsBanner?.title).toBe(
      'NOMINAL THERMAL ENVELOPE — ACTIVE TRANSIT',
    );
    expect(created.opsBanner?.detail).not.toContain('14.3h');
    expect(created.opsBanner?.detail).toContain('59.6h');
    expect(created.aci.rtaIntervalHours[0]).toBeGreaterThan(40);
    expect(created.hardFreezeLockout).toBe(false);
    expect(created.uspMktPass).toBe(true);
    const lastPoint = created.telemetrySeries.at(-1);
    expect(lastPoint?.glycolCoreC).toBe(created.summary.coreTempC);
    expect(lastPoint?.evapAirC).toBe(created.summary.airTempC);
  });

  it('throws ApiHttpError on 4xx client/conflict responses without switching LIVE to REPLAY', async () => {
    const onFallback = vi.fn();
    configureApiClient({
      getMode: () => 'LIVE',
      onAutoFallbackToReplay: onFallback,
    });

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ detail: 'Cannot approve LSFO on QUARANTINE_LOCKOUT batch.' }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await expect(
      submitQaSignOff('SHP-NH16-004', {
        qaOfficerName: 'Dr. A. Sen (QP)',
        disposition: 'APPROVE_LSFO',
        justification: 'Should reject 409 from backend without faking success',
      }),
    ).rejects.toMatchObject({
      status: 409,
      detail: 'Cannot approve LSFO on QUARANTINE_LOCKOUT batch.',
    });
    expect(onFallback).not.toHaveBeenCalled();
  });

  it('persists replay stress-test updates on createdShipments so getShipments stays in sync', async () => {
    const created = await createShipment({
      biologicId: 'adalimumab',
      corridorId: 'NH-19',
      packagingTier: 'active_reefer_14ft',
      departureWindow: 'overnight',
      nablValid: true,
    });
    await runStressTest(created.summary.id, 'door_open');
    const { shipments } = await getShipments();
    const match = shipments.find((s) => s.id === created.summary.id);
    expect(match?.status).toBe('WARNING');
    expect(match?.tamperAlert).toBe(true);
  });
});
