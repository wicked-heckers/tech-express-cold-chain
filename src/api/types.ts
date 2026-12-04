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
  deltaCore1m?: number;
  rollingSlope5m?: number;
  ctAmps?: number;
  peakShockG?: number;
  anomalyType?: string;
  commLink?: string;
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

/** Biologic stability profile stored in drugs_catalog (/api/v1/drugs). */
export interface DrugCatalogEntry {
  drug_id: string;
  display_name: string;
  brand_ref: string;
  nominal_min_c: number;
  nominal_max_c: number;
  hard_freeze_lockout_c: number;
  tor_policy: string;
  tor_max_c: number;
  ceiling_lockout_c: number;
  tor_budget_minutes: number;
  allow_re_refrigeration: boolean;
  requires_formulation_check: boolean;
  shake_sensitive: boolean;
  light_sensitive: boolean;
  agitation_shock_limit_g: number;
  agitation_rms_limit_g: number;
  max_tilt_deg: number;
  max_lux: number;
  label_reference_note: string;
  is_custom_formulation: boolean;
}

/** Contiguous merged spike/change window for Recharts <ReferenceArea> highlighting. */
export interface ExcursionSegment {
  segment_id?: number | null;
  batch_id?: string;
  segment_type: string;
  severity: 'INFO' | 'INFO_SUPPRESSED' | 'WARNING' | 'CRITICAL' | string;
  start_ts_utc: string;
  end_ts_utc: string;
  start_time_label_ist?: string;
  end_time_label_ist?: string;
  duration_minutes: number;
  start_temp_c: number;
  peak_temp_c: number;
  min_temp_c: number;
  max_rate_c_per_min: number;
  peak_shock_g: number;
  tor_minutes_deducted: number;
  summary_reason: string;
  chart_color_hex: string;
  is_active: boolean;
}

/** Single 1-minute telemetry point with spike/slope metrics. */
export interface Telemetry1mPoint {
  id?: number | null;
  timestamp: string;
  time_label: string;
  temp_core_c: number;
  temp_air_c: number;
  temp_rear_c: number;
  ambient_c: number;
  ct_amps: number;
  door_open: boolean;
  light_lux: number;
  peak_shock_g: number;
  vibration_rms_g: number;
  max_tilt_deg: number;
  delta_core_1m: number;
  delta_air_1m: number;
  rolling_slope_5m: number;
  z_score_15m: number;
  anomaly_type: string;
  anomaly_reason: string;
  tor_minutes_deducted: number;
  comm_link: string;
  is_backfilled: boolean;
  is_valid_reading: boolean;
}

export interface LifeExpectancySummary {
  tor_budget_minutes: number;
  tor_consumed_minutes: number;
  tor_remaining_minutes: number;
  pct_remaining: number;
  projected_exhaustion_minutes: number | null;
  tor_clock_started_utc: string | null;
  projected_expiry_utc: string | null;
  total_monitored_minutes: number;
  nominal_compliance_pct: number;
  freeze_locked: boolean;
  ceiling_breached: boolean;
  agitation_locked: boolean;
  usability_verdict: string;
  life_expectancy_status: string;
  policy_badge: string;
  warning_banner: string | null;
}

export interface MktVsEngineComparator {
  usp_mkt_c: number;
  mkt_verdict: 'PASS' | 'FAIL' | string;
  engine_verdict: 'SAFE' | 'QUARANTINE' | string;
  mkt_falsely_passes_freeze: boolean;
}

export interface SimulatorStateV1 {
  running: boolean;
  speed: '1x' | '10x' | '60x';
  interval_seconds: number;
  target_shipment_id: string;
  ticks_emitted: number;
  last_tick_utc: string | null;
}

export interface ShipmentDashboardV1 {
  shipment: {
    shipment_id: string;
    lot_number: string;
    carton_qr_code: string;
    origin_hub: string;
    destination_hub: string;
    corridor_id: string;
    packaging_tier: string;
    status: string;
    formulation_brand: string;
  };
  drug: DrugCatalogEntry;
  life_expectancy_summary: LifeExpectancySummary;
  telemetry_1m: Telemetry1mPoint[];
  highlighted_segments: ExcursionSegment[];
  mkt_vs_engine_comparator: MktVsEngineComparator;
  chain_integrity: {
    valid: boolean;
    total_records: number;
    verified_records: number;
    head_hash?: string;
  };
  simulator_state: SimulatorStateV1;
}

export interface AllDrugsEvaluationRow {
  drug_id: string;
  display_name: string;
  brand_ref: string;
  tor_policy: string;
  tor_max_c: number;
  tor_budget_minutes: number;
  tor_consumed_minutes: number;
  tor_remaining_minutes: number;
  pct_remaining: number;
  freeze_locked: boolean;
  ceiling_breached: boolean;
  agitation_locked: boolean;
  usability_verdict: string;
  life_expectancy_status: string;
  engine_verdict: string;
  warning_banner: string | null;
  segment_count: number;
}

export interface PublicVerifyLeg {
  shipment_id: string;
  lot_number: string;
  drug_id: string;
  drug_name: string;
  corridor: string;
  packaging_tier: string;
  usability_verdict: string;
  tor_remaining_pct: number;
  tor_consumed_minutes: number;
  freeze_locked: boolean;
  agitation_locked: boolean;
  chain_verified: boolean;
  verified_records: number;
  qa_decision: string | null;
  last_checked_utc: string | null;
}

export interface PublicVerifyCheckTile {
  status: 'PASS' | 'WARN' | 'FAIL' | 'UNKNOWN' | string;
  detail: string;
}

export interface PublicVerifyResponse {
  found: boolean;
  query: string;
  verdict: 'VERIFIED_SAFE' | 'TOR_ACTIVE_QA_CLEARED' | 'QUARANTINED_DO_NOT_DISPENSE' | 'NOT_TRACKED' | string;
  verdict_label: string;
  drug_name?: string;
  lot_number?: string;
  leg_count?: number;
  legs: PublicVerifyLeg[];
  checks: {
    thermal_tor: PublicVerifyCheckTile;
    freeze_lock: PublicVerifyCheckTile;
    road_bump_imu: PublicVerifyCheckTile;
    sha256_chain: PublicVerifyCheckTile;
  };
}
