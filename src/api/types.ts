import type { FeatureCollection, Point, Polygon } from 'geojson';
import type {
  BlacklistedPotatoStoreProperties,
  GdpColdRoomProperties,
  ImdHazardProperties,
} from '../data/corridors';

/**
 * Canonical TypeScript contracts matching the TX-BPH-02 FastAPI Pydantic schemas
 * and offline replay snapshots across all control tower, pre-dispatch, simulator,
 * QA audit, and unit-economics views.
 */

/** Data-source mode: live FastAPI + Open-Meteo or offline replay snapshots. */
export type AppMode = 'LIVE' | 'REPLAY';

/** Operational risk status for an active cold-chain shipment. */
export type ShipmentStatus = 'SAFE' | 'WARNING' | 'LOCKED';

/** Preset Eastern India biologic transit highway corridors. */
export type PresetCorridorId = 'NH-16' | 'NH-19' | 'NH-12-27';

/** Supported highway corridors or custom global origin -> destination route. */
export type CorridorId = PresetCorridorId | 'CUSTOM';

/** Supported biologic product identifiers in the molecule state machine. */
export type BiologicId =
  | 'adalimumab'
  | 'trastuzumab'
  | 'rituximab'
  | 'pegfilgrastim'
  | 'epo'
  | 'insulin_glargine'
  | 'uip_vaccine';

/** Packaging and active reefer thermal protection tiers. */
export type PackagingTierId =
  | 'eps_unconditioned_ice'
  | 'eps_conditioned_gel'
  | 'pu_pcm_5c'
  | 'vip_pcm_5c'
  | 'active_reefer_14ft';

/** Scheduled departure window affecting peak sol-air heat load. */
export type DepartureWindow = 'daytime' | 'overnight';

/** Red-team fault injection scenarios available on the shipment simulator. */
export type StressScenarioId =
  | 'door_open'
  | 'compressor_kill'
  | 'ice_pack_freeze'
  | 'heatwave_shift'
  | 'reset';

/** Molecule thermal stability, freeze lockout, and non-thermal handling profile. */
export interface BiologicProfile {
  id: BiologicId;
  name: string;
  biologicClass: string;
  nominalRangeC: [number, number];
  freezeLockoutLabel: string;
  freezeThresholdC: number;
  validatedTorEnvelope: string;
  torBudgetHours: number;
  nonThermalFlags: string[];
  lsfoEligibleWarm: boolean;
}

/** Summary card and map marker payload for an in-transit biologic shipment. */
export interface ShipmentSummary {
  id: string;
  lotId: string;
  biologicId: BiologicId;
  biologicName: string;
  corridorId: CorridorId;
  corridorLabel: string;
  origin: string;
  destination: string;
  packagingTier: PackagingTierId;
  status: ShipmentStatus;
  rtaHours: number;
  rttHours: number;
  rtaLowHours: number;
  rttHighHours: number;
  coreTempC: number;
  airTempC: number;
  torRemainingPct: number;
  freezeLocked: boolean;
  tamperAlert: boolean;
  coordinates: [number, number];
  etaLabel: string;
  sensorId?: string;
  nablCertId: string;
  nablExpiry: string;
}

/** Input payload for T-24h pre-dispatch clearance evaluation. */
export interface PreDispatchRequest {
  biologicId: BiologicId;
  corridorId: CorridorId | 'CUSTOM';
  packagingTier: PackagingTierId;
  departureWindow: DepartureWindow;
  nablValid: boolean;
  originName?: string;
  destinationName?: string;
  originCoords?: [number, number];
  destCoords?: [number, number];
}

/** Comparison row contrasting ISTA 7D (35°C) vs. Eastern India van (52°C) holdover. */
export interface HoldoverComparisonRow {
  tierId: PackagingTierId;
  tierLabel: string;
  ista35CHours: number;
  easternIndia52CHours: number;
  collapsePct: number;
}

/** Route-level meteorological exposure fetched from Open-Meteo or replay cache. */
export interface RouteWeatherSummary {
  peakAmbientC: number;
  shortwaveIrradianceWm2: number;
  peakHumidityPct?: number;
  imdAlertFlag: string | null;
  corridorLabel: string;
}

/** Gate verdict and thermal holdover breakdown returned by the pre-dispatch API. */
export interface PreDispatchEvaluation {
  key: string;
  cleared: boolean;
  verdictTitle: string;
  verdictDetail: string;
  rtaLowHours: number;
  rttHighHours: number;
  bufferHours: number;
  nablLockActive: boolean;
  nablLockReason?: string;
  weather: RouteWeatherSummary;
  weatherSource?: string;
  routingSource?: string;
  origin?: string;
  destination?: string;
  routeDistanceKm?: number;
  originCoords?: [number, number];
  destCoords?: [number, number];
  routeGeometry?: [number, number][];
  holdoverComparison: HoldoverComparisonRow[];
  quantileP10C?: number;
  quantileP50C?: number;
  quantileP90C?: number;
  cqrQHat?: number;
  conformalIntervalC?: [number, number];
  cqrDecision?: string;
  cqrMitigations?: string[];
}

/** Payload for dispatching a cleared shipment onto the live control tower. */
export type CreateShipmentRequest = PreDispatchRequest & {
  origin?: string;
  destination?: string;
  sensorIds?: string[];
};

/** Single time-series sample across the three van thermal zones plus roof sol-air. */
export interface TelemetryPoint {
  timeLabel: string;
  hourOffset: number;
  evapAirC: number;
  glycolCoreC: number;
  rearDoorZoneC: number;
  roofSolAirC: number;
}

/** Anti-tamper hardware signals, physics residual, flash sync, and TOR ledger. */
export interface AntiTamperTelemetry {
  compressorCurrentA: number;
  compressorNote: string;
  doorLightState: 'CLOSED / DARK' | 'OPEN / LIGHT';
  physicsResidualCPerHr: number;
  offlineFlashSynced: number;
  offlineFlashTotal: number;
  offlineFlashGaps: number;
  torRemainingPct: number;
  torConsumedPct: number;
}

/** Multilingual driver rescue alert and verified nearest GDP cold-room diversion. */
export interface DriverDiversionAlert {
  nearestGdpHub: string;
  distanceKm: number;
  excludedWarning: string;
  messages: {
    odia: string;
    bengali: string;
    hindi: string;
  };
}

/** Static split conformal vs. Adaptive Conformal Inference (ACI) coverage telemetry. */
export interface AciCoverageComparison {
  staticSplitConformalPct: number;
  aciCoveragePct: number;
  gamma: number;
  rtaIntervalHours: [number, number];
  heatwaveActive: boolean;
  series: Array<{ step: string; staticPct: number; aciPct: number }>;
}

/** Full telemetry, stress-test state, and rescue payload for `/shipments/:id`. */
export interface ShipmentDetail {
  summary: ShipmentSummary;
  activeScenario: StressScenarioId;
  opsBanner: {
    severity: 'emerald' | 'amber' | 'crimson';
    title: string;
    detail: string;
  } | null;
  uspMktC: number;
  uspMktPass: boolean;
  hardFreezeLockout: boolean;
  telemetrySeries: TelemetryPoint[];
  antiTamper: AntiTamperTelemetry;
  driverAlert: DriverDiversionAlert;
  aci: AciCoverageComparison;
}

/** Single tamper-evident ALCOA+ audit log entry linked by SHA-256 hash chain. */
export interface AuditHashEntry {
  index: number;
  timestampIst: string;
  eventType: string;
  summary: string;
  prevHash: string;
  sha256Hash: string;
}

/** QA disposition queue lane separating deterministic release from human review. */
export type QaLane = 'ZERO_TOUCH_RELEASED' | 'MANDATORY_QUARANTINE_HOLD';

/** Lifecycle status of a batch QA disposition dossier. */
export type QaDispositionStatus =
  | 'PENDING_QA'
  | 'RELEASED_ZERO_TOUCH'
  | 'SIGNED & LOCKED';

/** Batch QA quarantine dossier with LSFO routing eligibility and SHA-256 audit chain. */
export interface QaDossier {
  shipmentId: string;
  lotId: string;
  biologicId: BiologicId;
  biologicName: string;
  corridorId: CorridorId;
  lane: QaLane;
  status: QaDispositionStatus;
  nablCertId: string;
  nablExpiry: string;
  nablValid: boolean;
  sensorId?: string;
  freezeLocked: boolean;
  torConsumedPct: number;
  uspMktC: number;
  lsfoEligible: boolean;
  lsfoRoutingText: string;
  chainIntegrityVerified: boolean;
  hashChain: AuditHashEntry[];
  signedBy?: string;
  qpLicenseId?: string;
  disposition?: 'APPROVE_LSFO' | 'REJECT_DESTROY';
  justification?: string;
  signedAtIst?: string;
}

/** Human QA e-signature submission payload (EU Annex 16 / 21 CFR Part 11). */
export interface QaSignOffRequest {
  qaOfficerName: string;
  qpLicenseId?: string;
  disposition: 'APPROVE_LSFO' | 'REJECT_DESTROY';
  justification: string;
}

/** Registered IoT probe calibration record from GET /api/sensors. */
export interface NablSensorRecord {
  sensorId: string;
  probeRole: string;
  batteryChemistry: string;
  nablCertNumber: string;
  nablExpiryUtc: string;
  nablExpiry: string;
  accuracyC: number;
  nablValid: boolean;
}

/** Unit economics and ROI benchmark tier for `/analytics`. */
export interface UnitEconomicsTier {
  tierId: string;
  title: string;
  consignmentValueLabel: string;
  perTripCostInr: number;
  globalTrackerCostInr: number;
  globalTrackerRoiLabel: string;
  modeledRoiLabel: string;
  commissionPctLabel: string;
  monthlyLossPreventedLabel: string;
  residualLossLabel: string;
  blackBoxLossLabel: string;
}

export interface UnitEconomicsLiveFleet {
  activeShipments: number;
  safeShipments: number;
  warningShipments: number;
  lockedShipments: number;
  totalTelemetryRecords: number;
  totalAlerts: number;
  activeAlerts: number;
  protectedValueLakhs: number;
  protectedValueInr: number;
  residualLossLakhs: number;
  blackBoxLossLakhs: number;
  residualPct: number;
  savedPct: number;
  alertSuppressionPct: number;
}

export interface UnitEconomicsResponse {
  tiers: UnitEconomicsTier[];
  alertFatigue: Array<{
    method: string;
    alertsPerMonth: number;
    falseRateOrPrecision: string;
    reductionNote?: string;
  }>;
  liveFleet?: UnitEconomicsLiveFleet;
}

/** Root structure of `replaySnapshots.json` for deterministic offline replay mode. */
export interface ReplaySnapshotsData {
  kpis: {
    activeShipments: number;
    atRiskCount: number;
    freezeTamperCount: number;
    modeledLossPreventedLabel: string;
    residualVsBlackBoxLabel: string;
    residualPct?: number;
    savedPct?: number;
  };
  shipments: ShipmentSummary[];
  preDispatch: Record<string, PreDispatchEvaluation>;
  shipmentDetails: Record<string, ShipmentDetail>;
  stressTests: Record<string, Record<StressScenarioId, Partial<ShipmentDetail>>>;
  qaQueue: QaDossier[];
  unitEconomics: {
    tiers: UnitEconomicsTier[];
    alertFatigue: Array<{
      method: string;
      alertsPerMonth: number;
      falseRateOrPrecision: string;
      reductionNote?: string;
    }>;
  };
}

/** Live geospatial overlay collections returned by GET /api/map/layers. */
export interface MapLayersResponse {
  gdpColdRooms: FeatureCollection<Point, GdpColdRoomProperties>;
  blacklistedPotatoStores: FeatureCollection<
    Point,
    BlacklistedPotatoStoreProperties
  >;
  imdHazards: FeatureCollection<Polygon, ImdHazardProperties>;
}

/** Verified GDP transfer cold room returned by /api/shipments/{id}/rescue-nodes. */
export interface RescueGdpNode {
  node_id: string;
  name: string;
  district: string;
  state: string;
  corridor_id: CorridorId;
  lat: number;
  lon: number;
  facility_type: string;
  is_gdp_licensed: boolean;
  compliance_status: string;
  backup_dg_hours: number;
  available_pcm_bricks: number;
  hospital_target: string;
  road_distance_km: number;
  eta_hours: number;
}

/** Rescue hub evaluation & Rural Rescue Desert response for /rescue-nodes. */
export interface ShipmentRescueNodesResponse {
  verified_gdp_nodes: RescueGdpNode[];
  excluded_agri_count: number;
  rural_rescue_desert: boolean;
  fallback_action: string;
  insurance_evidence?: {
    scheme: string;
    trigger_type: string;
    batch_id: string;
    coordinates: [number, number];
    radius_km: number;
    captured_at_utc: string;
  };
}
