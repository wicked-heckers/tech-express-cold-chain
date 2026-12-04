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
  AllDrugsEvaluationRow,
  AppMode,
  AuditHashEntry,
  CorridorId,
  CreateShipmentRequest,
  DrugCatalogEntry,
  MapLayersResponse,
  NablSensorRecord,
  PreDispatchEvaluation,
  PreDispatchRequest,
  PresetCorridorId,
  PublicVerifyResponse,
  QaDossier,
  QaSignOffRequest,
  ReplaySnapshotsData,
  ShipmentDashboardV1,
  ShipmentDetail,
  ShipmentRescueNodesResponse,
  ShipmentStatus,
  ShipmentSummary,
  SimulatorStateV1,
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
      revoke: () => { },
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

const DEFAULT_V1_DRUGS: DrugCatalogEntry[] = [
  {
    drug_id: 'trastuzumab',
    display_name: 'Trastuzumab (Herceptin / Biosimilars)',
    brand_ref: 'Herceptin (default strict) / Trazimera (biosimilar)',
    nominal_min_c: 2.0,
    nominal_max_c: 8.0,
    hard_freeze_lockout_c: 0.0,
    tor_policy: 'FORMULATION_DEPENDENT',
    tor_max_c: 8.0,
    ceiling_lockout_c: 8.0,
    tor_budget_minutes: 0,
    allow_re_refrigeration: false,
    requires_formulation_check: true,
    shake_sensitive: true,
    light_sensitive: true,
    agitation_shock_limit_g: 4.0,
    agitation_rms_limit_g: 1.2,
    max_tilt_deg: 45.0,
    max_lux: 500,
    label_reference_note: 'Default strict 2–8°C fail-closed until specific formulation verified.',
    is_custom_formulation: false,
  },
  {
    drug_id: 'adalimumab',
    display_name: 'Adalimumab (Humira)',
    brand_ref: 'Humira / Biosimilars',
    nominal_min_c: 2.0,
    nominal_max_c: 8.0,
    hard_freeze_lockout_c: 0.0,
    tor_policy: 'SINGLE_PERIOD_TOR',
    tor_max_c: 25.0,
    ceiling_lockout_c: 25.0,
    tor_budget_minutes: 20160,
    allow_re_refrigeration: false,
    requires_formulation_check: false,
    shake_sensitive: true,
    light_sensitive: true,
    agitation_shock_limit_g: 4.5,
    agitation_rms_limit_g: 1.5,
    max_tilt_deg: 45.0,
    max_lux: 500,
    label_reference_note: 'Up to 25°C for 14 days (single continuous period; cannot reset).',
    is_custom_formulation: false,
  },
  {
    drug_id: 'insulin_glargine',
    display_name: 'Insulin Glargine (Lantus)',
    brand_ref: 'Lantus',
    nominal_min_c: 2.0,
    nominal_max_c: 8.0,
    hard_freeze_lockout_c: 0.0,
    tor_policy: 'CONDITIONAL_TOR',
    tor_max_c: 30.0,
    ceiling_lockout_c: 37.0,
    tor_budget_minutes: 40320,
    allow_re_refrigeration: true,
    requires_formulation_check: false,
    shake_sensitive: false,
    light_sensitive: true,
    agitation_shock_limit_g: 6.0,
    agitation_rms_limit_g: 2.5,
    max_tilt_deg: 60.0,
    max_lux: 500,
    label_reference_note: 'Up to 30°C for 28 days under specified conditions; discard > 37°C.',
    is_custom_formulation: false,
  },
  {
    drug_id: 'bevacizumab',
    display_name: 'Bevacizumab (Avastin)',
    brand_ref: 'Avastin',
    nominal_min_c: 2.0,
    nominal_max_c: 8.0,
    hard_freeze_lockout_c: 0.0,
    tor_policy: 'STRICT_NO_RT_ASSUMPTION',
    tor_max_c: 8.0,
    ceiling_lockout_c: 8.0,
    tor_budget_minutes: 0,
    allow_re_refrigeration: false,
    requires_formulation_check: false,
    shake_sensitive: true,
    light_sensitive: true,
    agitation_shock_limit_g: 4.0,
    agitation_rms_limit_g: 1.2,
    max_tilt_deg: 45.0,
    max_lux: 500,
    label_reference_note: 'Strict 2–8°C; do not assume RT allowance for unopened vials.',
    is_custom_formulation: false,
  },
  {
    drug_id: 'rituximab',
    display_name: 'Rituximab (Rituxan)',
    brand_ref: 'Rituxan / Biosimilars',
    nominal_min_c: 2.0,
    nominal_max_c: 8.0,
    hard_freeze_lockout_c: 0.0,
    tor_policy: 'STRICT_2_TO_8_UNOPENED',
    tor_max_c: 8.0,
    ceiling_lockout_c: 8.0,
    tor_budget_minutes: 0,
    allow_re_refrigeration: false,
    requires_formulation_check: false,
    shake_sensitive: true,
    light_sensitive: true,
    agitation_shock_limit_g: 3.5,
    agitation_rms_limit_g: 1.0,
    max_tilt_deg: 45.0,
    max_lux: 500,
    label_reference_note: 'Maintain 2–8°C for unopened vials; severe agitation risk.',
    is_custom_formulation: false,
  },
  {
    drug_id: 'pegfilgrastim',
    display_name: 'Pegfilgrastim (Neulasta)',
    brand_ref: 'Neulasta',
    nominal_min_c: 2.0,
    nominal_max_c: 8.0,
    hard_freeze_lockout_c: 0.0,
    tor_policy: 'CUMULATIVE_TOR',
    tor_max_c: 25.0,
    ceiling_lockout_c: 25.0,
    tor_budget_minutes: 2880,
    allow_re_refrigeration: true,
    requires_formulation_check: false,
    shake_sensitive: true,
    light_sensitive: true,
    agitation_shock_limit_g: 4.0,
    agitation_rms_limit_g: 1.2,
    max_tilt_deg: 45.0,
    max_lux: 500,
    label_reference_note: 'Discard if > 48h at room temp or > 25°C. Do not shake.',
    is_custom_formulation: false,
  },
];

function buildFallbackDashboardV1(id: string): ShipmentDashboardV1 {
  const detail = resolveReplayShipmentDetail(id);
  const drug =
    DEFAULT_V1_DRUGS.find((d) => d.drug_id === detail.summary.biologicId) ??
    DEFAULT_V1_DRUGS[1];
  const baseMs = Date.now() - detail.telemetrySeries.length * 60_000;
  const telemetry_1m = detail.telemetrySeries.map((pt, idx) => {
    const ts = new Date(baseMs + idx * 60_000).toISOString();
    const prevCore = idx > 0 ? detail.telemetrySeries[idx - 1].glycolCoreC : pt.glycolCoreC;
    const delta = Number((pt.glycolCoreC - prevCore).toFixed(3));
    let anomaly_type = 'NONE';
    if (pt.glycolCoreC <= 0) anomaly_type = 'FREEZE_CRITICAL';
    else if (pt.glycolCoreC > drug.tor_max_c || (drug.tor_budget_minutes === 0 && pt.glycolCoreC > 8)) {
      anomaly_type = 'CEILING_BREACH';
    } else if (pt.glycolCoreC > 8 && drug.tor_budget_minutes > 0) {
      anomaly_type = 'TOR_BURN_ACTIVE';
    } else if (pt.evapAirC > 10 && pt.glycolCoreC <= 6.5) {
      anomaly_type = 'BENIGN_DOOR_SPIKE';
    }
    return {
      id: idx + 1,
      timestamp: ts,
      time_label: pt.timeLabel,
      temp_core_c: pt.glycolCoreC,
      temp_air_c: pt.evapAirC,
      temp_rear_c: pt.rearDoorZoneC,
      ambient_c: pt.roofSolAirC,
      ct_amps: detail.antiTamper.compressorCurrentA,
      door_open: pt.evapAirC > 10 && pt.glycolCoreC <= 6.5,
      light_lux: 0,
      peak_shock_g: 0.7,
      vibration_rms_g: 0.25,
      max_tilt_deg: 2,
      delta_core_1m: delta,
      delta_air_1m: 0,
      rolling_slope_5m: delta,
      z_score_15m: 0,
      anomaly_type,
      anomaly_reason: anomaly_type === 'NONE' ? 'Nominal' : anomaly_type,
      tor_minutes_deducted: anomaly_type === 'TOR_BURN_ACTIVE' ? 1 : 0,
      comm_link: '4G',
      is_backfilled: false,
      is_valid_reading: true,
    };
  });

  const hasTorBudget = drug.tor_budget_minutes > 0;
  const torConsumedMin = hasTorBudget
    ? Math.round((detail.antiTamper.torConsumedPct / 100) * drug.tor_budget_minutes)
    : 0;
  const torRemainingMin = hasTorBudget
    ? Math.max(0, Math.round(drug.tor_budget_minutes - torConsumedMin))
    : 0;
  const pctRemaining = hasTorBudget
    ? detail.antiTamper.torRemainingPct
    : detail.hardFreezeLockout || detail.summary.status === 'LOCKED'
      ? 0
      : 100;

  const usabilityVerdict = detail.hardFreezeLockout
    ? 'QUARANTINE_HOLD_FREEZE_LOCKED'
    : detail.summary.status === 'LOCKED'
      ? 'QUARANTINE_HOLD_EXCURSION'
      : hasTorBudget && torConsumedMin > 0
        ? 'TOR_BUDGET_ACTIVE'
        : 'OPTIMAL_COLD_CHAIN';
  const lifeExpectancyStatus = detail.hardFreezeLockout
    ? 'IRREVERSIBLE_FREEZE_LOCKOUT'
    : detail.summary.status === 'LOCKED'
      ? 'EXCURSION_REQUIRES_MANUFACTURER_QA_ASSESSMENT'
      : hasTorBudget && torConsumedMin > 0
        ? 'TOR_ACTIVE_WITHIN_LABEL'
        : 'OPTIMAL_2_TO_8C';

  const highlighted_segments: ShipmentDashboardV1['highlighted_segments'] = [];
  for (const pt of telemetry_1m) {
    if (pt.anomaly_type === 'NONE') {
      continue;
    }
    const prev = highlighted_segments[highlighted_segments.length - 1];
    const color =
      pt.anomaly_type === 'FREEZE_CRITICAL' || pt.anomaly_type === 'CEILING_BREACH'
        ? '#DC2626'
        : pt.anomaly_type === 'BENIGN_DOOR_SPIKE'
          ? '#2563EB'
          : '#D97706';
    const severity =
      pt.anomaly_type === 'FREEZE_CRITICAL' || pt.anomaly_type === 'CEILING_BREACH'
        ? 'CRITICAL'
        : pt.anomaly_type === 'BENIGN_DOOR_SPIKE'
          ? 'INFO_SUPPRESSED'
          : 'WARNING';
    if (prev && prev.segment_type === pt.anomaly_type) {
      prev.end_ts_utc = pt.timestamp;
      prev.end_time_label_ist = pt.time_label;
      prev.duration_minutes += 1;
      prev.peak_temp_c = Math.max(prev.peak_temp_c, pt.temp_core_c);
      prev.min_temp_c = Math.min(prev.min_temp_c, pt.temp_core_c);
      prev.max_rate_c_per_min = Math.max(prev.max_rate_c_per_min, Math.abs(pt.delta_core_1m));
      prev.tor_minutes_deducted += pt.tor_minutes_deducted;
    } else {
      highlighted_segments.push({
        segment_type: pt.anomaly_type,
        severity,
        start_ts_utc: pt.timestamp,
        end_ts_utc: pt.timestamp,
        start_time_label_ist: pt.time_label,
        end_time_label_ist: pt.time_label,
        duration_minutes: 1,
        start_temp_c: pt.temp_core_c,
        peak_temp_c: pt.temp_core_c,
        min_temp_c: pt.temp_core_c,
        max_rate_c_per_min: Math.abs(pt.delta_core_1m),
        peak_shock_g: pt.peak_shock_g,
        tor_minutes_deducted: pt.tor_minutes_deducted,
        summary_reason: `${pt.anomaly_type.replaceAll('_', ' ')} detected in replay trace`,
        chart_color_hex: color,
        is_active: true,
      });
    }
  }

  return {
    shipment: {
      shipment_id: detail.summary.id,
      lot_number: detail.summary.lotId,
      carton_qr_code: `QR-${detail.summary.lotId}`,
      origin_hub: detail.summary.origin,
      destination_hub: detail.summary.destination,
      corridor_id: detail.summary.corridorId,
      packaging_tier: detail.summary.packagingTier,
      status: detail.summary.status,
      formulation_brand: drug.brand_ref,
    },
    drug,
    life_expectancy_summary: {
      tor_budget_minutes: drug.tor_budget_minutes,
      tor_consumed_minutes: torConsumedMin,
      tor_remaining_minutes: torRemainingMin,
      pct_remaining: pctRemaining,
      projected_exhaustion_minutes: hasTorBudget ? torRemainingMin : 0,
      tor_clock_started_utc: null,
      projected_expiry_utc: null,
      total_monitored_minutes: telemetry_1m.length,
      nominal_compliance_pct: Number(
        (
          (telemetry_1m.filter((p) => p.temp_core_c >= 2 && p.temp_core_c <= 8).length /
            Math.max(1, telemetry_1m.length)) *
          100
        ).toFixed(1),
      ),
      freeze_locked: detail.hardFreezeLockout,
      ceiling_breached: detail.summary.status === 'LOCKED' && !detail.hardFreezeLockout,
      agitation_locked: false,
      usability_verdict: usabilityVerdict,
      life_expectancy_status: lifeExpectancyStatus,
      policy_badge: drug.tor_policy,
      warning_banner: detail.opsBanner?.detail ?? null,
    },
    telemetry_1m,
    highlighted_segments,
    mkt_vs_engine_comparator: {
      usp_mkt_c: detail.uspMktC,
      mkt_verdict: detail.uspMktPass ? 'PASS' : 'FAIL',
      engine_verdict: detail.summary.status === 'LOCKED' ? 'QUARANTINE' : 'SAFE',
      mkt_falsely_passes_freeze: detail.uspMktPass && detail.hardFreezeLockout,
    },
    chain_integrity: {
      valid: true,
      total_records: telemetry_1m.length,
      verified_records: telemetry_1m.length,
    },
    simulator_state: {
      running: false,
      speed: '10x',
      interval_seconds: 6,
      target_shipment_id: detail.summary.id,
      ticks_emitted: 0,
      last_tick_utc: null,
    },
  };
}

export function addCustomDrugFormulation(
  payload: Partial<DrugCatalogEntry> & {
    drug_id: string;
    display_name: string;
    brand_ref: string;
  },
): Promise<{ formulation: DrugCatalogEntry }> {
  return fetchJson<{ formulation: DrugCatalogEntry }>('/api/v1/drugs/formulations', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function getV1ShipmentDashboard(id: string): Promise<ShipmentDashboardV1> {
  return executeWithFallback(
    () =>
      fetchJson<ShipmentDashboardV1>(
        `/api/v1/shipments/${encodeURIComponent(id)}/dashboard`,
      ),
    () => buildFallbackDashboardV1(id),
  );
}

export function evaluateAllDrugs(
  id: string,
): Promise<{ shipment_id: string; comparisons: AllDrugsEvaluationRow[] }> {
  return executeWithFallback(
    () =>
      fetchJson<{ shipment_id: string; comparisons: AllDrugsEvaluationRow[] }>(
        `/api/v1/shipments/${encodeURIComponent(id)}/evaluate-all-drugs`,
      ),
    () => ({
      shipment_id: id,
      comparisons: DEFAULT_V1_DRUGS.map((d) => ({
        drug_id: d.drug_id,
        display_name: d.display_name,
        brand_ref: d.brand_ref,
        tor_policy: d.tor_policy,
        tor_max_c: d.tor_max_c,
        tor_budget_minutes: d.tor_budget_minutes,
        tor_consumed_minutes: 0,
        tor_remaining_minutes: d.tor_budget_minutes,
        pct_remaining: 100,
        freeze_locked: false,
        ceiling_breached: false,
        agitation_locked: false,
        usability_verdict: 'OPTIMAL_COLD_CHAIN',
        life_expectancy_status: 'OPTIMAL_2_TO_8C',
        engine_verdict: 'SAFE',
        warning_banner: null,
        segment_count: 0,
      })),
    }),
  );
}

export function controlSimulator(payload: {
  action: 'start' | 'stop' | 'status';
  speed?: '1x' | '10x' | '60x';
  shipment_id?: string;
}): Promise<{ simulator_state: SimulatorStateV1 }> {
  return executeWithFallback(
    () =>
      fetchJson<{ simulator_state: SimulatorStateV1 }>('/api/v1/simulator/control', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    () => ({
      simulator_state: {
        running: payload.action === 'start',
        speed: payload.speed ?? '10x',
        interval_seconds: payload.speed === '1x' ? 60 : payload.speed === '60x' ? 1 : 6,
        target_shipment_id: payload.shipment_id ?? 'SHIP-ADA-TOR-001',
        ticks_emitted: 0,
        last_tick_utc: null,
      },
    }),
  );
}

export function injectSimulatorScenario(
  scenario: string,
  shipmentId: string,
): Promise<Record<string, unknown>> {
  return fetchJson<Record<string, unknown>>(
    `/api/v1/simulator/inject/${encodeURIComponent(scenario)}?shipment_id=${encodeURIComponent(shipmentId)}`,
    { method: 'POST' },
  );
}

export function verifyPublicBatch(
  lotOrShipmentId: string,
): Promise<PublicVerifyResponse> {
  return executeWithFallback(
    () =>
      fetchJson<PublicVerifyResponse>(
        `/api/v1/public/verify/${encodeURIComponent(lotOrShipmentId.trim())}`,
      ),
    () => {
      const q = lotOrShipmentId.trim().toUpperCase();
      if (q === 'LOT-ADA-TOR-OK') {
        return {
          found: true,
          query: q,
          verdict: 'TOR_ACTIVE_QA_CLEARED',
          verdict_label: 'TOR ACTIVE — WITHIN LABELED STABILITY ENVELOPE',
          drug_name: 'Adalimumab (Humira)',
          lot_number: q,
          leg_count: 1,
          legs: [
            {
              shipment_id: 'SHIP-ADA-TOR-001',
              lot_number: q,
              drug_id: 'adalimumab',
              drug_name: 'Adalimumab (Humira)',
              corridor: 'Kolkata CFA → Cuttack AHPGIC (NH-16)',
              packaging_tier: 'VIP_PCM',
              usability_verdict: 'TOR_BUDGET_ACTIVE',
              tor_remaining_pct: 99.9,
              tor_consumed_minutes: 15,
              freeze_locked: false,
              agitation_locked: false,
              chain_verified: true,
              verified_records: 40,
              qa_decision: 'APPROVED',
              last_checked_utc: new Date().toISOString(),
            },
          ],
          checks: {
            thermal_tor: { status: 'WARN', detail: '15m TOR consumed of 14d budget' },
            freeze_lock: { status: 'PASS', detail: 'Zero freeze excursions (>= 0°C)' },
            road_bump_imu: { status: 'PASS', detail: 'No agitation/tilt breach' },
            sha256_chain: { status: 'PASS', detail: 'ALCOA+ SHA-256 unbroken across 40 logs' },
          },
        };
      }
      if (
        q === 'LOT-INS-FREEZE-02' ||
        q === 'LOT-BEV-BREACH-01' ||
        q === 'LOT-PEG-BUMP-03'
      ) {
        const isIns = q.includes('INS');
        const isPeg = q.includes('PEG');
        return {
          found: true,
          query: q,
          verdict: 'QUARANTINED_DO_NOT_DISPENSE',
          verdict_label: 'QUARANTINED — DO NOT DISPENSE',
          drug_name: isIns
            ? 'Insulin Glargine (Lantus)'
            : isPeg
              ? 'Pegfilgrastim (Neulasta)'
              : 'Bevacizumab (Avastin)',
          lot_number: q,
          leg_count: 1,
          legs: [
            {
              shipment_id: isIns
                ? 'SHIP-INS-FREEZE-003'
                : isPeg
                  ? 'SHIP-PEG-BUMP-004'
                  : 'SHIP-BEV-STRICT-002',
              lot_number: q,
              drug_id: isIns
                ? 'insulin_glargine'
                : isPeg
                  ? 'pegfilgrastim'
                  : 'bevacizumab',
              drug_name: isIns
                ? 'Insulin Glargine (Lantus)'
                : isPeg
                  ? 'Pegfilgrastim (Neulasta)'
                  : 'Bevacizumab (Avastin)',
              corridor: isPeg
                ? 'Siliguri CFA → GMCH Guwahati (NH-12-27)'
                : 'Kolkata CFA → Cuttack AHPGIC (NH-16)',
              packaging_tier: isIns ? 'EPS_GEL' : 'VIP_PCM',
              usability_verdict: isIns
                ? 'QUARANTINE_HOLD_FREEZE_LOCKED'
                : isPeg
                  ? 'QUARANTINE_HOLD_AGITATION'
                  : 'QUARANTINE_HOLD_EXCURSION',
              tor_remaining_pct: isPeg ? 98.5 : 0,
              tor_consumed_minutes: isPeg ? 42 : 15,
              freeze_locked: isIns,
              agitation_locked: isPeg,
              chain_verified: true,
              verified_records: 40,
              qa_decision: null,
              last_checked_utc: new Date().toISOString(),
            },
          ],
          checks: {
            thermal_tor: {
              status: isIns || isPeg ? 'PASS' : 'FAIL',
              detail: isIns
                ? 'Freeze event'
                : isPeg
                  ? 'Within 48h TOR envelope'
                  : 'Strict ceiling breached',
            },
            freeze_lock: {
              status: isIns ? 'FAIL' : 'PASS',
              detail: isIns
                ? 'Hard freeze (-2.5°C) locked'
                : 'Zero freeze excursions (>= 0°C)',
            },
            road_bump_imu: {
              status: isPeg ? 'FAIL' : 'PASS',
              detail: isPeg
                ? 'High-G agitation shock (6.2G / 48° tilt) detected'
                : 'No agitation/tilt breach',
            },
            sha256_chain: {
              status: 'PASS',
              detail: 'ALCOA+ SHA-256 unbroken across 40 logs',
            },
          },
        };
      }
      return {
        found: false,
        query: lotOrShipmentId,
        verdict: 'NOT_TRACKED',
        verdict_label: 'NOT TRACKED — No TX-BPH-02 ALCOA+ telemetry record found',
        legs: [],
        checks: {
          thermal_tor: { status: 'UNKNOWN', detail: 'No telemetry logs' },
          freeze_lock: { status: 'UNKNOWN', detail: 'No telemetry logs' },
          road_bump_imu: { status: 'UNKNOWN', detail: 'No telemetry logs' },
          sha256_chain: { status: 'UNKNOWN', detail: 'No hash chain' },
        },
      };
    },
  );
}
