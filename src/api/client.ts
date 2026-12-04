import { getBiologicProfile } from '../data/biologics';
import {
  BLACKLISTED_POTATO_STORES_GEOJSON,
  CORRIDOR_METADATA,
  GDP_COLD_ROOMS_GEOJSON,
  IMD_HEAT_CYCLONE_GEOJSON,
} from '../data/corridors';
import replaySnapshotsRaw from '../data/replaySnapshots.json';
import {
  buildSignedAuditEntry,
  formatIstTimestamp,
  verifyHashChainLinkage,
} from '../lib/hashChain';
import type {
  AppMode,
  AuditHashEntry,
  CorridorId,
  CreateShipmentRequest,
  MapLayersResponse,
  NablSensorRecord,
  PreDispatchEvaluation,
  PreDispatchRequest,
  PresetCorridorId,
  QaDossier,
  QaSignOffRequest,
  ReplaySnapshotsData,
  ShipmentDetail,
  ShipmentRescueNodesResponse,
  ShipmentStatus,
  ShipmentSummary,
  StressScenarioId,
  UnitEconomicsResponse,
} from './types';

const REQUEST_TIMEOUT_MS = 4_000;
const FALLBACK_TOAST_MESSAGE = 'Network timeout — switched to Replay Snapshot';
const NABL_LOCK_TITLE = 'NABL CALIBRATION LOCKED';
const NABL_LOCK_REASON =
  'ISO 17025 / NABL certificate expired — probe pairing blocked cryptographically';

const replaySnapshots = replaySnapshotsRaw as unknown as ReplaySnapshotsData;

function toPresetCorridorId(corridorId: CorridorId): PresetCorridorId {
  return corridorId === 'CUSTOM' ? 'NH-16' : corridorId;
}

const CORRIDOR_TEMPLATE_ID: Record<PresetCorridorId, string> = {
  'NH-16': 'SHP-NH16-001',
  'NH-19': 'SHP-NH19-002',
  'NH-12-27': 'SHP-NH12-003',
};

const CORRIDOR_IRRADIANCE_WM2: Record<PresetCorridorId, number> = {
  'NH-16': 942,
  'NH-19': 895,
  'NH-12-27': 810,
};

const CORRIDOR_IMD_ALERT: Record<PresetCorridorId, string | null> = {
  'NH-16': 'IMD Red Heat Alert: Jharsuguda–Bolangir & NH-16 Coastal',
  'NH-19': 'IMD Orange Heat Advisory: Dhanbad–Gaya Chota Nagpur',
  'NH-12-27': null,
};

const CORRIDOR_COORDINATES: Record<PresetCorridorId, [number, number]> = {
  'NH-16': [86.9336, 21.4942],
  'NH-19': [86.4304, 23.7957],
  'NH-12-27': [88.1411, 25.0108],
};

/** Configuration hooks for mode resolution and single-flight fallback notifications. */
export interface ApiClientConfig {
  getMode?: () => AppMode;
  onAutoFallbackToReplay?: (reason: string) => void;
}

/** Handle returned for downloading or opening an ALCOA+ audit PDF report. */
export interface AuditPdfDownload {
  url: string;
  filename: string;
  auditSha256?: string | null;
  revoke: () => void;
}

let modeGetter: () => AppMode = () => 'REPLAY';
let autoFallbackHandler: ((reason: string) => void) | undefined;
let fallbackNotified = false;
let inFlightLiveRequests = 0;
let createdShipmentSeq = 100;

const createdShipments = new Map<string, ShipmentDetail>();
const signedDossiers = new Map<string, QaDossier>();

function cloneData<T>(value: T): T {
  return structuredClone(value);
}

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8080';
  return configured.replace(/\/+$/, '');
}

export function getWsLiveUrl(): string {
  const base = getApiBaseUrl();
  if (base.startsWith('https://')) {
    return `${base.replace('https://', 'wss://')}/ws/live`;
  }
  if (base.startsWith('http://')) {
    return `${base.replace('http://', 'ws://')}/ws/live`;
  }
  if (typeof window !== 'undefined') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws/live`;
  }
  return 'ws://localhost:8080/ws/live';
}

/**
 * Configures the API client mode provider and auto-fallback callback,
 * resetting single-flight guard and local replay session overrides.
 */
export function configureApiClient(config: ApiClientConfig): void {
  if (config.getMode) {
    modeGetter = config.getMode;
  }
  if ('onAutoFallbackToReplay' in config) {
    autoFallbackHandler = config.onAutoFallbackToReplay;
  }
  if (modeGetter() === 'LIVE') {
    fallbackNotified = false;
  }
  inFlightLiveRequests = 0;
  createdShipments.clear();
  signedDossiers.clear();
}

/**
 * Resets the single-flight auto-fallback toast guard so toggling back to LIVE
 * allows a subsequent LIVE network failure or timeout to trigger fallback notifications.
 */
export function resetFallbackGuard(): void {
  fallbackNotified = false;
}

/** Typed HTTP error for 4xx client/validation/conflict responses that should not trigger Replay fallback. */
export class ApiHttpError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail || `HTTP ${status}`);
    this.name = 'ApiHttpError';
    this.status = status;
    this.detail = detail || `HTTP ${status}`;
  }
}

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const text = await response.text();
        if (text) {
          try {
            const parsed = JSON.parse(text) as { detail?: unknown };
            if (typeof parsed.detail === 'string') {
              detail = parsed.detail;
            } else if (Array.isArray(parsed.detail) && parsed.detail.length > 0) {
              detail = parsed.detail
                .map((item: { msg?: string }) => item?.msg ?? JSON.stringify(item))
                .join('; ');
            }
          } catch {
            detail = text;
          }
        }
      } catch {
        // Ignore body read failures
      }
      throw new ApiHttpError(response.status, detail);
    }
    return response;
  } finally {
    clearTimeout(timer);
  }
}

function notifyFallbackOnce(): void {
  if (fallbackNotified) {
    return;
  }
  fallbackNotified = true;
  autoFallbackHandler?.(FALLBACK_TOAST_MESSAGE);
}

async function executeWithFallback<T>(
  liveRequest: () => Promise<T>,
  replayFallback: () => Promise<T> | T,
): Promise<T> {
  if (modeGetter() === 'REPLAY') {
    if (inFlightLiveRequests === 0) {
      fallbackNotified = false;
    }
    return await replayFallback();
  }

  inFlightLiveRequests += 1;
  try {
    const result = await liveRequest();
    fallbackNotified = false;
    return result;
  } catch (error) {
    if (
      error instanceof ApiHttpError &&
      error.status >= 400 &&
      error.status < 500
    ) {
      throw error;
    }
    notifyFallbackOnce();
    return await replayFallback();
  } finally {
    inFlightLiveRequests = Math.max(0, inFlightLiveRequests - 1);
  }
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetchWithTimeout(`${getApiBaseUrl()}${path}`, {
    ...init,
    headers,
  });
  return (await response.json()) as T;
}

function buildPreDispatchKey(body: PreDispatchRequest): string {
  const nablKey = body.nablValid ? 'valid' : 'expired';
  if (body.corridorId === 'CUSTOM' || body.originName || body.destinationName) {
    return `${body.biologicId}|${body.corridorId}|${body.originName ?? ''}|${body.destinationName ?? ''}|${body.packagingTier}|${body.departureWindow}|${nablKey}`;
  }
  return `${body.biologicId}|${body.corridorId}|${body.packagingTier}|${body.departureWindow}|${nablKey}`;
}

function applyNablLockIfExpired(
  evaluation: PreDispatchEvaluation,
  nablValid: boolean,
): PreDispatchEvaluation {
  if (nablValid) {
    return evaluation;
  }
  return {
    ...evaluation,
    cleared: false,
    verdictTitle: NABL_LOCK_TITLE,
    nablLockActive: true,
    nablLockReason: NABL_LOCK_REASON,
  };
}

function buildDeterministicPreDispatch(
  body: PreDispatchRequest,
): PreDispatchEvaluation {
  const key = buildPreDispatchKey(body);
  const template = cloneData(
    replaySnapshots.preDispatch.default ??
      Object.values(replaySnapshots.preDispatch)[0],
  );
  const presetId = toPresetCorridorId(body.corridorId);
  const corridor = CORRIDOR_METADATA[presetId];
  const matchedTier = template.holdoverComparison.find(
    (row) => row.tierId === body.packagingTier,
  );
  const baseRta = matchedTier?.easternIndia52CHours ?? 14.3;
  const corridorBonus =
    presetId === 'NH-19' ? 2.8 : presetId === 'NH-12-27' ? 4.4 : 0;
  const departureBonus = body.departureWindow === 'overnight' ? 11.1 : 0;
  const rtaLowHours = Number((baseRta + corridorBonus + departureBonus).toFixed(1));
  const isCustomRoute = body.corridorId === 'CUSTOM';
  const rttHighHours = isCustomRoute ? 10.5 : corridor.rttHighHours;
  const bufferHours = 6.0;
  const cleared = body.nablValid && rtaLowHours >= rttHighHours + bufferHours;
  const comparator = cleared ? '≥' : '<';
  const origLabel = body.originName?.trim() || 'Mumbai';
  const destLabel = body.destinationName?.trim() || 'Pune';

  const evaluation: PreDispatchEvaluation = {
    key,
    cleared,
    verdictTitle: cleared ? 'CLEARED FOR DISPATCH' : 'DISPATCH BLOCKED',
    verdictDetail: `${rtaLowHours.toFixed(1)}h RTA ${comparator} ${rttHighHours.toFixed(1)}h Transit + ${bufferHours.toFixed(1)}h Buffer`,
    rtaLowHours,
    rttHighHours,
    bufferHours,
    nablLockActive: false,
    origin: isCustomRoute ? origLabel : undefined,
    destination: isCustomRoute ? destLabel : undefined,
    weather: {
      peakAmbientC: corridor.peakAmbientC,
      shortwaveIrradianceWm2: CORRIDOR_IRRADIANCE_WM2[presetId],
      imdAlertFlag: CORRIDOR_IMD_ALERT[presetId],
      corridorLabel: isCustomRoute ? `${origLabel} → ${destLabel}` : corridor.label,
    },
    holdoverComparison: template.holdoverComparison,
  };

  return applyNablLockIfExpired(evaluation, body.nablValid);
}

function evaluatePreDispatchReplay(body: PreDispatchRequest): PreDispatchEvaluation {
  const key = buildPreDispatchKey(body);
  const cached = replaySnapshots.preDispatch[key];
  if (cached) {
    return applyNablLockIfExpired(cloneData(cached), body.nablValid);
  }
  return buildDeterministicPreDispatch(body);
}

function buildSynthesizedOpsBanner(
  summary: ShipmentSummary,
): ShipmentDetail['opsBanner'] {
  if (summary.status === 'SAFE') {
    return {
      severity: 'emerald',
      title: 'NOMINAL THERMAL ENVELOPE — ACTIVE TRANSIT',
      detail: `Cleared ${summary.rtaLowHours.toFixed(1)}h RTA vs. ${summary.rttHighHours.toFixed(1)}h transit on ${summary.corridorLabel}.`,
    };
  }
  if (summary.status === 'LOCKED') {
    return {
      severity: 'crimson',
      title: summary.freezeLocked
        ? 'HARD FREEZE LOCKOUT — IMMEDIATE QUARANTINE'
        : 'COMPLIANCE LOCKOUT — PROBE / NABL HOLD',
      detail: summary.freezeLocked
        ? `Core temperature ${summary.coreTempC.toFixed(2)}°C breached freeze threshold on ${summary.corridorLabel}.`
        : `Calibration or compliance lock active on ${summary.corridorLabel}; hold batch for QA inspection.`,
    };
  }
  return {
    severity: 'amber',
    title: `THERMAL BUFFER WATCH — ${summary.corridorLabel.toUpperCase()}`,
    detail: `RTA ${summary.rtaLowHours.toFixed(1)}h vs. ${summary.rttHighHours.toFixed(1)}h transit target; continuous ACI monitoring active.`,
  };
}

function synthesizeShipmentDetailFromSummary(
  summary: ShipmentSummary,
): ShipmentDetail {
  const templateId = CORRIDOR_TEMPLATE_ID[toPresetCorridorId(summary.corridorId)];
  const template = cloneData(
    replaySnapshots.shipmentDetails[templateId] ??
      Object.values(replaySnapshots.shipmentDetails)[0],
  );
  const nominalSeriesSource =
    summary.status === 'SAFE' && template.summary.status !== 'SAFE'
      ? (replaySnapshots.shipmentDetails['SHP-NH19-002']?.telemetrySeries ??
        template.telemetrySeries)
      : template.telemetrySeries;
  const telemetrySeries = cloneData(nominalSeriesSource);
  if (telemetrySeries.length > 0) {
    const lastIndex = telemetrySeries.length - 1;
    telemetrySeries[lastIndex] = {
      ...telemetrySeries[lastIndex],
      glycolCoreC: summary.coreTempC,
      evapAirC: summary.airTempC,
    };
  }

  const isSafe = summary.status === 'SAFE';
  const uspMktC = isSafe
    ? Number(Math.min(7.5, Math.max(2.5, summary.coreTempC - 0.12)).toFixed(2))
    : summary.status === 'LOCKED'
      ? Number(summary.coreTempC.toFixed(2))
      : Number(Math.max(2.0, summary.coreTempC - 0.12).toFixed(2));
  const uspMktPass = isSafe
    ? true
    : !summary.freezeLocked && summary.coreTempC >= 2 && summary.coreTempC <= 8;

  return {
    ...template,
    summary: cloneData(summary),
    activeScenario: 'reset',
    opsBanner: buildSynthesizedOpsBanner(summary),
    uspMktC,
    uspMktPass,
    hardFreezeLockout: summary.freezeLocked,
    telemetrySeries,
    antiTamper: {
      ...template.antiTamper,
      physicsResidualCPerHr: isSafe
        ? 0.4
        : template.antiTamper.physicsResidualCPerHr,
      torRemainingPct: summary.torRemainingPct,
      torConsumedPct: Math.max(0, 100 - summary.torRemainingPct),
    },
    aci: {
      ...template.aci,
      rtaIntervalHours: [
        Number((summary.rtaLowHours * 0.92).toFixed(1)),
        Number((summary.rtaHours * 1.08).toFixed(1)),
      ],
    },
  };
}

function resolveReplayShipmentDetail(id: string): ShipmentDetail {
  const created = createdShipments.get(id);
  if (created) {
    return cloneData(created);
  }

  const snapshotDetail = replaySnapshots.shipmentDetails[id];
  if (snapshotDetail) {
    return cloneData(snapshotDetail);
  }

  const summary = replaySnapshots.shipments.find((item) => item.id === id);
  if (summary) {
    return synthesizeShipmentDetailFromSummary(summary);
  }

  throw new Error(`Shipment not found in replay snapshots: ${id}`);
}

function createReplayShipment(body: CreateShipmentRequest): ShipmentDetail {
  createdShipmentSeq += 1;
  const suffix = String(createdShipmentSeq);
  const corridorSlug = body.corridorId.replace(/-/g, '');
  const id = `SHP-${corridorSlug}-${suffix}`;
  const presetId = toPresetCorridorId(body.corridorId);
  const biologic = getBiologicProfile(body.biologicId);
  const corridor = CORRIDOR_METADATA[presetId];
  const evaluation = evaluatePreDispatchReplay(body);

  const status: ShipmentStatus = !body.nablValid
    ? 'LOCKED'
    : evaluation.cleared
      ? 'SAFE'
      : 'WARNING';

  const isCustomRoute = body.corridorId === 'CUSTOM';
  const origName = body.originName?.trim() || body.origin?.trim() || 'Kolkata Central Pharma CFA';
  const destName =
    body.destinationName?.trim() ||
    body.destination?.trim() ||
    `${corridor.waypoints[corridor.waypoints.length - 1]} Pharma CFA`;

  const summary: ShipmentSummary = {
    id,
    lotId: `LOT-${body.biologicId.slice(0, 3).toUpperCase()}-2026-${suffix}`,
    biologicId: body.biologicId,
    biologicName: biologic.name,
    corridorId: body.corridorId,
    corridorLabel: isCustomRoute ? `${origName} → ${destName}` : corridor.label,
    origin: origName,
    destination: destName,
    packagingTier: body.packagingTier,
    status,
    rtaHours: evaluation.rtaLowHours,
    rttHours: isCustomRoute ? 10.5 : corridor.baselineTransitHours,
    rtaLowHours: evaluation.rtaLowHours,
    rttHighHours: evaluation.rttHighHours,
    coreTempC: 4.35,
    airTempC: 5.1,
    torRemainingPct: 100,
    freezeLocked: false,
    tamperAlert: !body.nablValid,
    coordinates: CORRIDOR_COORDINATES[presetId],
    etaLabel: `ETA ${(isCustomRoute ? 10.5 : corridor.baselineTransitHours).toFixed(1)}h (Dispatched)`,
    nablCertId: `NABL-TC-${6600 + createdShipmentSeq}-KOL`,
    nablExpiry: body.nablValid ? '2027-06-30' : '2025-12-31',
  };

  const detail = synthesizeShipmentDetailFromSummary(summary);
  createdShipments.set(id, detail);
  return cloneData(detail);
}

function mergeStressTestReplay(
  id: string,
  scenario: StressScenarioId,
): ShipmentDetail {
  const base = resolveReplayShipmentDetail(id);
  const scenarioPatch =
    replaySnapshots.stressTests[id]?.[scenario] ??
    replaySnapshots.stressTests.default?.[scenario];

  if (!scenarioPatch) {
    return base;
  }

  const patch = cloneData(scenarioPatch);
  const driverAlert =
    patch.driverAlert && base.summary.corridorId === 'NH-16'
      ? patch.driverAlert
      : base.driverAlert;

  const merged: ShipmentDetail = {
    ...base,
    ...patch,
    summary: cloneData(base.summary),
    driverAlert,
    antiTamper: patch.antiTamper ?? base.antiTamper,
    aci: patch.aci ?? base.aci,
    telemetrySeries: patch.telemetrySeries ?? base.telemetrySeries,
  };

  const lastPoint = merged.telemetrySeries.at(-1);
  if (lastPoint) {
    merged.summary.coreTempC = lastPoint.glycolCoreC;
    merged.summary.airTempC = lastPoint.evapAirC;
  }

  const baseLocked = Boolean(
    replaySnapshots.shipments.find((item) => item.id === id)?.freezeLocked,
  );
  const hardFreezeLockout =
    scenario === 'reset' && baseLocked ? true : merged.hardFreezeLockout;
  merged.hardFreezeLockout = hardFreezeLockout;

  const tamperActive =
    merged.antiTamper.doorLightState === 'OPEN / LIGHT' ||
    merged.antiTamper.compressorCurrentA === 0;
  merged.summary.freezeLocked = hardFreezeLockout;
  merged.summary.tamperAlert = tamperActive;
  merged.summary.status = hardFreezeLockout
    ? 'LOCKED'
    : merged.opsBanner?.severity === 'crimson' ||
        merged.opsBanner?.severity === 'amber'
      ? 'WARNING'
      : 'SAFE';

  if (patch.aci?.rtaIntervalHours) {
    merged.summary.rtaLowHours = patch.aci.rtaIntervalHours[0];
    merged.summary.rtaHours = patch.aci.rtaIntervalHours[0];
  }

  if (createdShipments.has(id)) {
    createdShipments.set(id, cloneData(merged));
  }

  return merged;
}

async function submitQaSignOffReplay(
  id: string,
  body: QaSignOffRequest,
  existingDossier?: QaDossier,
): Promise<{ dossier: QaDossier; signedEntry: AuditHashEntry }> {
  const sourceDossier =
    existingDossier ??
    signedDossiers.get(id) ??
    replaySnapshots.qaQueue.find((item) => item.shipmentId === id);

  if (!sourceDossier) {
    throw new Error(`QA dossier not found in replay snapshots: ${id}`);
  }

  const dossier = cloneData(sourceDossier);
  const signedAtIst = formatIstTimestamp();
  const entrySummary = `QA e-signature (${body.disposition}) by ${body.qaOfficerName}: ${body.justification}`;
  const signedEntry = await buildSignedAuditEntry(
    dossier.hashChain,
    'QA_ESIGNATURE',
    entrySummary,
    signedAtIst,
  );

  dossier.hashChain.push(signedEntry);
  dossier.status = 'SIGNED & LOCKED';
  dossier.chainIntegrityVerified = verifyHashChainLinkage(dossier.hashChain);
  dossier.signedBy = body.qaOfficerName;
  dossier.disposition = body.disposition;
  dossier.justification = body.justification;
  dossier.signedAtIst = signedAtIst;

  signedDossiers.set(id, dossier);
  return {
    dossier: cloneData(dossier),
    signedEntry,
  };
}

/**
 * Returns a deep clone of the bundled offline replay snapshot dataset.
 */
export function getReplaySnapshots(): ReplaySnapshotsData {
  return cloneData(replaySnapshots);
}

/**
 * Returns unit economics benchmark tiers and alert-fatigue reduction metrics for `/analytics`.
 */
export function getUnitEconomicsData(): ReplaySnapshotsData['unitEconomics'] {
  return cloneData(replaySnapshots.unitEconomics);
}

/**
 * Fetches live fleet unit-economics benchmarks & DB telemetry suppression (`GET /api/analytics/unit-economics`).
 */
export function getUnitEconomicsLive(): Promise<UnitEconomicsResponse> {
  return executeWithFallback(
    () => fetchJson<UnitEconomicsResponse>('/api/analytics/unit-economics'),
    () => cloneData(replaySnapshots.unitEconomics),
  );
}

/**
 * Fetches active cold-chain shipments and control-tower KPIs (`GET /api/shipments`).
 */
export function getShipments(): Promise<{
  shipments: ShipmentSummary[];
  kpis: ReplaySnapshotsData['kpis'];
}> {
  return executeWithFallback(
    () =>
      fetchJson<{
        shipments: ShipmentSummary[];
        kpis: ReplaySnapshotsData['kpis'];
      }>('/api/shipments'),
    () => {
      const localSummaries = Array.from(createdShipments.values()).map((detail) =>
        cloneData(detail.summary),
      );
      const shipments = [...localSummaries, ...cloneData(replaySnapshots.shipments)];
      const kpis = cloneData(replaySnapshots.kpis);
      if (localSummaries.length > 0) {
        kpis.activeShipments = shipments.length;
      }
      return { shipments, kpis };
    },
  );
}

/**
 * Evaluates T-24h pre-dispatch thermal clearance and NABL probe validity (`POST /api/pre-dispatch/evaluate`).
 */
export function evaluatePreDispatch(
  body: PreDispatchRequest,
): Promise<PreDispatchEvaluation> {
  return executeWithFallback(
    async () => {
      const evaluation = await fetchJson<PreDispatchEvaluation>(
        '/api/pre-dispatch/evaluate',
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
      return applyNablLockIfExpired(evaluation, body.nablValid);
    },
    () => evaluatePreDispatchReplay(body),
  );
}

/**
 * Dispatches a cleared biologic consignment onto the active corridor tracker (`POST /api/shipments`).
 */
export function createShipment(
  body: CreateShipmentRequest,
): Promise<ShipmentDetail> {
  return executeWithFallback(
    () =>
      fetchJson<ShipmentDetail>('/api/shipments', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    () => createReplayShipment(body),
  );
}

/**
 * Fetches 3-zone telemetry, anti-tamper state, and driver rescue alerts (`GET /api/shipments/{id}`).
 */
export function getShipmentDetail(id: string): Promise<ShipmentDetail> {
  return executeWithFallback(
    () => fetchJson<ShipmentDetail>(`/api/shipments/${encodeURIComponent(id)}`),
    () => resolveReplayShipmentDetail(id),
  );
}

/**
 * Injects a red-team physics or ACI fault scenario on a shipment (`POST /api/shipments/{id}/stress-test`).
 */
export function runStressTest(
  id: string,
  scenario: StressScenarioId,
): Promise<ShipmentDetail> {
  return executeWithFallback(
    () =>
      fetchJson<ShipmentDetail>(
        `/api/shipments/${encodeURIComponent(id)}/stress-test`,
        {
          method: 'POST',
          body: JSON.stringify({ scenario }),
        },
      ),
    () => mergeStressTestReplay(id, scenario),
  );
}

/**
 * Fetches EU Annex 16 zero-touch and mandatory quarantine QA dossiers (`GET /api/qa/queue`).
 */
export function getQaQueue(): Promise<QaDossier[]> {
  return executeWithFallback(
    () => fetchJson<QaDossier[]>('/api/qa/queue'),
    () =>
      cloneData(replaySnapshots.qaQueue).map((dossier) => {
        const signed = signedDossiers.get(dossier.shipmentId);
        return signed ? cloneData(signed) : dossier;
      }),
  );
}

/**
 * Downloads an ALCOA+ GxP PDF audit report (`GET /api/qa/{id}/report.pdf`) or falls back to the static sample PDF.
 */
export function downloadAuditPdf(id: string): Promise<AuditPdfDownload> {
  const filename = `ALCOA_Audit_${id}.pdf`;
  return executeWithFallback(
    async () => {
      const response = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/qa/${encodeURIComponent(id)}/report.pdf`,
      );
      const blob = await response.blob();
      const auditSha256 = response.headers.get('X-Audit-SHA256');
      const url = URL.createObjectURL(blob);
      return {
        url,
        filename,
        auditSha256,
        revoke: () => {
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        },
      };
    },
    () => ({
      url: '/sample_alcoa_report.pdf',
      filename,
      auditSha256: null,
      revoke: () => {},
    }),
  );
}

/**
 * Submits a 21 CFR Part 11 QA e-signature and appends a SHA-256 chained audit entry (`POST /api/qa/{id}/sign-off`).
 */
export function submitQaSignOff(
  id: string,
  body: QaSignOffRequest,
  existingDossier?: QaDossier,
): Promise<{ dossier: QaDossier; signedEntry: AuditHashEntry }> {
  return executeWithFallback(
    () =>
      fetchJson<{ dossier: QaDossier; signedEntry: AuditHashEntry }>(
        `/api/qa/${encodeURIComponent(id)}/sign-off`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      ),
    () => submitQaSignOffReplay(id, body, existingDossier),
  );
}

/**
 * Synchronizes backend REPLAY_MODE switch with the TopStatusBar LIVE/REPLAY toggle.
 */
export async function setBackendReplayMode(
  replayMode: boolean,
): Promise<boolean | null> {
  try {
    const res = await fetchWithTimeout(
      `${getApiBaseUrl()}/api/system/replay-mode`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ replayMode }),
      },
    );
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as {
      replayMode?: boolean;
      replay_mode?: boolean;
    };
    return Boolean(data.replayMode ?? data.replay_mode ?? replayMode);
  } catch {
    return null;
  }
}

/**
 * Persists operator escalation to EU Annex 16 Mandatory Quarantine Hold (`POST /api/shipments/{id}/escalate`).
 */
export function escalateShipment(
  id: string,
  reason?: string,
  fallbackDossier?: QaDossier,
): Promise<{ dossier: QaDossier }> {
  return executeWithFallback(
    () =>
      fetchJson<{ dossier: QaDossier }>(
        `/api/shipments/${encodeURIComponent(id)}/escalate`,
        {
          method: 'POST',
          body: JSON.stringify({
            reason:
              reason ||
              'Operator manual escalation to EU Annex 16 Mandatory Quarantine Hold',
          }),
        },
      ),
    () => {
      if (fallbackDossier) {
        return { dossier: cloneData(fallbackDossier) };
      }
      const existing = replaySnapshots.qaQueue.find(
        (item) => item.shipmentId === id,
      );
      if (!existing) {
        throw new Error(`QA dossier not found: ${id}`);
      }
      return {
        dossier: {
          ...cloneData(existing),
          lane: 'MANDATORY_QUARANTINE_HOLD',
          status: 'PENDING_QA',
        },
      };
    },
  );
}

/**
 * Fetches live PostgreSQL GDP cold hubs, excluded agri stores, and weather hazard polygons (`GET /api/map/layers`).
 */
export function getMapLayers(): Promise<MapLayersResponse> {
  return executeWithFallback(
    () => fetchJson<MapLayersResponse>('/api/map/layers'),
    () => ({
      gdpColdRooms: cloneData(GDP_COLD_ROOMS_GEOJSON),
      blacklistedPotatoStores: cloneData(BLACKLISTED_POTATO_STORES_GEOJSON),
      imdHazards: cloneData(IMD_HEAT_CYCLONE_GEOJSON),
    }),
  );
}

/**
 * Fetches verified GDP rescue nodes, excluded agri count, and Rural Rescue Desert state (`GET /api/shipments/{id}/rescue-nodes`).
 */
export function getShipmentRescueNodes(
  id: string,
): Promise<ShipmentRescueNodesResponse> {
  return executeWithFallback(
    () =>
      fetchJson<ShipmentRescueNodesResponse>(
        `/api/shipments/${encodeURIComponent(id)}/rescue-nodes`,
      ),
    () => ({
      verified_gdp_nodes: [],
      excluded_agri_count: BLACKLISTED_POTATO_STORES_GEOJSON.features.length,
      rural_rescue_desert: false,
      fallback_action: 'DIVERT_TO_GDP_HUB',
    }),
  );
}

/**
 * Fetches registered NABL-calibrated IoT probes (`GET /api/sensors`).
 */
export function getSensors(): Promise<NablSensorRecord[]> {
  return executeWithFallback(
    () => fetchJson<NablSensorRecord[]>('/api/sensors'),
    () => [
      {
        sensorId: 'SENS-CORE-01',
        probeRole: 'GLYCOL_CORE',
        batteryChemistry: 'LiSOCl2',
        nablCertNumber: 'NABL-TC-6602-KOL',
        nablExpiryUtc: '2027-06-30T23:59:59+00:00',
        nablExpiry: '2027-06-30',
        accuracyC: 0.25,
        nablValid: true,
      },
      {
        sensorId: 'SENS-EXPIRED-01',
        probeRole: 'GLYCOL_CORE',
        batteryChemistry: 'LiSOCl2',
        nablCertNumber: 'NABL-EXP-2024-01',
        nablExpiryUtc: '2025-01-01T00:00:00+00:00',
        nablExpiry: '2025-01-01',
        accuracyC: 0.3,
        nablValid: false,
      },
    ],
  );
}
